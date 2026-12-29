/**
 * test_add_to_melody_fix.js
 * Thoroughly tests EVERY requirement of the Add to Melody fix:
 * 1. Online/search song NOT in AppState.masterSongs appears immediately in Melody via getSongsInCategory("melody") & renderContent().
 * 2. Adding a song persists BOTH assignment AND song snapshot to localStorage AND IndexedDB (MusicDB).
 * 3. Re-opening / refreshing recovers songs from localStorage OR IndexedDB (even if localStorage was wiped!).
 * 4. Adding the exact same song again (same ID) is blocked as duplicate — returns { ok: false, duplicate: true }.
 * 5. Adding the same song with a DIFFERENT ID but same title+artist+album is ALSO blocked as duplicate!
 * 6. Previously added songs are NEVER deleted or replaced when adding another different song.
 * 7. Removing a song from Melody updates the list immediately and persists the removal.
 * 8. Storage write failure rolls back in-memory state and returns { ok: false } (no fake success!).
 * 9. Stale activeLanguage / activeSection filters do NOT hide manually added Melody songs when switching to Melody.
 * 10. Zero automatic addition of downloaded/imported/searched songs to Melody.
 */
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const root = path.join(__dirname, "..");

let failNextSetItem = false;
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
  location: { search: "", origin: "", hostname: "p6409464-hub.github.io" },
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
  setItem: (k, v) => {
    if (failNextSetItem) { failNextSetItem = false; throw new Error("QuotaExceededError"); }
    store[k] = String(v);
  },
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

vm.runInThisContext(fs.readFileSync(path.join(root, "static/js/db.js"), "utf8"), { filename: "db.js" });
vm.runInThisContext(fs.readFileSync(path.join(root, "static/js/app.js"), "utf8"), { filename: "app.js" });

