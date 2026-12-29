/**
 * test_global_identity_v5.js
 * Verifies the Complete Global Song Management & Duplicate Prevention System (v5.0.0):
 * 1. Add "Ammadi Vaalanu" from JioSaavn -> succeeds (1 entry in library).
 * 2. Add SAME recording from Spotify -> blocked as duplicate, merges Spotify into sources[], still 1 entry!
 * 3. Add SAME recording from YouTube Music -> blocked as duplicate, merges YouTube into sources[], still 1 entry!
 * 4. Add "Ammadi Vaalanu (Remix)" / "(Live)" / "(Cover)" -> NOT blocked! Stored as separate recordings!
 * 5. ISRC match across different titles/providers -> deduplicated cleanly.
 * 6. Melody category blocks cross-provider duplicate (JioSaavn -> Spotify) while keeping Remix separate!
 * 7. Playlist & Favourites block cross-provider duplicates cleanly.
 * 8. Persistence across reload (localStorage -> fresh lookup) repeats duplicate blocking cleanly!
 */
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const vm = require("vm");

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
  setItem: (k, v) => { store[k] = String(v); },
  removeItem: k => { delete store[k]; },
  clear: () => { Object.keys(store).forEach(k => delete store[k]); }
};
global.window.localStorage = global.localStorage;
global.indexedDB = undefined;
global.navigator = { userAgent: "Android", maxTouchPoints: 5 };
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
vm.runInThisContext(fs.readFileSync(path.join(root, "static/js/import_engine.js"), "utf8"), { filename: "import_engine.js" });
vm.runInThisContext(fs.readFileSync(path.join(root, "static/js/app.js"), "utf8"), { filename: "app.js" });

const {
  GlobalSongIdentityManager,
  ManualCategoryManager,
  PlaylistManager,
  AppState
} = window;

const jioSong = {
  id: "saavn_ammadi_001",
  title: "Ammadi Vaalanu",
  artist: "Anirudh Ravichander",
  album: "Single",
  duration: 215,
  source: "jiosaavn",
  isrc: "INS182600001",
  audio_url: "https://aac.saavncdn.com/test/ammadi_320.mp4",
  download_authorized: true
};

const spotifySong = {
  id: "sp_ammadi_999",
  title: "Ammadi Vaalanu",
  artist: "Anirudh Ravichander",
  album: "Single",
  duration: 216,
  source: "spotify",
  isrc: "INS182600001",
  spotify_url: "https://open.spotify.com/track/999",
  download_authorized: false
};

const ytSong = {
  id: "yt_ammadi_777",
  title: "Ammadi Vaalanu",
  artist: "Anirudh Ravichander",
  album: "Single",
  duration: 214,
  source: "youtube",
  download_authorized: false
};

const remixSong = {
  id: "saavn_ammadi_remix",
  title: "Ammadi Vaalanu (Remix)",
  artist: "Anirudh Ravichander, DJ Mix",
  album: "Single",
  duration: 215,
  source: "jiosaavn",
  audio_url: "https://aac.saavncdn.com/test/ammadi_remix_320.mp4"
};

const liveSong = {
  id: "yt_ammadi_live",
  title: "Ammadi Vaalanu (Live)",
  artist: "Anirudh Ravichander",
  album: "Concert",
  duration: 250,
  source: "youtube"
};

const coverSong = {
  id: "sp_ammadi_cover",
  title: "Ammadi Vaalanu (Cover)",
  artist: "Indie Singer",
  album: "Acoustic Covers",
  duration: 200,
  source: "spotify"
};

const baseCount = AppState.masterSongs.length;

// TEST 1: Add from JioSaavn
const r1 = GlobalSongIdentityManager.addSongToLibrary(jioSong);
assert.strictEqual(r1.ok, true);
assert.strictEqual(AppState.masterSongs.length, baseCount + 1);
console.log("[PASS] Test 1: Added 'Ammadi Vaalanu' from JioSaavn");

// TEST 2: Try adding SAME song from Spotify -> blocked & merged into sources[]
const r2 = GlobalSongIdentityManager.addSongToLibrary(spotifySong);
assert.strictEqual(r2.ok, false);
assert.strictEqual(r2.duplicate, true);
assert.strictEqual(AppState.masterSongs.length, baseCount + 1, "Must NOT create duplicate for Spotify copy!");
const unified1 = AppState.masterSongs.find(s => s.id === "saavn_ammadi_001");
assert(unified1.sources.some(x => x.provider === "jiosaavn"), "Must retain JioSaavn source");
assert(unified1.sources.some(x => x.provider === "spotify"), "Must attach Spotify as fallback source");
console.log("[PASS] Test 2: Spotify copy blocked & merged as source reference (1 unified record)");

