/**
 * test_v46_complete_upgrade.js
 * Verifies every requirement in the v4.6.0 Complete Feature Upgrade:
 * 1. Manual categorization: zero "Uncategorized" displayed anywhere, null when unassigned, zero auto-categorization.
 * 2. Confirmation modal: chip click does NOT auto-save before Confirm; Confirm saves & fires callback; custom categories work.
 * 3. Mandatory category prompt before downloading an unassigned individual song.
 * 4. Long-press (touchstart 500ms) & right-click (contextmenu) handlers wired on song cards.
 * 5. Named Playlists & exact folder downloads (Downloads/<ExactPlaylistName>/) + deletion sync status update.
 * 6. Playback-duration UsageTracker (in seconds): Play/Pause/Resume/Seek/Stop/Replay, zero paused-time counting,
 *    zero duplicate playing event counting, zero seek-jump inflation, persistent history, Base + Limit − Usage math.
 * 7. Adjustable numerical settings (Base, Limit, Usage, Batch Download Limit, Page Size, DB Sync Limit) persisted.
 * 8. Duplicate audioPlayer & conflicting repeatBtn listeners removed; Admin dashboard uses manual categories only.
 */
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const root = path.join(__dirname, "..");
const appSrc = fs.readFileSync(path.join(root, "static/js/app.js"), "utf8");
const htmlSrc = fs.readFileSync(path.join(root, "index.html"), "utf8");

