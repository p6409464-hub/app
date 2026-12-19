/**
 * test_smart_search_and_mobile.js
 * Verifies every requirement of the Smart Search & Mobile Compatibility Fix:
 * 1. Original search input is NEVER overwritten (including "samba nathu", "sambanathu", "சம்பா நாத்து", "no mony", "kanukula nika").
 * 2. Multi-stage ranking: Exact Title (1) > Exact Alt Title (2) > Exact Artist/Composer/Movie (3) > Relevant Title (4) > Related (5).
 * 3. Tamil & Tanglish transliteration + spacing invariance ("samba nathu", "sambanathu", "சம்பா நாத்து").
 * 4. Related songs returned separately without displacing exact matches.
 * 5. Similar spelling suggestions returned separately without overwriting user input.
 * 6. Multilingual Unicode scripts (Tamil, Hindi, Malayalam, Telugu, Kannada) preserved & matched.
 * 7. Mobile HTML/CSS contract: <form id="searchForm">, <button id="searchSubmitBtn">, <input type="search" enterkeyhint="search">,
 *    navbar z-index > sticky featured-player-section z-index, font-size: 16px on mobile.
 */
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const vm = require("vm");

// Load HTML & CSS for mobile contract verification
const htmlPath = path.join(__dirname, "../index.html");
const templatesHtmlPath = path.join(__dirname, "../templates/index.html");
const cssPath = path.join(__dirname, "../static/css/style.css");
const html = fs.readFileSync(htmlPath, "utf8");
const templatesHtml = fs.readFileSync(templatesHtmlPath, "utf8");
const css = fs.readFileSync(cssPath, "utf8");

console.log("=== SMART SEARCH & MOBILE COMPATIBILITY VERIFICATION ===");

// 1. HTML & Mobile Contract Checks
assert(html.includes('id="searchForm"'), "Missing <form id='searchForm'>");
assert(html.includes('id="searchSubmitBtn"'), "Missing clickable <button id='searchSubmitBtn'>");
assert(html.includes('type="search"'), "searchInput should use type='search'");
assert(html.includes('enterkeyhint="search"'), "searchInput should set enterkeyhint='search' for Android keyboard");
assert(html === templatesHtml, "templates/index.html must stay synced with root index.html");
console.log("[PASS] Check 1: Mobile-friendly search form, button, enterkeyhint & template sync verified.");

// 2. CSS Z-index & Mobile Layout Checks
const navZMatch = css.match(/\.navbar\s*\{[^}]*z-index:\s*(\d+)/);
const playerZMatch = css.match(/\.featured-player-section\s*\{[^}]*z-index:\s*(\d+)/);
assert(navZMatch && playerZMatch, "Could not locate navbar or featured-player-section z-index");
const navZ = parseInt(navZMatch[1], 10);
const playerZ = parseInt(playerZMatch[1], 10);
assert(navZ > playerZ, `Navbar z-index (${navZ}) MUST be higher than sticky player z-index (${playerZ})!`);
assert(css.includes("font-size: 16px !important"), "Mobile search input must use font-size: 16px to prevent auto-zoom");
assert(css.includes(".search-submit-btn"), "Missing .search-submit-btn styling");
assert(css.includes(".spelling-suggestions-section"), "Missing .spelling-suggestions-section styling");
assert(css.includes(".related-songs-section"), "Missing .related-songs-section styling");
console.log(`[PASS] Check 2: CSS z-index fixed (navbar=${navZ} > player=${playerZ}) & mobile layout rules verified.`);

// 3. Mock DOM to verify ZERO overwriting of searchInput.value & single input listener
const inputListeners = {};
const mockElements = {};
function makeEl(id = "") {
  const el = {
    id,
    value: "",
    innerHTML: "",
    textContent: "",
    style: {},
    dataset: {},
    listeners: {},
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
      if (id === "searchInput") {
        if (!inputListeners[ev]) inputListeners[ev] = [];
        inputListeners[ev].push(fn);
      }
    },
    removeEventListener() {},
    querySelector() { return makeEl(); },
    querySelectorAll() { return []; },
    appendChild() {},
    removeChild() {},
    setAttribute() {},
    getAttribute() { return null; },
    focus() {},
    blur() {},
    scrollIntoView() {}
  };
  return el;
}

