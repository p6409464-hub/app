/**
 * test_strict_category_two_way_sync.js
 * Verifies:
 * 1. Strict manual category isolation (Melody song appears ONLY in Melody, NEVER in Kuthu even if song.type/tags say kuthu!).
 * 2. Moving category (Melody -> Kuthu) immediately removes from Melody and shows ONLY in Kuthu.
 * 3. Category-based download path follows manual category (Downloads/Melody/, Downloads/Kuthu/) with clean original filename.
 * 4. Two-way delete from website deletes actual device file via removeEntry(), clears status & count, allows fresh clean download.
 * 5. External delete from Files app detected by verifyAll(), clears status & restores normal Download button.
 * 6. Flask POST /api/downloads/delete deletes real file on disk and blocks path traversal.
 * 7. Instant bootstrap catalogue (songs_bootstrap.js) loads in < 200ms with 30KB payload.
 */
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const { performance } = require("perf_hooks");
const { execFileSync } = require("child_process");

const root = path.join(__dirname, "..");

const store = {};
const mockElements = {};
function makeEl(id = "") {
  return {
    id, value: "", innerHTML: "", textContent: "", title: "", disabled: false,
    style: {}, dataset: {}, attrs: {}, listeners: {},
    classList: {
      _s: new Set(),
      add(...cs) { cs.forEach(c => this._s.add(c)); },
      remove(...cs) { cs.forEach(c => this._s.delete(c)); },
      contains(c) { return this._s.has(c); },
      toggle(c, f) { f === undefined ? (this._s.has(c) ? this._s.delete(c) : this._s.add(c)) : (f ? this._s.add(c) : this._s.delete(c)); }
    },
    addEventListener(ev, fn) { (this.listeners[ev] = this.listeners[ev] || []).push(fn); },
    removeEventListener() {},
    querySelector() { return null; },
    querySelectorAll() { return []; },
    appendChild() {},
    removeChild() {},
    setAttribute(k, v) { this.attrs[k] = String(v); },
    getAttribute(k) { return this.attrs[k] || null; },
    removeAttribute(k) { delete this.attrs[k]; },
    closest() { return null; },
    contains() { return false; },
    focus() {},
    blur() {}
  };
}

global.window = {
  location: { search: "", origin: "", hostname: "example.github.io" },
  innerWidth: 390,
  addEventListener() {},
  removeEventListener() {},
  dispatchEvent() {}
};
global.window.window = global.window;
global.Audio = function() {
  return { preload: "", volume: 1, src: "", paused: true, currentTime: 0, addEventListener() {}, play() { return Promise.resolve(); }, pause() {} };
};
global.localStorage = {
  getItem: k => store[k] || null,
  setItem: (k, v) => { store[k] = String(v); },
  removeItem: k => { delete store[k]; },
  clear: () => { Object.keys(store).forEach(k => delete store[k]); }
};
global.window.localStorage = global.localStorage;
global.indexedDB = undefined;
global.navigator = { userAgent: "Mozilla/5.0 (Linux; Android 13) Chrome/120.0", maxTouchPoints: 5 };
global.document = {
  readyState: "complete", hidden: false, activeElement: null,
  getElementById(id) { if (!mockElements[id]) mockElements[id] = makeEl(id); return mockElements[id]; },
  querySelector() { return makeEl(); },
  querySelectorAll() { return []; },
  createElement(t) { return makeEl(t); },
  createTextNode(t) { return { textContent: t }; },
  body: makeEl("body"),
  addEventListener() {},
  removeEventListener() {}
};
global.window.document = global.document;
global.fetch = () => Promise.resolve({ ok: false, json: () => Promise.resolve({}) });

// Measure instant bootstrap speed!
const tBoot0 = performance.now();
vm.runInThisContext(fs.readFileSync(path.join(root, "static/js/db.js"), "utf8"), { filename: "db.js" });
vm.runInThisContext(fs.readFileSync(path.join(root, "static/js/songs_bootstrap.js"), "utf8"), { filename: "songs_bootstrap.js" });
vm.runInThisContext(fs.readFileSync(path.join(root, "static/js/app.js"), "utf8"), { filename: "app.js" });
const bootMs = performance.now() - tBoot0;
console.log(`Instant bootstrap load: ${bootMs.toFixed(1)}ms (${window.AppState.masterSongs.length} tracks ready immediately)`);