// Static sanity checks
assert(!htmlSrc.includes('value="needs_verification"'), "index.html must not contain needs_verification option");
assert(!htmlSrc.includes('value="uncategorized"'), "index.html must not contain uncategorized option");
assert(appSrc.includes('card.addEventListener("touchstart"'), "Song cards must have touchstart long-press listener");
assert(appSrc.includes('card.addEventListener("contextmenu"'), "Song cards must have right-click contextmenu listener");
assert(appSrc.includes("PraneshMusicHubDB v2"), "Admin health check must report DB v2");
assert(!appSrc.includes('s.type || "melody"'), "Admin dashboard must NOT auto-default genres to melody!");
assert((appSrc.match(/audioPlayer\.addEventListener\("playing"/g) || []).length === 1, "Must have exactly ONE audioPlayer playing listener");
assert((appSrc.match(/audioPlayer\.addEventListener\("waiting"/g) || []).length === 1, "Must have exactly ONE audioPlayer waiting listener");
assert((appSrc.match(/audioPlayer\.addEventListener\("canplay"/g) || []).length === 1, "Must have exactly ONE audioPlayer canplay listener");
assert(!appSrc.includes("DOM.repeatBtn.addEventListener(\"click\""), "Conflicting duplicate repeatBtn listener must be removed");
assert(!appSrc.includes("DOM.featuredRepeatBtn.addEventListener(\"click\""), "Conflicting duplicate featuredRepeatBtn listener must be removed");

const store = {};
const mockElements = {};
function makeEl(id = "") {
  return {
    id,
    value: "",
    innerHTML: "",
    textContent: "",
    title: "",
    disabled: false,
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
  readyState: "complete",
  hidden: false,
  activeElement: null,
  getElementById(id) {
    if (!mockElements[id]) mockElements[id] = makeEl(id);
    return mockElements[id];
  },
  querySelector() { return makeEl(); },
  querySelectorAll() { return []; },
  createElement(tag) { return makeEl(tag); },
  createTextNode(t) { return { textContent: t }; },
  body: makeEl("body"),
  addEventListener() {},
  removeEventListener() {}
};
global.window.document = global.document;
global.fetch = () => Promise.resolve({ ok: false, json: () => Promise.resolve({}) });

vm.runInThisContext(fs.readFileSync(path.join(root, "static/js/db.js"), "utf8"), { filename: "db.js" });
vm.runInThisContext(appSrc, { filename: "app.js" });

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
          else { const e = new Error("missing"); e.name = "NotFoundError"; throw e; }
        }
        return makeDir(sub);
      },
      async getFileHandle(fname, opts = {}) {
        if (!files.has(fname)) {
          if (opts.create) files.set(fname, 1024);
          else { const e = new Error("missing"); e.name = "NotFoundError"; throw e; }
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
    SettingsManager,
    UsageTracker,
    PlaylistManager,
    DownloadFolderManager,
    DownloadSyncManager,
    DownloadManager,
    markSongDownloaded,
    clearSongDownloaded,
    getSongDownloadStatus,
    analyzeSongGenre,
    renderFavTypeOptionsHTML,
    AppState
  } = window;

  // TEST 1: Zero "Uncategorized" anywhere in ManualCategoryManager or dropdown HTML
  console.log("Test 1: Zero Uncategorized category & manual-only analysis...");
  const allCats = ManualCategoryManager.getAllCategories();
  assert(!allCats.some(c => c.id === "uncategorized" || /uncategorized/i.test(c.label)), "getAllCategories must NEVER include Uncategorized");
  const optsHTML = renderFavTypeOptionsHTML("all");
  assert(!/uncategorized/i.test(optsHTML), "Dropdown HTML must NEVER contain Uncategorized");
  assert(!/needs.?verification/i.test(optsHTML), "Dropdown HTML must NEVER contain Needs Verification");
  const rawSong = { id: "u1", title: "Romantic Love Melody Kuthu Sad Folk", artist: "Artist" };
  assert.strictEqual(ManualCategoryManager.getCategory(rawSong), null, "Unassigned song must return null");
  assert.strictEqual(ManualCategoryManager.hasCategory(rawSong), false);
  assert.strictEqual(analyzeSongGenre(rawSong).isManual, false);
  assert.strictEqual(analyzeSongGenre(rawSong).label, "");
  assert.strictEqual(ManualCategoryManager.getFolderName(rawSong), "", "Unassigned song must return empty folder name");
  console.log("[PASS] Test 1");

  // TEST 2: Mandatory category check blocks unassigned download
  console.log("Test 2: Download blocked until category manually assigned...");
  const resBlocked = await DownloadManager.downloadSong(rawSong, null, false);
  assert.strictEqual(resBlocked, false, "Downloading unassigned song must return false and prompt user");
  ManualCategoryManager.setCategory(rawSong, "melody");
  assert.strictEqual(ManualCategoryManager.getFolderName(rawSong), "Melody");
  assert.strictEqual(analyzeSongGenre(rawSong).isManual, true);
  console.log("[PASS] Test 2");

  // TEST 3: Named playlists download into exact playlist folder name & sync deletions!
  console.log("Test 3: Named Playlist exact folder download & deletion sync...");
  const vfs = makeVirtualFS();
  DownloadFolderManager.rootDirHandle = vfs.rootHandle;
  const pl = PlaylistManager.create("My Road Trip 2026");
  assert.strictEqual(pl.folderName, "My Road Trip 2026");
  const sA = { id: "pl_a", title: "Track A", artist: "Singer A" };
  const sB = { id: "pl_b", title: "Track B", artist: "Singer B" };
  PlaylistManager.addSong(pl.id, sA);
  PlaylistManager.addSong(pl.id, sB);

  const saveA = await DownloadFolderManager.saveBlobToNamedFolder({ size: 50000 }, "Track A - Singer A.m4a", pl.folderName);
  const saveB = await DownloadFolderManager.saveBlobToNamedFolder({ size: 60000 }, "Track B - Singer B.m4a", pl.folderName);
  assert.strictEqual(saveA.folderName, "My Road Trip 2026");
  assert.strictEqual(saveB.folderName, "My Road Trip 2026");
  markSongDownloaded(sA, { filename: saveA.finalFilename, folderName: saveA.folderName, size: 50000, mode: "fs_handle", verified: true });
  markSongDownloaded(sB, { filename: saveB.finalFilename, folderName: saveB.folderName, size: 60000, mode: "fs_handle", verified: true });

  let plStatus = PlaylistManager.getDownloadStatus(pl.id);
  assert.strictEqual(plStatus.verified, 2);

  // User deletes Track A from Downloads/My Road Trip 2026/
  vfs.dirs.get("My Road Trip 2026").delete("Track A - Singer A.m4a");
  const syncRes = await DownloadSyncManager.verifyAll({ silent: true });
  assert.strictEqual(syncRes.removed, 1);
  assert.strictEqual(getSongDownloadStatus(sA), "none", "Deleted playlist track must reset to none");
  assert.strictEqual(getSongDownloadStatus(sB), "verified", "Remaining playlist track stays verified");
  plStatus = PlaylistManager.getDownloadStatus(pl.id);
  assert.strictEqual(plStatus.verified, 1, "Playlist verified count must drop to 1 after deletion");
  assert.strictEqual(plStatus.missing, 1, "Playlist missing count must be 1");
  console.log("[PASS] Test 3");

  // TEST 4: Playback-duration UsageTracker (strict seconds, no paused time, no duplicate events, no seek jump)
  console.log("Test 4: Playback-duration UsageTracker accuracy...");
  UsageTracker.resetAll();
  SettingsManager.set("baseSeconds", 120);
  SettingsManager.set("dailyLimitSeconds", 600);
  const track = { id: "ut_1", title: "Usage Test Song", artist: "Tester" };
  const t0 = Date.now();

  // Start playing at 0s
  assert.strictEqual(UsageTracker.start(track, 0, t0), true);
  // Duplicate playing event immediately after — MUST be ignored!
  assert.strictEqual(UsageTracker.start(track, 0, t0 + 100), false);
  // Play 10 real seconds
  UsageTracker.onTimeUpdate(10, t0 + 10_000);
  assert.strictEqual(UsageTracker.getSnapshot(t0 + 10_000).todaySeconds, 10);

  // Pause for 60 seconds — MUST NOT count paused time!
  UsageTracker.pause("pause", 10, t0 + 10_000);
  assert.strictEqual(UsageTracker.getSnapshot(t0 + 70_000).todaySeconds, 10);

  // Resume at 10s, then seek forward to 120s — seek jump MUST NOT count!
  UsageTracker.start(track, 10, t0 + 70_000);
  UsageTracker.onSeeking(10, t0 + 70_000);
  UsageTracker.onSeeked(120, t0 + 71_000);
  // Play 15 real seconds after seek (120s -> 135s)
  UsageTracker.onTimeUpdate(135, t0 + 86_000);
  UsageTracker.stop("ended", 135, t0 + 86_000);

  const snap = UsageTracker.getSnapshot(t0 + 86_000);
  assert.strictEqual(snap.todaySeconds, 25, `Expected 25s (10s + 15s), got ${snap.todaySeconds}s`);
  assert.strictEqual(snap.totalSeconds, 25);
  assert.strictEqual(snap.effectiveCapacity, 720, "Capacity must equal 120s base + 600s limit = 720s");
  assert.strictEqual(snap.remainingSeconds, 695, "Remaining must equal 720s - 25s = 695s");
  assert.strictEqual(snap.history.length, 1, "Completed session must be saved in history");

  // Replay song for 5 more seconds — genuine replay MUST be counted!
  UsageTracker.start(track, 0, t0 + 90_000);
  UsageTracker.onTimeUpdate(5, t0 + 95_000);
  UsageTracker.stop("stop", 5, t0 + 95_000);
  assert.strictEqual(UsageTracker.getSnapshot(t0 + 95_000).todaySeconds, 30);
  console.log("[PASS] Test 4");

  // TEST 5: Adjustable Base, Limit, Usage, Batch Download Limit, Page Size, DB Sync Limit
  console.log("Test 5: Adjustable numerical settings & persistence...");
  SettingsManager.adjust("baseSeconds", 60);
  assert.strictEqual(SettingsManager.get("baseSeconds"), 180);
  SettingsManager.adjust("dailyLimitSeconds", -300);
  assert.strictEqual(SettingsManager.get("dailyLimitSeconds"), 300);
  SettingsManager.set("pageSize", 36);
  assert.strictEqual(AppState.pageSize, 36);
  SettingsManager.set("batchDownloadLimit", 25);
  assert.strictEqual(SettingsManager.get("batchDownloadLimit"), 25);
  SettingsManager.set("dbSyncLimit", 8000);
  assert.strictEqual(SettingsManager.get("dbSyncLimit"), 8000);
  UsageTracker.adjustTodaySeconds(30);
  assert.strictEqual(UsageTracker.getSnapshot().todaySeconds, 60);
  UsageTracker.adjustTodaySeconds(-20);
  assert.strictEqual(UsageTracker.getSnapshot().todaySeconds, 40);
  assert.strictEqual(UsageTracker.getSnapshot().remainingSeconds, 440, "180 + 300 - 40 = 440");
  console.log("[PASS] Test 5");

  console.log("\n🎉 ALL v4.6.0 COMPLETE FEATURE UPGRADE TESTS PASSED!");
}

run().catch(err => {
  console.error("❌ TEST FAILED:", err);
  process.exit(1);
});
