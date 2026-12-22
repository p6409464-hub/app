/**
 * test_download_sync.js
 * Verifies Requirement 8: Real-Time Download Status Synchronization
 */
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const { execFileSync } = require("child_process");

const root = path.join(__dirname, "..");

const store = {};
const mockElements = {};
const docListeners = {};
const winListeners = {};

function makeEl(id = "") {
  return {
    id,
    value: "",
    innerHTML: "",
    textContent: "",
    title: "",
    style: {},
    dataset: {},
    attrs: {},
    listeners: {},
    classList: {
      _s: new Set(),
      add(...cs) { cs.forEach(c => this._s.add(c)); },
      remove(...cs) { cs.forEach(c => this._s.delete(c)); },
      contains(c) { return this._s.has(c); },
      toggle(c, f) { f === undefined ? (this._s.has(c) ? this._s.delete(c) : this._s.add(c)) : (f ? this._s.add(c) : this._s.delete(c)); }
    },
    addEventListener(ev, fn) {
      if (!this.listeners[ev]) this.listeners[ev] = [];
      this.listeners[ev].push(fn);
    },
    removeEventListener() {},
    querySelector() { return null; },
    querySelectorAll() { return []; },
    appendChild() {},
    removeChild() {},
    setAttribute(k, v) { this.attrs[k] = String(v); },
    getAttribute(k) { return this.attrs[k] || null; },
    removeAttribute(k) { delete this.attrs[k]; },
    closest() { return null; },
    focus() {},
    blur() {}
  };
}

global.window = {
  location: { search: "", origin: "", hostname: "example.github.io" },
  innerWidth: 390,
  addEventListener(ev, fn) {
    if (!winListeners[ev]) winListeners[ev] = [];
    winListeners[ev].push(fn);
  },
  removeEventListener() {},
  dispatchEvent() {}
};
global.window.window = global.window;
global.Audio = function() {
  return { preload: "", volume: 1, src: "", paused: true, addEventListener() {}, play() { return Promise.resolve(); }, pause() {} };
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
  readyState: "complete",
  hidden: false,
  getElementById(id) {
    if (!mockElements[id]) mockElements[id] = makeEl(id);
    return mockElements[id];
  },
  querySelector() { return makeEl(); },
  querySelectorAll() { return []; },
  createElement(tag) { return makeEl(tag); },
  createTextNode(t) { return { textContent: t }; },
  body: makeEl("body"),
  addEventListener(ev, fn) {
    if (!docListeners[ev]) docListeners[ev] = [];
    docListeners[ev].push(fn);
  },
  removeEventListener() {}
};
global.window.document = global.document;
global.fetch = () => Promise.resolve({ ok: false, json: () => Promise.resolve({}) });

// Load db.js & app.js
vm.runInThisContext(fs.readFileSync(path.join(root, "static/js/db.js"), "utf8"), { filename: "db.js" });
vm.runInThisContext(fs.readFileSync(path.join(root, "static/js/app.js"), "utf8"), { filename: "app.js" });

// Helper: In-memory virtual FileSystemDirectoryHandle
function makeVirtualFS() {
  const dirs = new Map(); // folderName -> Map<filename, size>
  function makeDirHandle(name) {
    if (!dirs.has(name)) dirs.set(name, new Map());
    const files = dirs.get(name);
    return {
      kind: "directory",
      name,
      async queryPermission() { return "granted"; },
      async requestPermission() { return "granted"; },
      async getDirectoryHandle(subName, opts = {}) {
        if (!dirs.has(subName)) {
          if (opts.create) dirs.set(subName, new Map());
          else {
            const err = new Error(`Directory not found: ${subName}`);
            err.name = "NotFoundError";
            throw err;
          }
        }
        return makeDirHandle(subName);
      },
      async getFileHandle(fname, opts = {}) {
        if (!files.has(fname)) {
          if (opts.create) files.set(fname, 1024);
          else {
            const err = new Error(`File not found: ${fname}`);
            err.name = "NotFoundError";
            throw err;
          }
        }
        return {
          kind: "file",
          name: fname,
          async getFile() {
            return { name: fname, size: files.get(fname) };
          },
          async createWritable() {
            return {
              async write(blob) {
                files.set(fname, blob && typeof blob.size === "number" ? blob.size : 1024);
              },
              async close() {}
            };
          }
        };
      },
      async *values() {
        for (const [subName] of dirs.entries()) {
          if (subName !== name) yield makeDirHandle(subName);
        }
      }
    };
  }
  return {
    rootHandle: makeDirHandle("Downloads"),
    deleteFile(folder, fname) {
      if (dirs.has(folder)) dirs.get(folder).delete(fname);
    },
    setFileSize(folder, fname, size) {
      if (!dirs.has(folder)) dirs.set(folder, new Map());
      dirs.get(folder).set(fname, size);
    },
    hasFile(folder, fname) {
      return dirs.has(folder) && dirs.get(folder).has(fname);
    }
  };
}