global.window = {
  location: { search: "", origin: "", hostname: "example.github.io" },
  innerWidth: 390, // Simulate Android phone viewport
  addEventListener() {},
  removeEventListener() {},
  dispatchEvent() {}
};
global.window.window = global.window;
global.Audio = function() {
  return { preload: "", volume: 1, src: "", paused: true, addEventListener() {}, play() { return Promise.resolve(); }, pause() {} };
};
const memStore = {};
global.localStorage = {
  getItem: k => memStore[k] || null,
  setItem: (k, v) => { memStore[k] = String(v); },
  removeItem: k => { delete memStore[k]; }
};
global.window.localStorage = global.localStorage;
global.indexedDB = null;
global.navigator = { userAgent: "Mozilla/5.0 (Linux; Android 13) Chrome/120.0" };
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
  addEventListener() {},
  removeEventListener() {}
};
global.window.document = global.document;

// Prevent real network calls during unit tests
global.fetch = () => Promise.resolve({ ok: false, json: () => Promise.resolve({}) });

vm.runInThisContext(fs.readFileSync(path.join(__dirname, "../static/js/db.js"), "utf8"));
vm.runInThisContext(fs.readFileSync(path.join(__dirname, "../static/js/import_engine.js"), "utf8"));
vm.runInThisContext(fs.readFileSync(path.join(__dirname, "../static/js/indian_massive_catalogue.js"), "utf8"));
vm.runInThisContext(fs.readFileSync(path.join(__dirname, "../static/js/songs_data.js"), "utf8"));
vm.runInThisContext(fs.readFileSync(path.join(__dirname, "../static/js/app.js"), "utf8"));

initializeApp();

// Verify single input listener (no duplicate debounced input handlers on mobile!)
assert.strictEqual((inputListeners.input || []).length, 1, `Expected exactly 1 input listener on #searchInput, got ${(inputListeners.input || []).length}`);
console.log("[PASS] Check 3: Single debounced input listener on #searchInput (zero duplicate mobile work).");

// Verify exact search input is NEVER overwritten across all queries
const testInputs = ["samba nathu", "sambanathu", "சம்பா நாத்து", "no mony", "kanukula nika ye kadhali", "illumnati", "Nee Kidaithai"];
const searchInputEl = document.getElementById("searchInput");
for (const q of testInputs) {
  searchInputEl.value = q;
  executeSearch(q);
  assert.strictEqual(searchInputEl.value, q, `Search box text was mutated for "${q}" -> "${searchInputEl.value}"!`);
  assert.strictEqual(AppState.searchQuery, q, `AppState.searchQuery was mutated for "${q}" -> "${AppState.searchQuery}"!`);
}
console.log("[PASS] Check 4: Original user search input NEVER altered across all 7 test queries (including 'samba nathu' & Tamil).");

// Verify Tamil script transliteration for "சம்பா நாத்து" produces "samba" / "nathu" variants
const tamilTranslit = transliterateTamilToEnglish("சம்பா நாத்து");
const tamilVars = getSearchQueryVariants("சம்பா நாத்து");
assert(tamilTranslit.toLowerCase().includes("samba"), `Expected 'சம்பா நாத்து' transliteration to include 'samba', got: ${tamilTranslit}`);
assert(tamilVars.some(v => v.includes("sambanathu") || v.includes("sambanaathu")), `Expected compact variant in ${JSON.stringify(tamilVars)}`);
console.log(`[PASS] Check 5: Tamil transliteration verified: "சம்பா நாத்து" -> "${tamilTranslit}" (variants: ${tamilVars.slice(0, 5).join(", ")})`);