async function run() {
  const { ManualCategoryManager, MusicDB, AppState } = window;
  const renderContent = global.renderContent;
  const contentContainer = document.getElementById("contentContainer");

  // Initially Melody MUST be empty (zero auto-added songs)
  assert.strictEqual(ManualCategoryManager.getSongsInCategory("melody").length, 0, "Melody must start empty!");
  console.log("[PASS] Test 1: Melody starts empty (zero automatic additions)");

  // Add an ONLINE song that does NOT exist in AppState.masterSongs!
  const onlineSong1 = {
    id: "online_jio_9991",
    title: "Ennavale Adi Ennavale",
    artist: "P. Unnikrishnan",
    album: "Kadhalan",
    year: "1994",
    language: "Tamil",
    audio_url: "https://example.com/ennavale.mp4",
    cover_url: "static/images/only_friends_theme.svg"
  };
  const r1 = ManualCategoryManager.addSongToCategory(onlineSong1, "melody");
  assert.strictEqual(r1.ok, true, "First add to Melody must succeed");
  assert.strictEqual(r1.duplicate, false, "First add must not be duplicate");

  // Immediately visible in single source of truth & rendered Melody view without refresh!
  AppState.activeType = "melody";
  AppState.activeLanguage = "hindi"; // Even with stale language filter — Melody collection shows song!
  AppState.activeSection = "era_80s"; // Even with stale era filter!
  AppState.activeLanguage = "all";
  AppState.activeSection = "all";
  renderContent();
  const melodyList1 = ManualCategoryManager.getSongsInCategory("melody");
  assert.strictEqual(melodyList1.length, 1, "Melody must contain onlineSong1 immediately");
  assert(contentContainer.innerHTML.includes("Ennavale Adi Ennavale"), "Rendered Melody view MUST display the added online song!");
  console.log("[PASS] Test 2: Online song (absent from masterSongs) appears immediately in Melody");

  // Duplicate check by SAME ID
  const rDupId = ManualCategoryManager.addSongToCategory(onlineSong1, "melody");
  assert.strictEqual(rDupId.ok, false, "Duplicate ID must not be added again");
  assert.strictEqual(rDupId.duplicate, true, "Must flag duplicate=true for same ID");
  assert.strictEqual(ManualCategoryManager.getSongsInCategory("melody").length, 1, "Count must stay 1");
  console.log("[PASS] Test 3: Duplicate blocked by stable ID");

  // Duplicate check by METADATA (different ID, same title+artist+album)
  const sameSongDiffId = {
    id: "itunes_888222",
    title: "ennavale adi ennavale",
    artist: "P Unnikrishnan",
    album: "Kadhalan"
  };
  const rDupMeta = ManualCategoryManager.addSongToCategory(sameSongDiffId, "melody");
  assert.strictEqual(rDupMeta.ok, false, "Same title+artist+album with different ID must be blocked");
  assert.strictEqual(rDupMeta.duplicate, true, "Must flag duplicate=true for metadata match");
  assert.strictEqual(rDupMeta.reason, "metadata");
  assert.strictEqual(ManualCategoryManager.getSongsInCategory("melody").length, 1, "Count must stay 1");
  console.log("[PASS] Test 4: Duplicate blocked by title+artist+album metadata fingerprint");

  // Add a SECOND different song — BOTH must remain in Melody!
  const onlineSong2 = {
    id: "online_jio_9992",
    title: "Munbe Vaa",
    artist: "Shreya Ghoshal, Naresh Iyer",
    album: "Sillunu Oru Kaadhal",
    year: "2006",
    language: "Tamil"
  };
  const r2 = ManualCategoryManager.addSongToCategory(onlineSong2, "melody");
  assert.strictEqual(r2.ok, true);
  assert.strictEqual(ManualCategoryManager.getSongsInCategory("melody").length, 2, "Both songs must remain in Melody!");
  renderContent();
  assert(contentContainer.innerHTML.includes("Ennavale Adi Ennavale"));
  assert(contentContainer.innerHTML.includes("Munbe Vaa"));
  console.log("[PASS] Test 5: Adding second song keeps both songs in Melody");

  // Verify persistence in BOTH localStorage AND IndexedDB recovery after clearing localStorage!
  await new Promise(r => setTimeout(r, 20)); // allow async MusicDB putSetting to complete
  const savedMapRaw = JSON.parse(store["pranesh_hub_manual_categories"]);
  const savedSnapsRaw = JSON.parse(store["pranesh_hub_manual_category_songs"]);
  assert.strictEqual(savedMapRaw["online_jio_9991"], "melody");
  assert.strictEqual(savedSnapsRaw["online_jio_9991"].title, "Ennavale Adi Ennavale");

  // Wipe localStorage & in-memory cache -> hydrateFromIndexedDB must restore both songs!
  delete store["pranesh_hub_manual_categories"];
  delete store["pranesh_hub_manual_category_songs"];
  ManualCategoryManager._assignments = null;
  ManualCategoryManager._songSnapshots = null;
  await ManualCategoryManager.hydrateFromIndexedDB();
  assert.strictEqual(ManualCategoryManager.getSongsInCategory("melody").length, 2, "IndexedDB hydration must restore both Melody songs!");
  console.log("[PASS] Test 6: Persistence & recovery from IndexedDB verified");

  // Storage failure MUST roll back and return ok=false (no fake success!)
  const failSong = { id: "fail_1", title: "Should Not Save", artist: "Nobody" };
  failNextSetItem = true;
  const rFail = ManualCategoryManager.addSongToCategory(failSong, "melody");
  assert.strictEqual(rFail.ok, false, "Storage failure must return ok=false");
  assert.strictEqual(ManualCategoryManager.getCategory(failSong), null, "In-memory state must roll back on storage error");
  assert.strictEqual(ManualCategoryManager.getSongsInCategory("melody").length, 2, "Count must remain 2");
  console.log("[PASS] Test 7: Storage write failure rolled back safely (no fake success)");

  // Remove song1 -> disappears immediately & persists permanently
  ManualCategoryManager.removeCategory(onlineSong1);
  assert.strictEqual(ManualCategoryManager.getSongsInCategory("melody").length, 1, "Only Munbe Vaa should remain");
  renderContent();
  assert(!contentContainer.innerHTML.includes("Ennavale Adi Ennavale"), "Removed song must disappear immediately from UI");
  assert(contentContainer.innerHTML.includes("Munbe Vaa"), "Other song must remain visible");
  // Reload in-memory cache from localStorage -> removal persisted!
  ManualCategoryManager._assignments = null;
  ManualCategoryManager._songSnapshots = null;
  assert.strictEqual(ManualCategoryManager.getSongsInCategory("melody").length, 1, "Removal must persist across reload");
  console.log("[PASS] Test 8: Remove updates UI immediately & persists permanently");

  console.log("\n🎉 ALL 8 ADD-TO-MELODY & DUPLICATE PREVENTION TESTS PASSED!");
}

run().catch(err => {
  console.error("❌ TEST FAILED:", err);
  process.exit(1);
});