async function run() {
  const {
    MusicDB,
    ManualCategoryManager,
    DownloadFolderManager,
    DownloadSyncManager,
    markSongDownloaded,
    isSongDownloaded,
    getSongDownloadStatus,
    getDownloadRecord,
    clearSongDownloaded,
    AppState
  } = window;

  // TEST 1: MusicDB settings store persists directory handle
  console.log("Test 1: MusicDB putSetting/getSetting/deleteSetting...");
  const vfs = makeVirtualFS();
  const saved = await MusicDB.putSetting("downloads_dir_handle", vfs.rootHandle);
  assert.strictEqual(saved, true, "putSetting must succeed");
  const restored = await MusicDB.getSetting("downloads_dir_handle");
  assert.strictEqual(restored, vfs.rootHandle, "getSetting must return stored handle");
  console.log("[PASS] Test 1");

  // TEST 2: Real file saved in manual category folder -> verified Downloaded
  console.log("Test 2: Saving song to Melody/ and verifying...");
  const song1 = { id: "sync_s1", title: "Munbe Vaa", artist: "A. R. Rahman" };
  const song2 = { id: "sync_s2", title: "Vaathi Coming", artist: "Anirudh" };
  ManualCategoryManager.setCategory(song1, "melody");
  ManualCategoryManager.setCategory(song2, "kuthu");
  DownloadFolderManager.rootDirHandle = vfs.rootHandle;

  const save1 = await DownloadFolderManager.saveBlobToCategoryFolder({ size: 204800 }, "Munbe Vaa - A. R. Rahman.m4a", song1);
  const save2 = await DownloadFolderManager.saveBlobToCategoryFolder({ size: 307200 }, "Vaathi Coming - Anirudh.m4a", song2);
  assert.strictEqual(save1.savedDirectly, true);
  assert.strictEqual(save1.folderName, "Melody");
  assert.strictEqual(save2.folderName, "Kuthu");

  markSongDownloaded(song1, {
    filename: save1.finalFilename,
    folderName: save1.folderName,
    size: 204800,
    mode: "fs_handle",
    verified: true
  });
  markSongDownloaded(song2, {
    filename: save2.finalFilename,
    folderName: save2.folderName,
    size: 307200,
    mode: "fs_handle",
    verified: true
  });

  assert.strictEqual(getSongDownloadStatus(song1), "verified");
  assert.strictEqual(getSongDownloadStatus(song2), "verified");
  assert.strictEqual(isSongDownloaded(song1), true);

  const syncOk = await DownloadSyncManager.verifyAll({ silent: true });
  assert.strictEqual(syncOk.mode, "fs_handle");
  assert.strictEqual(syncOk.verified, 2);
  assert.strictEqual(syncOk.removed, 0);
  console.log("[PASS] Test 2");

  // TEST 3: User deletes song1 from Files app -> sync detects missing & clears Downloaded status!
  console.log("Test 3: External file deletion detection & re-download readiness...");
  vfs.deleteFile("Melody", "Munbe Vaa - A. R. Rahman.m4a");
  const syncAfterDel = await DownloadSyncManager.verifyAll({ silent: true });
  assert.strictEqual(syncAfterDel.verified, 1, "Only song2 should remain verified");
  assert.strictEqual(syncAfterDel.removed, 1, "Deleted song1 must be removed");
  assert.strictEqual(isSongDownloaded(song1), false, "Deleted song1 must NOT be marked Downloaded");
  assert.strictEqual(getSongDownloadStatus(song1), "none", "Deleted song1 status must reset to none");
  assert.strictEqual(getSongDownloadStatus(song2), "verified", "song2 must stay verified");
  assert.strictEqual(ManualCategoryManager.getFolderName(song1), "Melody", "Manual category Melody must be preserved after deletion!");
  console.log("[PASS] Test 3");

  // TEST 4: Zero-byte corrupt file treated as missing & cleared
  console.log("Test 4: Zero-byte corrupt file detection...");
  vfs.setFileSize("Kuthu", "Vaathi Coming - Anirudh.m4a", 0);
  const syncZero = await DownloadSyncManager.verifyAll({ silent: true });
  assert.strictEqual(syncZero.removed, 1, "Zero-byte file must be treated as missing");
  assert.strictEqual(isSongDownloaded(song2), false, "Zero-byte song2 must NOT be marked Downloaded");
  console.log("[PASS] Test 4");

  // TEST 5: File moved to another category folder is still detected & updated
  console.log("Test 5: Moved file detection across category folders...");
  vfs.setFileSize("Uncategorized", "Munbe Vaa - A. R. Rahman.m4a", 150000);
  markSongDownloaded(song1, {
    filename: "Munbe Vaa - A. R. Rahman.m4a",
    folderName: "Melody",
    size: 150000,
    mode: "fs_handle",
    verified: true
  });
  const syncMoved = await DownloadSyncManager.verifyAll({ silent: true });
  assert.strictEqual(syncMoved.verified, 1, "Moved file should still be found across subfolders");
  assert.strictEqual(getDownloadRecord(song1).folderName, "Uncategorized", "Folder record should update to actual folder");
  console.log("[PASS] Test 5");

  // TEST 6: Sandboxed Android browser (no handle, no backend) -> honest "unverified" status
  console.log("Test 6: Sandboxed browser honesty (no fake verified status)...");
  clearSongDownloaded(song1);
  DownloadFolderManager.rootDirHandle = null;
  const song3 = { id: "sync_s3", title: "Kanne Kalaimane", artist: "Yesudas" };
  markSongDownloaded(song3, {
    filename: "Kanne Kalaimane - Yesudas.m4a",
    folderName: "Uncategorized",
    size: 98000,
    mode: "browser_download",
    verified: false
  });
  assert.strictEqual(getSongDownloadStatus(song3), "unverified", "Browser download without FS access must be unverified");
  const sandboxSync = await DownloadSyncManager.verifyAll({ silent: true });
  assert.strictEqual(sandboxSync.mode, "sandbox_unverified");
  assert.strictEqual(sandboxSync.verified, 0, "Sandbox mode must NEVER claim files were verified!");
  console.log("[PASS] Test 6");

  // TEST 7: Android File Picker Fallback (<input type="file" webkitdirectory>)
  console.log("Test 7: Android webkitdirectory fallback verification...");
  const song4 = { id: "sync_s4", title: "Rowdy Baby", artist: "Dhanush" };
  markSongDownloaded(song4, {
    filename: "Rowdy Baby - Dhanush.m4a",
    folderName: "Kuthu",
    size: 120000,
    mode: "browser_download",
    verified: false
  });
  // Simulate user choosing Download folder containing ONLY Kanne Kalaimane (Rowdy Baby was deleted!)
  const pickerSummary = DownloadSyncManager.verifyAgainstFileList([
    { name: "Kanne Kalaimane - Yesudas.m4a", size: 98000, webkitRelativePath: "Download/Uncategorized/Kanne Kalaimane - Yesudas.m4a" }
  ]);
  assert.strictEqual(pickerSummary.verified, 1);
  assert.strictEqual(pickerSummary.removed, 1);
  assert.strictEqual(getSongDownloadStatus(song3), "verified", "Present file should become verified");
  assert.strictEqual(isSongDownloaded(song4), false, "Missing file from picker must be cleared!");
  console.log("[PASS] Test 7");

  // TEST 8: visibilitychange & focus auto-sync listeners registered
  console.log("Test 8: Lifecycle listeners (visibilitychange, focus)...");
  DownloadSyncManager.init();
  assert(Array.isArray(docListeners.visibilitychange) && docListeners.visibilitychange.length >= 1, "visibilitychange listener must be registered");
  assert(Array.isArray(winListeners.focus) && winListeners.focus.length >= 1, "focus listener must be registered");
  console.log("[PASS] Test 8");

  // TEST 9: Flask backend /api/downloads/verify checks real disk & blocks path traversal
  console.log("Test 9: Flask POST /api/downloads/verify endpoint & path traversal guard...");
  const pyCheck = execFileSync("python", ["-c", `
import os, tempfile, json
import app as m
with tempfile.TemporaryDirectory() as td:
    orig = m.DOWNLOAD_DIR
    m.DOWNLOAD_DIR = td
    try:
        mel_dir = os.path.join(td, "Melody")
        os.makedirs(mel_dir, exist_ok=True)
        real_f = os.path.join(mel_dir, "TestSong.mp3")
        with open(real_f, "wb") as f:
            f.write(b"1" * 1024)
        zero_f = os.path.join(mel_dir, "ZeroSong.mp3")
        with open(zero_f, "wb") as f:
            pass
        client = m.app.test_client()
        resp = client.post("/api/downloads/verify", json={"files": [
            {"song_id": "s1", "folder": "Melody", "filename": "TestSong.mp3"},
            {"song_id": "s2", "folder": "Melody", "filename": "DeletedSong.mp3"},
            {"song_id": "s3", "folder": "Melody", "filename": "ZeroSong.mp3"},
            {"song_id": "s4", "folder": "../../Windows", "filename": "../win.ini"}
        ]})
        assert resp.status_code == 200, f"bad status {resp.status_code}"
        data = resp.get_json()
        ex_ids = [x["song_id"] for x in data["existing"]]
        miss_ids = [x["song_id"] for x in data["missing"]]
        assert ex_ids == ["s1"], f"expected ['s1'], got {ex_ids}"
        assert set(miss_ids) == {"s2", "s3", "s4"}, f"unexpected missing {miss_ids}"
        print("FLASK_VERIFY_OK")
    finally:
        m.DOWNLOAD_DIR = orig
`], { cwd: root, encoding: "utf8" });
  assert(pyCheck.includes("FLASK_VERIFY_OK"), `Flask verify test failed: ${pyCheck}`);
  console.log("[PASS] Test 9");

  console.log("\n🎉 ALL 9 REAL-TIME DOWNLOAD SYNC TESTS PASSED!");
}

run().catch(err => {
  console.error("❌ TEST FAILED:", err);
  process.exit(1);
});