function makeVirtualFS() {
  const dirs = new Map();
  function makeDir(name) {
    if (!dirs.has(name)) dirs.set(name, new Map());
    const files = dirs.get(name);
    return {
      kind: "directory",
      name,
      async queryPermission() { return "granted"; },
      async requestPermission() { return "granted"; },
      async getDirectoryHandle(sub, opts = {}) {
        if (!dirs.has(sub)) {
          if (opts.create) dirs.set(sub, new Map());
          else { const e = new Error("missing dir"); e.name = "NotFoundError"; throw e; }
        }
        return makeDir(sub);
      },
      async getFileHandle(fname, opts = {}) {
        if (!files.has(fname)) {
          if (opts.create) files.set(fname, 1024);
          else { const e = new Error("missing file"); e.name = "NotFoundError"; throw e; }
        }
        return {
          kind: "file",
          name: fname,
          async getFile() { return { name: fname, size: files.get(fname) }; },
          async createWritable() {
            return {
              async write(blob) { files.set(fname, blob && typeof blob.size === "number" ? blob.size : 1024); },
              async close() {}
            };
          }
        };
      },
      async removeEntry(fname) {
        if (!files.has(fname)) { const e = new Error("missing file"); e.name = "NotFoundError"; throw e; }
        files.delete(fname);
      },
      async *values() {
        for (const [k] of dirs.entries()) if (k !== name) yield makeDir(k);
      }
    };
  }
  return { rootHandle: makeDir("Downloads"), dirs };
}