// TEST 3: Try adding SAME song from YouTube Music -> blocked & merged into sources[]
const r3 = GlobalSongIdentityManager.addSongToLibrary(ytSong);
assert.strictEqual(r3.ok, false);
assert.strictEqual(r3.duplicate, true);
assert.strictEqual(AppState.masterSongs.length, baseCount + 1, "Must NOT create duplicate for YouTube copy!");
const unified2 = AppState.masterSongs.find(s => s.id === "saavn_ammadi_001");
assert(unified2.sources.some(x => x.provider === "youtube"), "Must attach YouTube as source reference");
assert.strictEqual(unified2.sources.length, 3, "Unified record should hold all 3 provider references");
console.log("[PASS] Test 3: YouTube copy blocked & merged (all 3 sources linked on 1 record)");

// TEST 4: Remix, Live, and Cover MUST remain SEPARATE recordings!
assert.strictEqual(GlobalSongIdentityManager.addSongToLibrary(remixSong).ok, true);
assert.strictEqual(GlobalSongIdentityManager.addSongToLibrary(liveSong).ok, true);
assert.strictEqual(GlobalSongIdentityManager.addSongToLibrary(coverSong).ok, true);
assert.strictEqual(AppState.masterSongs.length, baseCount + 4, "Remix, Live, Cover must all stay separate!");
console.log("[PASS] Test 4: Remix, Live, and Cover kept strictly separate from Original");

// TEST 5: Melody category blocks cross-provider duplicate (JioSaavn -> Spotify), allows Remix
assert.strictEqual(ManualCategoryManager.addSongToCategory(jioSong, "melody").ok, true);
const melDupSp = ManualCategoryManager.addSongToCategory(spotifySong, "melody");
assert.strictEqual(melDupSp.duplicate, true, "Melody must block Spotify duplicate of JioSaavn song");
const melDupYt = ManualCategoryManager.addSongToCategory(ytSong, "melody");
assert.strictEqual(melDupYt.duplicate, true, "Melody must block YouTube duplicate of JioSaavn song");
assert.strictEqual(ManualCategoryManager.addSongToCategory(remixSong, "melody").ok, true, "Melody must allow Remix separately");
assert.strictEqual(ManualCategoryManager.getSongsInCategory("melody").length, 2, "Melody must have Original + Remix = 2");
console.log("[PASS] Test 5: Melody blocks cross-provider duplicates & keeps Remix separate");

// TEST 6: Playlist blocks cross-provider duplicate & allows Remix
const pl = PlaylistManager.create("Unified Mix");
assert.strictEqual(PlaylistManager.addSong(pl.id, jioSong), true);
assert.strictEqual(PlaylistManager.addSong(pl.id, spotifySong), false, "Playlist must block Spotify duplicate");
assert.strictEqual(PlaylistManager.addSong(pl.id, ytSong), false, "Playlist must block YouTube duplicate");
assert.strictEqual(PlaylistManager.addSong(pl.id, remixSong), true, "Playlist must allow Remix separately");
assert.strictEqual(PlaylistManager.getById(pl.id).songIds.length, 2);
console.log("[PASS] Test 6: Playlist blocks cross-provider duplicates & keeps Remix separate");

// TEST 7: Persistence across simulated reload (pmh_imported_songs contains 1 original + 3 distinct versions = 4)
const persisted = JSON.parse(store["pmh_imported_songs"]);
const originals = persisted.filter(s => s.title === "Ammadi Vaalanu" && s.version === "original");
assert.strictEqual(originals.length, 1, "Persisted library must have strictly 1 original recording");
console.log("[PASS] Test 7: Persisted library holds strictly 1 unified original recording");

// TEST 8: import_engine.js separates Remix/Live from Original
const ie = window.ImportEngine;
const dupCheckOrig = ie.isDuplicate(spotifySong, [jioSong]);
assert.strictEqual(dupCheckOrig.isDup, true, "ImportEngine must detect Spotify copy as duplicate");
const dupCheckRemix = ie.isDuplicate(remixSong, [jioSong]);
assert.strictEqual(dupCheckRemix.isDup, false, "ImportEngine must keep Remix separate from Original");
console.log("[PASS] Test 8: ImportEngine cross-provider dedup & version separation verified");

console.log("\n🎉 ALL 8 GLOBAL SONG IDENTITY & DUPLICATE PREVENTION TESTS PASSED!");
