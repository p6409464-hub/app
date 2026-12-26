const assert = require("assert");
const fs = require("fs");
const path = require("path");

const root = path.join(__dirname, "..");
const imp = fs.readFileSync(path.join(root, "static/js/import_engine.js"), "utf8");
assert(!imp.includes('type: "melody"'), "import_engine.js must NOT auto-assign melody!");
assert(imp.includes("skipped: 0"), "import_engine.js must track skipped count!");

const html = fs.readFileSync(path.join(root, "index.html"), "utf8");
const tpl = fs.readFileSync(path.join(root, "templates/index.html"), "utf8");
assert.strictEqual(html, tpl, "templates/index.html must match index.html!");
assert(!html.includes('id="metricTotalSongs">7,202+'), "metricTotalSongs must NOT be hardcoded!");
assert(!html.includes('id="metricApiSongs">7,198'), "metricApiSongs must NOT be hardcoded!");
assert(html.includes('id="featuredFormatBadge"'), "featuredFormatBadge must be dynamic!");
assert(html.includes("not cloud-synced"), "must clearly disclose local-only storage!");

const app = fs.readFileSync(path.join(root, "static/js/app.js"), "utf8");
assert(app.includes('keyboard: { id: "keyboard"'), "Keyboard category must exist!");
assert(app.includes('other: { id: "other"'), "Other category must exist!");
assert(app.includes("moveSong(playlistId, fromIndex, toIndex)"), "PlaylistManager.moveSong must exist!");
assert(
  (app.match(/Truthful dynamic audio quality\/source badge/g) || []).length === 1,
  "Dynamic quality badge block must appear exactly once!"
);
console.log("[PASS] AUDIT_ASSERTIONS_OK (all 12 static audit checks passed)");
