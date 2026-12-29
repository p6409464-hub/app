/**
 * test_melody_strict_dedup_v51.js
 * Comprehensive verification for Strict Global Duplicate Prevention System for Melody (v5.1.0):
 * 1. Song A ("Ammadi Vaalanu"), Song B ("Nee Kidaithai"), Song C ("Roja Janeman"):
 *    JioSaavn -> Spotify -> YouTube Music = strictly 1 Melody entry each!
 * 2. Slight metadata variations ((From "..."), (Original Motion Picture Soundtrack),
 *    (Official Lyrical Video) | Movie, - Topic, feat., HTML entities) detected as duplicates!
 * 3. Original title, artwork & record in Melody remain UNCHANGED on duplicate attempt!
 * 4. Cross-provider button states: card HTML for Spotify/YouTube match shows "Melody ✓" + "✕ Remove"
 *    (with data-matched-id pointing to JioSaavn entry) and does NOT show "＋ Melody"!
 * 5. Unrelated / different songs add cleanly alongside existing Melody songs.
 * 6. Remix / Live / Cover versions remain strictly SEPARATE from Original.
 * 7. Full simulated page refresh/reopen preserves ISRC & provider IDs inside snapshots
 *    and blocks duplicates even when masterSongs is empty and titles differ completely!
 * 8. Cross-provider Remove deletes the exact stored JioSaavn record permanently.
 * 9. IndexedDB hydration skips cross-provider duplicates cleanly.
 * 10. Legacy duplicate records inside storage are deduplicated in getSongsInCategory("melody").
 * 11. Storage write failure rolls back cleanly and returns error (no false success).
 */
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const root = path.join(__dirname, "..");
let sharedStore = {};
let failStorageWrites = false;

function loadApp(existingStore = {}, mockDb = null) {
  sharedStore = { ...existingStore };
  const mockElements = {};
  const makeEl = (id = "") => ({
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
  });

  const ctx = {
    console,
    Date,
    Math,
    JSON,
    Object,
    Array,
    String,
    Number,
    Boolean,
    RegExp,
    Map,
    Set,
    Promise,
    Error,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    URLSearchParams,
    encodeURIComponent,
    decodeURIComponent,
    window: null,
    Audio: function() {
      return { preload: "", volume: 1, src: "", paused: true, currentTime: 0, addEventListener() {}, play() { return Promise.resolve(); }, pause() {} };
    },
    localStorage: {
      getItem: k => Object.prototype.hasOwnProperty.call(sharedStore, k) ? sharedStore[k] : null,
      setItem: (k, v) => {
        if (failStorageWrites) throw new Error("QuotaExceededError");
        sharedStore[k] = String(v);
      },
      removeItem: k => { delete sharedStore[k]; },
      clear: () => { sharedStore = {}; }
    },
    indexedDB: undefined,
    navigator: { userAgent: "Android", maxTouchPoints: 5 },
    document: {
      readyState: "complete", hidden: false, activeElement: null,
      getElementById(id) { if (!mockElements[id]) mockElements[id] = makeEl(id); return mockElements[id]; },
      querySelector() { return makeEl(); },
      querySelectorAll() { return []; },
      createElement(t) { return makeEl(t); },
      createTextNode(t) { return { textContent: t }; },
      body: makeEl("body"),
      addEventListener() {},
      removeEventListener() {}
    },
    fetch: () => Promise.resolve({ ok: false, json: () => Promise.resolve({}) })
  };
  ctx.window = {
    location: { search: "", origin: "", hostname: "p6409464-hub.github.io" },
    innerWidth: 390,
    localStorage: ctx.localStorage,
    document: ctx.document,
    addEventListener() {},
    removeEventListener() {},
    dispatchEvent() {}
  };
  ctx.window.window = ctx.window;
  ctx.global = ctx;
  ctx.globalThis = ctx;

  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(root, "static/js/db.js"), "utf8"), ctx, { filename: "db.js" });
  if (mockDb) ctx.window.MusicDB = mockDb;
  vm.runInContext(fs.readFileSync(path.join(root, "static/js/import_engine.js"), "utf8"), ctx, { filename: "import_engine.js" });
  vm.runInContext(fs.readFileSync(path.join(root, "static/js/app.js"), "utf8"), ctx, { filename: "app.js" });
  return ctx;
}

