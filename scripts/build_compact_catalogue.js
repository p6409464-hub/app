const fs = require("fs");
const path = require("path");
const zlib = require("zlib");

const root = path.join(__dirname, "..");
const srcPath = path.join(root, "static/js/songs_data.js");
const outPath = path.join(root, "static/js/songs_compact.json");
const bootPath = path.join(root, "static/js/songs_bootstrap.js");

const rawJs = fs.readFileSync(srcPath, "utf8");
const eqIdx = rawJs.indexOf("=");
let jsonPart = rawJs.slice(eqIdx + 1).trim();
if (jsonPart.endsWith(";")) jsonPart = jsonPart.slice(0, -1).trim();
const all = JSON.parse(jsonPart);

const langs = [];
const types = [];
const eras = [];
const intern = (arr, v) => {
  if (!v) return -1;
  const i = arr.indexOf(v);
  if (i >= 0) return i;
  arr.push(v);
  return arr.length - 1;
};

const rows = all.map((s) => {
  let flags = 0;
  if (s.download_authorized) flags |= 1;
  if (s.is_preview) flags |= 2;
  if (Array.isArray(s.sections) && s.sections.includes("trending")) flags |= 4;
  if (Array.isArray(s.sections) && s.sections.includes("recent")) flags |= 8;
  const cat = s.category && s.category !== `${s.language} Songs` ? s.category : "";
  return [
    s.id || "",
    s.title || "",
    s.artist || "",
    s.album || "",
    s.year || "",
    s.duration || 0,
    intern(langs, s.language || ""),
    intern(types, s.type || ""),
    intern(eras, s.era || ""),
    s.cover_url || "",
    s.audio_url || "",
    flags,
    s.source || "",
    cat
  ];
});

const payload = JSON.stringify({ v: 1, langs, types, eras, rows });
fs.writeFileSync(outPath, payload, "utf8");
const gz = zlib.gzipSync(Buffer.from(payload));

// Keep a tiny 24-song bootstrap (even faster initial paint — ~12KB!)
const boot = all.slice(0, 24).map((s) => {
  const { tags, download_note, license_type, official_listening_url, ...slim } = s;
  return slim;
});
const bootStr = `window.CATALOGUE_SONGS_BOOTSTRAP = ${JSON.stringify(boot)};\n`;
fs.writeFileSync(bootPath, bootStr, "utf8");

console.log(`tracks: ${rows.length}`);
console.log(`songs_compact.json RAW: ${(payload.length / 1024).toFixed(1)} KB | GZIP: ${(gz.length / 1024).toFixed(1)} KB`);
console.log(`songs_bootstrap.js RAW: ${(bootStr.length / 1024).toFixed(1)} KB (24 songs)`);
console.log(`Original songs_data.js RAW: ${(rawJs.length / 1024).toFixed(1)} KB`);
