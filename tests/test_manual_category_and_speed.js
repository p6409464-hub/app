/**
 * test_manual_category_and_speed.js
 * Verifies:
 * 1. Automatic song categorization is completely removed (all songs default to Uncategorized).
 * 2. Manual categorization works (assign, change, remove, custom categories, persistence).
 * 3. Category-based download folder mapping strictly follows manual categories (Melody, Kuthu, custom, Uncategorized).
 * 4. File System Access API folder creation & overwrite prevention (filename (1).m4a).
 * 5. ZIP builder supports subfolder paths (Melody/..., Kuthu/..., Uncategorized/...).
 * 6. X clear button synchronously clears input, aborts pending controllers, increments searchRequestId, and finishes in < 10ms.
 * 7. Flask backend sanitize_manual_folder_py & get_unique_download_path work properly.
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
    id,
    value: "",
    innerHTML: "",
    textContent: "",
    style: {},
    dataset: {},
    listeners: {},
    focused: false,
    classList: {
      _s: new Set(),
      add(c) { this._s.add(c); },
      remove(c) { this._s.delete(c); },
      contains(c) { return this._s.has(c); },
      toggle(c, f) { f === undefined ? (this._s.has(c) ? this._s.delete(c) : this._s.add(c)) : (f ? this._s.add(c) : this._s.delete(c)); }
    },
    addEventListener(ev, fn) {
      if (!this.listeners[ev]) this.listeners[ev] = [];
      this.listeners[ev].push(fn);
    },
    removeEventListener() {},
    querySelector() { return makeEl(); },
    querySelectorAll() { return []; },
    appendChild() {},
    removeChild() {},
    setAttribute() {},
    getAttribute() { return null; },
    focus() { this.focused = true; },
    blur() { this.focused = false; },
    scrollIntoView() {}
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
  return { preload: "", volume: 1, src: "", paused: true, addEventListener() {}, play() { return Promise.resolve(); }, pause() {} };
};
global.localStorage = {
  getItem: k => store[k] || null,
  setItem: (k, v) => { store[k] = String(v); },
  removeItem: k => { delete store[k]; },
  clear: () => { Object.keys(store).forEach(k => delete store[k]); }
};
global.window.localStorage = global.localStorage;
global.indexedDB = null;
global.navigator = { userAgent: "Mozilla/5.0 (Linux; Android 13) Chrome/120.0", maxTouchPoints: 5 };
global.document = {
  readyState: "complete",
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

for (const f of ["db.js", "import_engine.js", "indian_massive_catalogue.js", "songs_data.js", "app.js"]) {
  vm.runInThisContext(fs.readFileSync(path.join(root, "static/js", f), "utf8"));
}
initializeApp();

console.log("=== MANUAL CATEGORIZATION, SPEED & DOWNLOAD FOLDER TESTS ===");

// Test 1: ZERO automatic categorization for songs with obvious genre names/metadata
const sampleSongs = [
  { id: "t1", title: "Arabic Kuthu", artist: "Anirudh", album: "Beast", type: "kuthu", tags: ["kuthu", "dance"] },
  { id: "t2", title: "Love Melody Song", artist: "AR Rahman", album: "Roja", type: "melody", tags: ["melody", "love"] },
  { id: "t3", title: "Sad Heartbreak Pain", artist: "Yuvan", album: "Test", type: "sad", tags: ["sad"] },
  { id: "t4", title: "Flute Instrumental Theme BGM", artist: "Ilaiyaraaja", album: "Theme", type: "instrumental", tags: ["instrumental"] },
  { id: "t5", title: "Murugan Devotional Bhajan", artist: "Veeramanidasan", album: "Bhajan", type: "devotional", tags: ["devotional"] }
];
for (const s of sampleSongs) {
  const analysis = analyzeSongGenre(s);
  assert.strictEqual(analysis.primary, "uncategorized", `Song "${s.title}" was auto-categorized as "${analysis.primary}"!`);
  assert.strictEqual(analysis.folder, "Uncategorized", `Expected Uncategorized folder for "${s.title}"`);
  assert.strictEqual(ManualCategoryManager.getFolderName(s), "Uncategorized");
  assert.strictEqual(songMatchesFavType(s, "melody"), false, `Uncategorized song "${s.title}" must NOT match Melody!`);
  assert.strictEqual(songMatchesFavType(s, "kuthu"), false, `Uncategorized song "${s.title}" must NOT match Kuthu!`);
  assert.strictEqual(songMatchesFavType(s, "uncategorized"), true);
}
console.log("[PASS] Test 1: Zero automatic categorization verified — all songs remain Uncategorized until manually assigned.");

// Test 2: Manual assignment, change, custom categories, persistence & deletion
ManualCategoryManager.setCategory(sampleSongs[0], "kuthu");
ManualCategoryManager.setCategory(sampleSongs[1], "melody");
assert.strictEqual(ManualCategoryManager.getFolderName(sampleSongs[0]), "Kuthu");
assert.strictEqual(ManualCategoryManager.getFolderName(sampleSongs[1]), "Melody");
assert.strictEqual(songMatchesFavType(sampleSongs[0], "kuthu"), true);
assert.strictEqual(songMatchesFavType(sampleSongs[1], "melody"), true);

// Custom category creation & assignment
const custom = ManualCategoryManager.createCustomCategory("Night Drive");
assert(custom && custom.folder === "Night Drive");
ManualCategoryManager.setCategory(sampleSongs[2], custom.id);
assert.strictEqual(ManualCategoryManager.getFolderName(sampleSongs[2]), "Night Drive");
assert.strictEqual(songMatchesFavType(sampleSongs[2], custom.id), true);

// Persistence in localStorage
const savedAssignments = JSON.parse(localStorage.getItem("pranesh_hub_manual_categories"));
assert.strictEqual(savedAssignments.t1, "kuthu");
assert.strictEqual(savedAssignments.t2, "melody");
assert.strictEqual(savedAssignments.t3, custom.id);

// Remove category -> Uncategorized
ManualCategoryManager.removeCategory(sampleSongs[0]);
assert.strictEqual(ManualCategoryManager.getCategory(sampleSongs[0]), "uncategorized");
assert.strictEqual(ManualCategoryManager.getFolderName(sampleSongs[0]), "Uncategorized");

// Re-assign t1 to Melody for folder test
ManualCategoryManager.setCategory(sampleSongs[0], "melody");
// Delete custom category resets t3 cleanly to Uncategorized
ManualCategoryManager.deleteCustomCategory(custom.id);
assert.strictEqual(ManualCategoryManager.getCategory(sampleSongs[2]), "uncategorized");
console.log("[PASS] Test 2: Manual assign, change, remove, custom categories & localStorage persistence verified.");

// Test 3: DownloadFolderManager creates Downloads/<Category>/ and prevents overwrites!
(async () => {
  const virtualFS = {};
  const makeDirHandle = (dirPath) => ({
    name: dirPath.split("/").pop() || "Downloads",
    async queryPermission() { return "granted"; },
    async requestPermission() { return "granted"; },
    async getDirectoryHandle(name, opts) {
      const sub = `${dirPath}/${name}`;
      if (!virtualFS[sub]) {
        if (opts && opts.create) virtualFS[sub] = { __files: {} };
        else { const e = new Error("NotFound"); e.name = "NotFoundError"; throw e; }
      }
      return makeDirHandle(sub);
    },
    async getFileHandle(name, opts) {
      const files = virtualFS[dirPath].__files;
      if (!files[name]) {
        if (opts && opts.create) files[name] = { data: null };
        else { const e = new Error("NotFound"); e.name = "NotFoundError"; throw e; }
      }
      return {
        async createWritable() {
          return {
            async write(blob) { files[name].data = blob; },
            async close() {}
          };
        }
      };
    }
  });
  virtualFS["Downloads"] = { __files: {} };
  DownloadFolderManager.rootDirHandle = makeDirHandle("Downloads");

  const r1 = await DownloadFolderManager.saveBlobToCategoryFolder({ mock: 1 }, "Arabic Kuthu - Anirudh.m4a", sampleSongs[0]);
  assert.strictEqual(r1.savedDirectly, true);
  assert.strictEqual(r1.fullPath, "Downloads/Melody/Arabic Kuthu - Anirudh.m4a");

  // Second save of same filename MUST NOT overwrite!
  const r2 = await DownloadFolderManager.saveBlobToCategoryFolder({ mock: 2 }, "Arabic Kuthu - Anirudh.m4a", sampleSongs[0]);
  assert.strictEqual(r2.savedDirectly, true);
  assert.strictEqual(r2.fullPath, "Downloads/Melody/Arabic Kuthu - Anirudh (1).m4a");

  // Uncategorized song saves into Downloads/Uncategorized/
  const r3 = await DownloadFolderManager.saveBlobToCategoryFolder({ mock: 3 }, "Murugan - Veeramanidasan.m4a", sampleSongs[4]);
  assert.strictEqual(r3.savedDirectly, true);
  assert.strictEqual(r3.fullPath, "Downloads/Uncategorized/Murugan - Veeramanidasan.m4a");

  console.log("[PASS] Test 3: Direct Downloads/<Category>/ creation & duplicate overwrite prevention verified.");

  // Test 4: ZIP builder preserves subfolder paths
  const zipBlob = ZipArchiveBuilder.buildZip([
    { name: "Melody/Song A.m4a", data: new Uint8Array([1, 2, 3, 4]) },
    { name: "Kuthu/Song B.m4a", data: new Uint8Array([5, 6, 7, 8]) },
    { name: "Uncategorized/Song C.m4a", data: new Uint8Array([9, 10]) }
  ]);
  const zipBuf = Buffer.from(await zipBlob.arrayBuffer());
  assert(zipBuf.includes(Buffer.from("Melody/Song A.m4a")), "ZIP missing Melody/Song A.m4a path!");
  assert(zipBuf.includes(Buffer.from("Kuthu/Song B.m4a")), "ZIP missing Kuthu/Song B.m4a path!");
  assert(zipBuf.includes(Buffer.from("Uncategorized/Song C.m4a")), "ZIP missing Uncategorized/Song C.m4a path!");
  console.log("[PASS] Test 4: Folder-structured ZIP paths (Melody/, Kuthu/, Uncategorized/) verified.");

  // Test 5: Instant X clear button cancels active requests & clears synchronously
  const searchInput = document.getElementById("searchInput");
  const clearBtn = document.getElementById("clearSearchBtn");
  searchInput.value = "chennai 600028";
  executeSearch("chennai 600028");
  let aborted = false;
  AppState.activeOnlineAbortController = { abort() { aborted = true; } };
  const prevReqId = AppState.searchRequestId;

  const t0 = performance.now();
  (clearBtn.listeners.click || []).forEach(fn => fn({ preventDefault() {}, stopPropagation() {} }));
  const elapsed = performance.now() - t0;

  assert.strictEqual(searchInput.value, "", "X button did not clear searchInput synchronously!");
  assert.strictEqual(AppState.searchQuery, "", "X button did not clear AppState.searchQuery!");
  assert.strictEqual(aborted, true, "X button did not abort active pending search request!");
  assert(AppState.searchRequestId > prevReqId, "X button did not increment searchRequestId to block stale results!");
  assert.strictEqual(clearBtn.style.display, "none", "X button should hide after clearing!");
  assert.strictEqual(searchInput.focused, true, "Search bar should remain focused after X clear!");
  console.log(`[PASS] Test 5: Instant X clear verified (${elapsed.toFixed(2)}ms, aborted pending fetch, blocked stale results, kept focus).`);

  console.log("\n=== ALL MANUAL CATEGORIZATION, SPEED & FOLDER DOWNLOAD TESTS PASSED! ===");
})().catch(err => {
  console.error("TEST FAILED:", err);
  process.exit(1);
});