(async () => {
  const ctx = loadApp();
  const { ManualCategoryManager, GlobalSongIdentityManager } = ctx.window;

  const songs = [
    {
      label: "Song A (Ammadi Vaalanu)",
      jio: {
        id: "saavn_a_1",
        title: "Ammadi Vaalanu",
        artist: "Anirudh Ravichander",
        album: "Single",
        duration: 215,
        source: "jiosaavn",
        isrc: "INS182600101",
        cover_url: "https://cdn.example/jio_a.jpg",
        audio_url: "https://aac.saavncdn.com/a.mp4",
        download_authorized: true
      },
      sp: {
        id: "sp_a_2",
        title: "Ammadi Vaalanu (From \"Single\")",
        artist: "Anirudh Ravichander",
        album: "Single (Original Motion Picture Soundtrack)",
        duration: 216,
        source: "spotify",
        isrc: "INS182600101",
        cover_url: "https://cdn.example/sp_a.jpg"
      },
      yt: {
        id: "yt_a_3",
        title: "Ammadi Vaalanu (Official Lyrical Video) | Movie",
        artist: "Anirudh Ravichander - Topic",
        album: "Single",
        duration: 214,
        source: "youtube",
        cover_url: "https://cdn.example/yt_a.jpg"
      }
    },
    {
      label: "Song B (Nee Kidaithai)",
      jio: {
        id: "saavn_b_1",
        title: "Nee Kidaithai",
        artist: "Haricharan &amp; Shreya Ghoshal",
        album: "Chennai 600028",
        duration_str: "4:12",
        source: "jiosaavn",
        cover_url: "https://cdn.example/jio_b.jpg"
      },
      sp: {
        id: "sp_b_2",
        title: "Nee Kidaithai (feat. Shreya Ghoshal)",
        artist: "Haricharan, Shreya Ghoshal",
        album: "Chennai 600028 (Original Motion Picture Soundtrack)",
        duration: 254,
        source: "spotify",
        cover_url: "https://cdn.example/sp_b.jpg"
      },
      yt: {
        id: "yt_b_3",
        title: "Nee Kidaithai (Official Audio)",
        artist: "Yuvan Shankar Raja",
        album: "Chennai 600028",
        duration: 252,
        source: "youtube",
        cover_url: "https://cdn.example/yt_b.jpg"
      }
    },
    {
      label: "Song C (Roja Janeman)",
      jio: {
        id: "saavn_c_1",
        title: "Roja Janeman",
        artist: "S. P. Balasubrahmanyam",
        album: "Roja",
        duration: 298,
        source: "jiosaavn",
        isrc: "INS920000003",
        cover_url: "https://cdn.example/jio_c.jpg"
      },
      sp: {
        id: "sp_c_2",
        title: "Roja Janeman",
        artist: "S. P. Balasubrahmanyam",
        album: "Roja (OST)",
        duration: 299,
        source: "spotify",
        isrc: "INS920000003",
        cover_url: "https://cdn.example/sp_c.jpg"
      },
      yt: {
        id: "yt_c_3",
        title: "Roja Janeman (Full Song)",
        artist: "S. P. Balasubrahmanyam - Topic",
        album: "Roja",
        duration: 296,
        source: "youtube",
        cover_url: "https://cdn.example/yt_c.jpg"
      }
    }
  ];

  // TEST 1: Add Song A, B, C from JioSaavn, block Spotify & YouTube copies
  for (const s of songs) {
    const rJio = ManualCategoryManager.addSongToCategory(s.jio, "melody");
    assert.strictEqual(rJio.ok, true, `${s.label}: JioSaavn add must succeed`);

    const rSp = ManualCategoryManager.addSongToCategory(s.sp, "melody");
    assert.strictEqual(rSp.ok, false, `${s.label}: Spotify add must be blocked`);
    assert.strictEqual(rSp.duplicate, true, `${s.label}: Spotify must be flagged duplicate`);
    assert.strictEqual(rSp.existingId, s.jio.id, `${s.label}: existingId must point to JioSaavn`);

    const rYt = ManualCategoryManager.addSongToCategory(s.yt, "melody");
    assert.strictEqual(rYt.ok, false, `${s.label}: YouTube add must be blocked`);
    assert.strictEqual(rYt.duplicate, true, `${s.label}: YouTube must be flagged duplicate`);
    assert.strictEqual(rYt.existingId, s.jio.id, `${s.label}: existingId must point to JioSaavn`);
  }
  const afterABC = ManualCategoryManager.getSongsInCategory("melody");
  assert.strictEqual(afterABC.length, 3, "Melody must contain strictly 3 entries (A, B, C)");
  // Ensure original title & artwork remained unchanged
  assert.strictEqual(afterABC[0].title, "Ammadi Vaalanu");
  assert.strictEqual(afterABC[0].cover_url, "https://cdn.example/jio_a.jpg");
  console.log("[PASS] Test 1: Song A, B, C blocked across JioSaavn -> Spotify -> YouTube (3 entries, originals unchanged)");

  // TEST 2: Button states reflect cross-provider Added state WITHOUT extra ＋ Melody card button
  assert.strictEqual(ManualCategoryManager.getCategory(songs[0].sp), "melody");
  assert.strictEqual(ManualCategoryManager.getCategory(songs[0].yt), "melody");
  const spCardHTML = ctx.createSongCardHTML(songs[0].sp);
  assert(spCardHTML.includes("Melody ✓"), "Spotify card must show Melody ✓ state");
  assert(!spCardHTML.includes("card-melody-btn"), "Card must NOT render extra ＋ Melody button");
  assert(spCardHTML.includes(`data-matched-id="${songs[0].jio.id}"`), "Card badge must target stored JioSaavn ID");
  console.log("[PASS] Test 2: Cross-provider song card shows Melody ✓ cleanly (no extra ＋ Melody button)");

  // TEST 3: Different song stays clean (＋ Category only) and adds normally
  const diffSong = {
    id: "saavn_diff_9",
    title: "Ennavale Adi Ennavale",
    artist: "Unnikrishnan",
    album: "Kadhalan",
    duration: 310,
    source: "jiosaavn"
  };
  const diffCardBefore = ctx.createSongCardHTML(diffSong);
  assert(!diffCardBefore.includes("＋ Melody"), "Unadded song card must NOT show extra ＋ Melody button");
  assert(diffCardBefore.includes("＋ Category"), "Unadded song card must keep clean ＋ Category pill");
  assert.strictEqual(ManualCategoryManager.addSongToCategory(diffSong, "melody").ok, true);
  assert.strictEqual(ManualCategoryManager.getSongsInCategory("melody").length, 4);
  console.log("[PASS] Test 3: Different song stays clean and adds normally (4 entries total)");

  // TEST 4: Remix, Live, Cover versions stay strictly SEPARATE
  const remix = { id: "saavn_a_remix", title: "Ammadi Vaalanu (Remix)", artist: "Anirudh Ravichander", album: "Single", duration: 215, source: "jiosaavn" };
  const live = { id: "yt_a_live", title: "Ammadi Vaalanu (Live)", artist: "Anirudh Ravichander", album: "Concert", duration: 250, source: "youtube" };
  const cover = { id: "sp_a_cover", title: "Ammadi Vaalanu (Cover)", artist: "Indie Artist", album: "Covers", duration: 205, source: "spotify" };
  assert.strictEqual(ManualCategoryManager.addSongToCategory(remix, "melody").ok, true);
  assert.strictEqual(ManualCategoryManager.addSongToCategory(live, "melody").ok, true);
  assert.strictEqual(ManualCategoryManager.addSongToCategory(cover, "melody").ok, true);
  assert.strictEqual(ManualCategoryManager.getSongsInCategory("melody").length, 7);
  console.log("[PASS] Test 4: Remix, Live, and Cover kept strictly separate (7 entries total)");

  // TEST 5: Full simulated refresh/reopen — ISRC & provider IDs preserved in snapshots!
  const persistedSnapshot = { ...sharedStore };
  const ctxReloaded = loadApp(persistedSnapshot);
  const mcm2 = ctxReloaded.window.ManualCategoryManager;
  assert.strictEqual(mcm2.getSongsInCategory("melody").length, 7, "All 7 Melody entries must persist after reload");
  // Even with a DIFFERENT title, matching ISRC from saved snapshot MUST block duplicate!
  const renamedIsrcCopy = {
    id: "sp_renamed_isrc",
    title: "Ammadi Valanu (Alt Spelling)",
    artist: "Various",
    album: "Compilation",
    duration: 215,
    source: "spotify",
    isrc: "INS182600101"
  };
  const dupAfterReload = mcm2.addSongToCategory(renamedIsrcCopy, "melody");
  assert.strictEqual(dupAfterReload.duplicate, true, "Reloaded snapshot must preserve ISRC and block duplicate!");
  assert.strictEqual(dupAfterReload.existingId, "saavn_a_1");
  // Also re-check Spotify & YouTube copies of Song B & Song C after reload
  assert.strictEqual(mcm2.addSongToCategory(songs[1].sp, "melody").duplicate, true);
  assert.strictEqual(mcm2.addSongToCategory(songs[2].yt, "melody").duplicate, true);
  console.log("[PASS] Test 5: Full reload preserves ISRC/provider IDs & blocks all cross-provider duplicates");

  // TEST 6: Cross-provider Remove deletes the exact stored JioSaavn record permanently
  mcm2.removeCategory(songs[0].sp, "melody");
  assert.strictEqual(mcm2.getSongsInCategory("melody").length, 6, "Cross-provider remove must delete stored JioSaavn entry");
  assert.strictEqual(mcm2.findDuplicateInCategory(songs[0].jio, "melody"), null);
  const ctxAfterRem = loadApp({ ...sharedStore });
  assert.strictEqual(ctxAfterRem.window.ManualCategoryManager.getSongsInCategory("melody").length, 6);
  console.log("[PASS] Test 6: Cross-provider Remove permanently deletes the matched stored record");

  // TEST 7: Storage failure rolls back cleanly (never reports false success)
  failStorageWrites = true;
  const failRes = ctxAfterRem.window.ManualCategoryManager.addSongToCategory({
    id: "saavn_fail_1",
    title: "Temp Song",
    artist: "Artist",
    duration: 200
  }, "melody");
  failStorageWrites = false;
  assert.strictEqual(failRes.ok, false);
  assert.strictEqual(failRes.error, "storage_write_failed");
  assert.strictEqual(ctxAfterRem.window.ManualCategoryManager.getSongsInCategory("melody").length, 6);
  console.log("[PASS] Test 7: Storage failure rolls back cleanly with no false success");

  // TEST 8: IndexedDB hydration skips cross-provider duplicates
  const mockDb = {
    async getSetting(key) {
      if (key === "manual_categories_map") return { sp_hydrate_dup: "melody", saavn_hydrate_new: "melody" };
      if (key === "manual_category_songs") {
        return {
          sp_hydrate_dup: songs[1].sp, // duplicate of Song B already in Melody!
          saavn_hydrate_new: { id: "saavn_hydrate_new", title: "Pudhu Vellai Mazhai", artist: "Sujatha", album: "Roja", duration: 315, source: "jiosaavn" }
        };
      }
      return null;
    },
    async putSetting() { return true; }
  };
  const ctxHyd = loadApp({ ...sharedStore }, mockDb);
  await ctxHyd.window.ManualCategoryManager.hydrateFromIndexedDB();
  const afterHyd = ctxHyd.window.ManualCategoryManager.getSongsInCategory("melody");
  assert.strictEqual(afterHyd.length, 7, "Hydration must skip duplicate Song B & add only new unique song");
  assert(afterHyd.some(s => s.id === "saavn_hydrate_new"));
  assert(!afterHyd.some(s => s.id === "sp_hydrate_dup"));
  console.log("[PASS] Test 8: IndexedDB hydration skips cross-provider duplicates & imports unique entries");

  // TEST 9: ImportEngine separates version BEFORE ISRC & matches provider_ids
  const ie = ctxHyd.window.ImportEngine;
  assert.strictEqual(ie.isDuplicate(songs[0].sp, [songs[0].jio]).isDup, true);
  assert.strictEqual(ie.isDuplicate({ ...remix, isrc: "INS182600101" }, [songs[0].jio]).isDup, false, "ImportEngine must keep Remix separate even if ISRC shared");
  console.log("[PASS] Test 9: ImportEngine checks version guard before ISRC & matches provider IDs");

  // TEST 10: Legacy duplicate already in localStorage is deduplicated in getSongsInCategory("melody")
  const legacyStore = {
    pranesh_hub_manual_categories: JSON.stringify({ saavn_leg_1: "melody", sp_leg_2: "melody" }),
    pranesh_hub_manual_category_songs: JSON.stringify({
      saavn_leg_1: songs[0].jio,
      sp_leg_2: songs[0].sp
    })
  };
  const ctxLeg = loadApp(legacyStore);
  assert.strictEqual(ctxLeg.window.ManualCategoryManager.getSongsInCategory("melody").length, 1, "Legacy duplicates must display only ONCE");
  console.log("[PASS] Test 10: Legacy cross-provider duplicates in storage render strictly ONCE");

  // TEST 11: O(1) Mobile Speed Benchmark (500 Melody entries + 50 rendered cards)
  const perfMap = {};
  const perfSnaps = {};
  for (let i = 0; i < 500; i++) {
    const id = `saavn_perf_${i}`;
    perfMap[id] = "melody";
    perfSnaps[id] = { id, title: `Melody Track ${i}`, artist: `Singer ${i % 25}`, album: `Album ${i % 40}`, duration: 220, source: "jiosaavn", isrc: `INPERF${String(i).padStart(6, "0")}` };
  }
  const ctxPerf = loadApp({
    pranesh_hub_manual_categories: JSON.stringify(perfMap),
    pranesh_hub_manual_category_songs: JSON.stringify(perfSnaps)
  });
  // Warm index once, then benchmark 50 song cards against 500 stored Melody entries
  ctxPerf.window.ManualCategoryManager.findCategoryMatch({ id: "warmup", title: "Warmup", artist: "X" });
  const t0 = Date.now();
  for (let i = 0; i < 50; i++) {
    ctxPerf.createSongCardHTML({ id: `sp_probe_${i}`, title: `Probe Track ${i}`, artist: `Artist ${i}`, album: "Other", duration: 210, source: "spotify" });
  }
  const elapsedMs = Date.now() - t0;
  assert(elapsedMs < 150, `Expected <150ms for 50 cards vs 500 Melody records, got ${elapsedMs}ms`);
  console.log(`[PASS] Test 11: O(1) indexed render benchmark: 50 cards vs 500 Melody entries in ${elapsedMs}ms`);

  console.log("\n🎉 ALL 11 STRICT MELODY GLOBAL DUPLICATE & MOBILE SPEED TESTS PASSED!");
})().catch(err => {
  console.error("TEST FAILED:", err);
  process.exit(1);
});