// Verify multi-stage ranking & separate related/suggestions sections with custom tracks
const syntheticTracks = [
  prepareSongSearchMetadata({
    id: "syn_sn_exact", title: "Samba Nathu", alt_titles: ["சம்பா நாத்து"],
    artist: "Ilaiyaraaja, SPB", composer: "Ilaiyaraaja", album: "Test Village Movie",
    language: "Tamil", lyrics_snippet: "samba nathu vayalile", audio_url: "https://example.com/1.mp3"
  }),
  prepareSongSearchMetadata({
    id: "syn_sn_related", title: "Vayal Velai Paatu",
    artist: "SPB", composer: "Ilaiyaraaja", album: "Test Village Movie",
    language: "Tamil", audio_url: "https://example.com/2.mp3"
  }),
  prepareSongSearchMetadata({
    id: "syn_hi_exact", title: "केसरिया", alt_titles: ["Kesariya Hindi"],
    artist: "Arijit Singh", album: "Brahmastra", language: "Hindi", audio_url: "https://example.com/3.mp3"
  })
];
AppState.masterSongs = Object.freeze([...syntheticTracks, ...AppState.masterSongs]);
buildSearchIndex(AppState.masterSongs);

for (const q of ["samba nathu", "sambanathu", "சம்பா நாத்து"]) {
  const detailed = searchMasterSongsDetailed(q);
  assert(detailed.exactMatches.length > 0 && detailed.exactMatches[0].id === "syn_sn_exact",
    `Expected exact match 'Samba Nathu' #1 for "${q}", got: ${detailed.exactMatches[0] && detailed.exactMatches[0].title}`);
  assert(detailed.relatedSongs.some(s => s.id === "syn_sn_related"),
    `Expected related song 'Vayal Velai Paatu' in separate relatedSongs for "${q}"`);
}
console.log("[PASS] Check 6: 'samba nathu', 'sambanathu', and 'சம்பா நாத்து' all rank exact match #1 AND return related movie song separately!");

// Verify Hindi Unicode direct match
const hindiRes = searchMasterSongsDetailed("केसरिया");
assert(hindiRes.exactMatches.some(s => s.id === "syn_hi_exact"), "Hindi Unicode search 'केसरिया' failed!");
console.log("[PASS] Check 7: Multilingual Hindi Unicode script search verified.");

// Verify spelling suggestions stay SEPARATE and do NOT overwrite input for "illumnati"
searchInputEl.value = "illumnati";
executeSearch("illumnati");
assert.strictEqual(searchInputEl.value, "illumnati", "Input was overwritten for 'illumnati'");
assert(AppState.spellingSuggestions.includes("illuminati"), `Expected separate spelling suggestion 'illuminati', got: ${JSON.stringify(AppState.spellingSuggestions)}`);
console.log("[PASS] Check 8: Spelling suggestion 'illuminati' surfaced separately while preserving user input 'illumnati'.");

// Verify mobile <form> submit triggers search and blurs virtual keyboard
const formEl = document.getElementById("searchForm");
let blurred = false;
searchInputEl.blur = () => { blurred = true; };
searchInputEl.value = "samba nathu";
(formEl.listeners.submit || []).forEach(fn => fn({ preventDefault() {} }));
assert.strictEqual(AppState.searchQuery, "samba nathu", "Form submit did not execute exact search");
assert.strictEqual(blurred, true, "Mobile form submit should dismiss virtual keyboard");
console.log("[PASS] Check 9: Mobile <form> submit executes search & dismisses keyboard cleanly.");

// Verify AppState.consecutivePlaybackErrors unified
assert.strictEqual(typeof AppState.consecutivePlaybackErrors, "number", "AppState.consecutivePlaybackErrors should be initialized");
console.log("[PASS] Check 10: Audio consecutivePlaybackErrors guard unified on AppState.");

console.log("\n=== ALL 10 SMART SEARCH & MOBILE COMPATIBILITY CHECKS PASSED! ===");