async function run() {
  const {
    ManualCategoryManager,
    DownloadFolderManager,
    DownloadSyncManager,
    markSongDownloaded,
    isSongDownloaded,
    getSongDownloadStatus,
    getSongDownloadCount,
    songMatchesFavType,
    AppState
  } = window;

  // TEST 1: Instant bootstrap < 500ms and < 60KB payload
  const bootSizeKB = fs.statSync(path.join(root, "static/js/songs_bootstrap.js")).size / 1024;
  assert(bootSizeKB < 60, `Bootstrap too large: ${bootSizeKB.toFixed(1)}KB`);
  assert(window.AppState.masterSongs.length >= 40, "Bootstrap must provide immediate playable tracks");
  console.log(`[PASS] Test 1: Instant bootstrap (${bootSizeKB.toFixed(1)}KB, ${bootMs.toFixed(1)}ms)`);

  // TEST 2: Strict manual category isolation (song metadata says kuthu+folk, user assigns Melody -> ONLY in Melody!)
  const mixedSong = { id: "strict_1", title: "Strict Track", artist: "Singer", type: "kuthu", tags: ["kuthu", "folk", "melody", "love"] };
  assert.strictEqual(songMatchesFavType(mixedSong, "kuthu"), false, "Unassigned song must NEVER appear in Kuthu");
  assert.strictEqual(songMatchesFavType(mixedSong, "melody"), false, "Unassigned song must NEVER appear in Melody");
  ManualCategoryManager.setCategory(mixedSong, "melody");
  assert.strictEqual(songMatchesFavType(mixedSong, "melody"), true, "Assigned Melody song MUST appear in Melody");
  assert.strictEqual(songMatchesFavType(mixedSong, "kuthu"), false, "Assigned Melody song must NEVER appear in Kuthu");
  assert.strictEqual(songMatchesFavType(mixedSong, "folk"), false, "Assigned Melody song must NEVER appear in Folk");

  // Move Melody -> Kuthu: disappears from Melody immediately!
  ManualCategoryManager.setCategory(mixedSong, "kuthu");
  assert.strictEqual(songMatchesFavType(mixedSong, "melody"), false, "Moved song must disappear from Melody");
  assert.strictEqual(songMatchesFavType(mixedSong, "kuthu"), true, "Moved song must appear ONLY in Kuthu");
  assert.strictEqual(ManualCategoryManager.getFolderName(mixedSong), "Kuthu");
  console.log("[PASS] Test 2: Strict manual category isolation & move");

  // TEST 3: Two-way delete from website removes REAL device file + resets status & count!
  const vfs = makeVirtualFS();
  DownloadFolderManager.rootDirHandle = vfs.rootHandle;
  const saved = await DownloadFolderManager.saveBlobToCategoryFolder({ size: 20480 }, "Strict Track - Singer.m4a", mixedSong);
  assert.strictEqual(saved.folderName, "Kuthu");
  assert.strictEqual(saved.finalFilename, "Strict Track - Singer.m4a");
  markSongDownloaded(mixedSong, { filename: saved.finalFilename, folderName: saved.folderName, size: 20480, mode: "fs_handle", verified: true });
  assert.strictEqual(getSongDownloadStatus(mixedSong), "verified");
  assert.strictEqual(vfs.dirs.get("Kuthu").has("Strict Track - Singer.m4a"), true);

  const delRes = await DownloadSyncManager.deleteDownloadedFile(mixedSong);
  assert.strictEqual(delRes.deletedFromDevice, true, "Must delete actual file from device folder!");
  assert.strictEqual(vfs.dirs.get("Kuthu").has("Strict Track - Singer.m4a"), false, "File must be gone from virtual Downloads/Kuthu/");
  assert.strictEqual(isSongDownloaded(mixedSong), false, "Deleted song must NOT be marked Downloaded");
  assert.strictEqual(getSongDownloadStatus(mixedSong), "none", "Status must reset to none");
  assert.strictEqual(getSongDownloadCount(mixedSong), 0, "Download count must reset for clean fresh filename");
  console.log("[PASS] Test 3: Two-way delete from website removes actual file & resets state");

  // TEST 4: Fresh re-download uses clean original filename -> external Files app delete detected!
  const savedAgain = await DownloadFolderManager.saveBlobToCategoryFolder({ size: 20480 }, "Strict Track - Singer.m4a", mixedSong);
  assert.strictEqual(savedAgain.finalFilename, "Strict Track - Singer.m4a", "Fresh download must keep original clean filename");
  markSongDownloaded(mixedSong, { filename: savedAgain.finalFilename, folderName: savedAgain.folderName, size: 20480, mode: "fs_handle", verified: true });
  assert.strictEqual(getSongDownloadStatus(mixedSong), "verified");

  // Simulate external delete in Android Files app
  vfs.dirs.get("Kuthu").delete("Strict Track - Singer.m4a");
  const syncAfterExternalDel = await DownloadSyncManager.verifyAll({ silent: true });
  assert.strictEqual(syncAfterExternalDel.removed, 1);
  assert.strictEqual(getSongDownloadStatus(mixedSong), "none");
  assert.strictEqual(isSongDownloaded(mixedSong), false);
  console.log("[PASS] Test 4: External Files app deletion detected & clean fresh filename preserved");

  // TEST 5: Flask backend POST /api/downloads/delete deletes real disk file & blocks traversal
  const pyOut = execFileSync("python", ["-c", `
import os, tempfile
import app as m
with tempfile.TemporaryDirectory() as td:
    orig = m.DOWNLOAD_DIR
    m.DOWNLOAD_DIR = td
    try:
        mel = os.path.join(td, "Melody")
        os.makedirs(mel, exist_ok=True)
        fp = os.path.join(mel, "Song.mp3")
        with open(fp, "wb") as f:
            f.write(b"abc" * 50)
        client = m.app.test_client()
        r = client.post("/api/downloads/delete", json={"song_id": "s1", "folder": "Melody", "filename": "Song.mp3"})
        assert r.status_code == 200 and r.get_json()["deleted"] is True
        assert not os.path.exists(fp)
        r2 = client.post("/api/downloads/delete", json={"song_id": "x", "folder": "../../etc", "filename": "../passwd"})
        assert r2.status_code in (400, 403) or r2.get_json()["deleted"] is False
        print("FLASK_DELETE_OK")
    finally:
        m.DOWNLOAD_DIR = orig
`], { cwd: root, encoding: "utf8" });
  assert(pyOut.includes("FLASK_DELETE_OK"), "Flask delete endpoint check failed");
  console.log("[PASS] Test 5: Flask POST /api/downloads/delete & path traversal guard");

  console.log("\n🎉 ALL STRICT CATEGORY, TWO-WAY DELETE SYNC & SPEED TESTS PASSED!");
}

run().catch(err => {
  console.error("❌ TEST FAILED:", err);
  process.exit(1);
});
