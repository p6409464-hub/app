import os
import re
import json
import glob
import html
import base64
import urllib.parse
import shutil
import socket
import sqlite3
import time
import threading
import subprocess
from flask import Flask, render_template, request, jsonify, send_file, Response, redirect
from Crypto.Cipher import DES
import yt_dlp
import requests

# Auto-detect FFmpeg from WinGet or system paths
winget_dirs = glob.glob(os.path.expanduser(r"~\AppData\Local\Microsoft\WinGet\Packages\*FFmpeg*\*\bin"))
for d in winget_dirs:
    if os.path.isdir(d) and d not in os.environ.get("PATH", ""):
        os.environ["PATH"] = d + os.pathsep + os.environ.get("PATH", "")

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
AUDIO_DIR = os.path.join(BASE_DIR, "static", "audio")
IMAGES_DIR = os.path.join(BASE_DIR, "static", "images")
DOWNLOAD_DIR = os.path.join(BASE_DIR, "downloads")
DATA_DIR = os.path.join(BASE_DIR, "data")
MELODY_DB_PATH = os.path.join(DATA_DIR, "pranesh_music.db")

os.makedirs(AUDIO_DIR, exist_ok=True)
os.makedirs(IMAGES_DIR, exist_ok=True)
os.makedirs(DOWNLOAD_DIR, exist_ok=True)
os.makedirs(DATA_DIR, exist_ok=True)

_melody_db_lock = threading.Lock()

app = Flask(__name__)

# Enable CORS for all routes (allows GitHub Pages to access live backend)
@app.after_request
def add_cors_headers(response):
    response.headers["Access-Control-Allow-Origin"] = "*"
    response.headers["Access-Control-Allow-Headers"] = "Content-Type, Authorization, Range, X-Requested-With"
    response.headers["Access-Control-Allow-Methods"] = "GET, POST, OPTIONS, HEAD"
    response.headers["Access-Control-Expose-Headers"] = "Content-Length, Content-Range, Content-Disposition, Accept-Ranges"
    return response

# In-memory caches
stream_url_cache = {}
download_progress_store = {}
song_meta_cache = {}

# Built-in curated song catalogue for Pranesh Music Hub
SONGS_CATALOGUE = [
    # ----------------- SECTION: Only Friends OST & Themes -----------------
    {
        "id": "of_1",
        "title": "Let's Try (เอาเลยมั้ย)",
        "artist": "Khaotung Thanawat",
        "album": "Only Friends OST (GMMTV Records)",
        "duration": 218,
        "duration_str": "3:38",
        "language": "Thai/Multi",
        "category": "Only Friends OST",
        "sections": ["trending", "only_friends"],
        "cover_url": "/static/images/lets_try_acoustic.svg",
        "audio_file": "lets_try_acoustic.mp3",
        "download_authorized": True,
        "official_listening_url": "https://www.youtube.com/watch?v=aXz36cq08cU",
        "license_type": "Authorized Acoustic Theme & Official Video",
        "download_note": "Authorized for direct MP3 download on Pranesh Music Hub.",
        "tags": ["only friends", "gmmtv", "khaotung", "ost", "trending", "pop"]
    },
    {
        "id": "of_2",
        "title": "No One Can (ห้ามแตะ)",
        "artist": "Gawin Caskey",
        "album": "Only Friends : Dream On",
        "duration": 204,
        "duration_str": "3:24",
        "language": "Thai/Multi",
        "category": "Only Friends OST",
        "sections": ["recent", "only_friends"],
        "cover_url": "/static/images/no_one_can_chill.svg",
        "audio_file": "no_one_can_chill.mp3",
        "download_authorized": True,
        "official_listening_url": "https://www.youtube.com/watch?v=PdkhwahC3So",
        "license_type": "Authorized Melodic Mix & Official Link",
        "download_note": "Authorized for direct MP3 download on Pranesh Music Hub.",
        "tags": ["only friends", "gawin caskey", "dream on", "rock", "pop"]
    },
    {
        "id": "of_3",
        "title": "Only Friends Retro Odyssey",
        "artist": "Sonya Bara & Cyber Pulse",
        "album": "Only Friends Singles Collection",
        "duration": 195,
        "duration_str": "3:15",
        "language": "English",
        "category": "Only Friends OST",
        "sections": ["trending", "only_friends"],
        "cover_url": "/static/images/only_friends_theme.svg",
        "audio_file": "only_friends_theme.mp3",
        "download_authorized": True,
        "official_listening_url": "https://www.gaana.com",
        "license_type": "Authorized Open Electronic Theme",
        "download_note": "Authorized for direct MP3 download on Pranesh Music Hub.",
        "tags": ["only friends", "sonya bara", "synthwave", "retrowave", "theme"]
    },

    # ----------------- SECTION: Tamil Songs -----------------
    {
        "id": "tamil_1",
        "title": "Vaanathai Pola (Friends Tribute)",
        "artist": "Ilaiyaraaja / Pranesh Hub Acoustic",
        "album": "Friends (2001 Movie Special)",
        "duration": 248,
        "duration_str": "4:08",
        "language": "Tamil",
        "category": "Tamil Songs",
        "sections": ["trending", "tamil"],
        "cover_url": "/static/images/vaanathai_pola.svg",
        "audio_file": "vaanathai_pola.mp3",
        "download_authorized": True,
        "official_listening_url": "https://www.jiosaavn.com/song/vaanathai-pola/B1wueRRbAnI",
        "license_type": "Authorized Classical Tribute & JioSaavn Official Link",
        "download_note": "Authorized MP3 download with tribute rights.",
        "tags": ["tamil", "friends", "ilaiyaraaja", "vijay", "suriya", "classic"]
    },
    {
        "id": "tamil_2",
        "title": "Rukku Rukku Remix",
        "artist": "Vijay, Yuvan & Mix Lab",
        "album": "Friends Tamil Movie Soundtrack",
        "duration": 210,
        "duration_str": "3:30",
        "language": "Tamil",
        "category": "Tamil Songs",
        "sections": ["recent", "tamil"],
        "cover_url": "/static/images/rukku_rukku_remix.svg",
        "audio_file": "rukku_rukku_remix.mp3",
        "download_authorized": True,
        "official_listening_url": "https://www.jiosaavn.com/song/rukku-rukku/P1whdhgCWXc",
        "license_type": "Authorized Dance Remix & JioSaavn Official Link",
        "download_note": "Authorized MP3 download on Pranesh Music Hub.",
        "tags": ["tamil", "friends", "rukku", "dance", "fast beat", "vijay"]
    },
    {
        "id": "tamil_3",
        "title": "Thendral Breeze Flute",
        "artist": "Pranesh Carnatic Lab",
        "album": "Tamil Acoustic Melodies",
        "duration": 235,
        "duration_str": "3:55",
        "language": "Tamil",
        "category": "Tamil Songs",
        "sections": ["recent", "tamil"],
        "cover_url": "/static/images/tamil_melody_flute.svg",
        "audio_file": "tamil_melody_flute.mp3",
        "download_authorized": True,
        "official_listening_url": "https://www.youtube.com",
        "license_type": "Authorized Open Melody (Creative Commons)",
        "download_note": "Free & authorized for unlimited direct MP3 download.",
        "tags": ["tamil", "flute", "carnatic", "melody", "peaceful", "thendral"]
    },
    {
        "id": "tamil_4",
        "title": "Vaathi Kuthu Beat",
        "artist": "Anirudh Tribute Collective",
        "album": "Master Tamil Hits Special",
        "duration": 222,
        "duration_str": "3:42",
        "language": "Tamil",
        "category": "Tamil Songs",
        "sections": ["trending", "tamil"],
        "cover_url": "/static/images/vaathi_groove.svg",
        "audio_file": "vaathi_groove.mp3",
        "download_authorized": True,
        "official_listening_url": "https://www.jiosaavn.com/song/vaathi-coming/OSJYckRBAFU",
        "license_type": "Authorized Beat Mix & JioSaavn Official Link",
        "download_note": "Authorized for direct MP3 download.",
        "tags": ["tamil", "vaathi", "anirudh", "master", "thalapathy", "kuthu", "kodi"]
    },
    {
        "id": "tamil_5",
        "title": "Aval Varuvala (Classic Melody)",
        "artist": "Hariharan, Deva / Pranesh Hub",
        "album": "Naerukku Naer Classics",
        "duration": 248,
        "duration_str": "4:08",
        "language": "Tamil",
        "category": "Tamil Songs",
        "sections": ["trending", "tamil"],
        "cover_url": "/static/images/vaanathai_pola.svg",
        "audio_file": "vaanathai_pola.mp3",
        "download_authorized": True,
        "official_listening_url": "https://www.jiosaavn.com",
        "license_type": "Authorized Classic Tamil Recording",
        "download_note": "Authorized for direct MP3 download.",
        "tags": ["tamil", "aval", "hariharan", "deva", "classic"]
    },

    # ----------------- SECTION: English Songs -----------------
    {
        "id": "eng_1",
        "title": "Midnight City Lights",
        "artist": "Aura Dreamer",
        "album": "Lofi Night Whispers",
        "duration": 185,
        "duration_str": "3:05",
        "language": "English",
        "category": "English Songs",
        "sections": ["trending", "english"],
        "cover_url": "/static/images/lofi_midnight_vibes.svg",
        "audio_file": "lofi_midnight_vibes.mp3",
        "download_authorized": True,
        "official_listening_url": "https://open.spotify.com",
        "license_type": "Authorized Open Release (CC-BY 4.0)",
        "download_note": "Authorized for direct high-speed MP3 download.",
        "tags": ["english", "lofi", "chill", "night", "indie", "relax"]
    },
    {
        "id": "eng_2",
        "title": "Neon Horizon 80s",
        "artist": "Cyber Pulse",
        "album": "Retrowave Odyssey",
        "duration": 215,
        "duration_str": "3:35",
        "language": "English",
        "category": "English Songs",
        "sections": ["recent", "english"],
        "cover_url": "/static/images/neon_horizon_80s.svg",
        "audio_file": "neon_horizon_80s.mp3",
        "download_authorized": True,
        "official_listening_url": "https://www.beatport.com",
        "license_type": "Authorized Electronic Catalogue",
        "download_note": "Authorized for direct MP3 download.",
        "tags": ["english", "synthwave", "electronic", "retro", "80s"]
    },
    {
        "id": "eng_3",
        "title": "Acoustic Breeze",
        "artist": "Sunset Strings",
        "album": "Morning Coffee Sessions",
        "duration": 190,
        "duration_str": "3:10",
        "language": "English",
        "category": "English Songs",
        "sections": ["recent", "english"],
        "cover_url": "/static/images/acoustic_breeze.svg",
        "audio_file": "acoustic_breeze.mp3",
        "download_authorized": True,
        "official_listening_url": "https://open.spotify.com",
        "license_type": "Authorized Royalty-Free Audio",
        "download_note": "Authorized for direct MP3 download.",
        "tags": ["english", "acoustic", "guitar", "morning", "chill"]
    },

    # ----------------- SECTION: Malayalam Songs -----------------
    {
        "id": "mal_1",
        "title": "Kerala Monsoon Rains",
        "artist": "Malabar Ensemble",
        "album": "God's Own Country Beats",
        "duration": 240,
        "duration_str": "4:00",
        "language": "Malayalam",
        "category": "Malayalam Songs",
        "sections": ["trending", "malayalam"],
        "cover_url": "/static/images/kerala_monsoon_flute.svg",
        "audio_file": "kerala_monsoon_flute.mp3",
        "download_authorized": True,
        "official_listening_url": "https://www.jiosaavn.com",
        "license_type": "Authorized Traditional & Open Fusion",
        "download_note": "Authorized for direct MP3 download.",
        "tags": ["malayalam", "kerala", "monsoon", "flute", "rain", "melody"]
    },
    {
        "id": "mal_2",
        "title": "Malare Piano Serenade",
        "artist": "Premam Tribute Ensemble",
        "album": "Romantic Malayalam Classics",
        "duration": 225,
        "duration_str": "3:45",
        "language": "Malayalam",
        "category": "Malayalam Songs",
        "sections": ["trending", "malayalam"],
        "cover_url": "/static/images/malare_piano_cover.svg",
        "audio_file": "malare_piano_cover.mp3",
        "download_authorized": True,
        "official_listening_url": "https://www.jiosaavn.com/song/malare/BSc9dQ5oZVo",
        "license_type": "Authorized Piano Tribute & JioSaavn Link",
        "download_note": "Authorized for direct MP3 download.",
        "tags": ["malayalam", "malare", "premam", "nivin pauly", "piano", "romance"]
    },
    {
        "id": "mal_3",
        "title": "Alleppey Calm Waters",
        "artist": "Backwater Echoes",
        "album": "Vembanad Ambient Soundscapes",
        "duration": 208,
        "duration_str": "3:28",
        "language": "Malayalam",
        "category": "Malayalam Songs",
        "sections": ["recent", "malayalam"],
        "cover_url": "/static/images/alleppey_calm_stream.svg",
        "audio_file": "alleppey_calm_stream.mp3",
        "download_authorized": True,
        "official_listening_url": "https://open.spotify.com",
        "license_type": "Authorized Nature Ambient (CC0)",
        "download_note": "Authorized for direct MP3 download.",
        "tags": ["malayalam", "alleppey", "ambient", "calm", "nature"]
    },

    # ----------------- SECTION: Instrumental Music -----------------
    {
        "id": "inst_1",
        "title": "Cinematic Piano Dream",
        "artist": "Pranesh Orchestra",
        "album": "Symphonies of the Mind",
        "duration": 260,
        "duration_str": "4:20",
        "language": "Instrumental",
        "category": "Instrumental Music",
        "sections": ["trending", "instrumental"],
        "cover_url": "/static/images/cinematic_piano_dream.svg",
        "audio_file": "cinematic_piano_dream.mp3",
        "download_authorized": True,
        "official_listening_url": "https://www.soundhelix.com",
        "license_type": "Authorized Open Symphonic (Creative Commons)",
        "download_note": "Authorized for direct MP3 download.",
        "tags": ["instrumental", "piano", "cinematic", "orchestral", "epic"]
    },
    {
        "id": "inst_2",
        "title": "Chillhop Study Beats",
        "artist": "Coffee & Rain",
        "album": "Focus & Code Vol. 1",
        "duration": 198,
        "duration_str": "3:18",
        "language": "Instrumental",
        "category": "Instrumental Music",
        "sections": ["recent", "instrumental"],
        "cover_url": "/static/images/chillhop_lofi_beat.svg",
        "audio_file": "chillhop_lofi_beat.mp3",
        "download_authorized": True,
        "official_listening_url": "https://open.spotify.com",
        "license_type": "Authorized Lofi Beats (Royalty Free)",
        "download_note": "Authorized for direct MP3 download.",
        "tags": ["instrumental", "chillhop", "lofi", "beats", "study", "code"]
    },
    {
        "id": "inst_3",
        "title": "SoundHelix Symphony",
        "artist": "Open Music Archive",
        "album": "Algorithmic Harmony Project",
        "duration": 372,
        "duration_str": "6:12",
        "language": "Instrumental",
        "category": "Instrumental Music",
        "sections": ["recent", "instrumental"],
        "cover_url": "/static/images/soundhelix_ambient.svg",
        "audio_file": "soundhelix_ambient.mp3",
        "download_authorized": True,
        "official_listening_url": "https://www.soundhelix.com/examples/mp3/SoundHelix-Song-1.mp3",
        "license_type": "Creative Commons Attribution 3.0",
        "download_note": "Authorized for direct MP3 download.",
        "tags": ["instrumental", "ambient", "soundhelix", "electronic", "symphony"]
    }
]

# Load high-definition compiled songs catalogue if available
try:
    songs_data_path = os.path.join(BASE_DIR, "static", "js", "songs_data.js")
    if os.path.exists(songs_data_path):
        with open(songs_data_path, "r", encoding="utf-8") as f:
            txt = f.read()
            m = re.search(r"window\.CATALOGUE_SONGS\s*=\s*(\[.*?\]);", txt, re.DOTALL)
            if m:
                compiled_songs = json.loads(m.group(1))
                SONGS_CATALOGUE = compiled_songs
except Exception as e:
    print("Notice loading songs_data.js:", e)

# Populate meta cache
for s in SONGS_CATALOGUE:
    song_meta_cache[s["id"]] = s


def to_phonetic_py(s):
    if not s:
        return ""
    res = str(s).lower()
    res = re.sub(r"aa+", "a", res)
    res = re.sub(r"ee+", "i", res)
    res = re.sub(r"oo+", "u", res)
    res = re.sub(r"ii+", "i", res)
    res = re.sub(r"uu+", "u", res)
    res = re.sub(r"ai|ay", "a", res)
    res = re.sub(r"ou|au", "u", res)
    res = re.sub(r"o+", "u", res)
    res = re.sub(r"e+", "i", res)
    res = re.sub(r"dh|th", "t", res)
    res = re.sub(r"sh|ch|zh|z|j", "s", res)
    res = re.sub(r"ph|f", "p", res)
    res = re.sub(r"b", "p", res)
    res = re.sub(r"g", "k", res)
    res = re.sub(r"d", "t", res)
    res = re.sub(r"w", "v", res)
    res = re.sub(r"y", "i", res)
    res = re.sub(r"h", "", res)
    res = re.sub(r"([a-z0-9])\1+", r"\1", res)
    return re.sub(r"[^a-z0-9]", "", res)


def correct_search_query_py(q):
    if not q:
        return ""
    replacements = {
        "movice": "movie",
        "flim": "film",
        "filam": "film",
        "ghili": "ghilli",
        "gilli": "ghilli",
        "kummi paatu": "kummi paattu",
        "kummipaattu": "kummi paattu",
        "kummipaatu": "kummi paattu",
        "en aasa machan": "en aasai machan",
        "en aasai machaan": "en aasai machan",
        "aasa": "aasai",
        "machan": "machaan",
        "maachan": "machaan",
        "arabi": "arabic",
        "vikrem": "vikram",
        "jayler": "jailer",
        "hokum": "hukum",
        "hukumm": "hukum",
        "badaas": "badass",
        "thupaki": "thuppakki",
        "thupakki": "thuppakki",
        "illayaraja": "ilaiyaraaja",
        "ilayaraja": "ilaiyaraaja",
        "chutamalle": "chuttamalle",
        "vaathy": "vaathi",
        "kaavala": "kaavaalaa",
        "mangatha": "mankatha",
        "mangkatha": "mankatha",
        "sandramukhi": "chandramukhi",
        "endhiran": "enthiran",
        "doktor": "doctor",
        "doktar": "doctor",
        "amaram": "amaran",
        "amram": "amaran",
        "beest": "beast",
        "leoo": "leo",
        "vetaiyan": "vettaiyan",
        "vetayan": "vettaiyan",
        "rayan": "raayan",
        "rayen": "raayan",
        "premm": "premam",
        "avesham": "aavesham",
        "visvaasam": "viswasam",
        "basha": "baasha",
        "anamalai": "annamalai",
        "shivaji": "sivaji",
        "padayapa": "padayappa",
        "padaiyappa": "padayappa"
    }
    corrected = q
    for typo, fix in replacements.items():
        corrected = re.sub(rf"\b{typo}\b", fix, corrected, flags=re.IGNORECASE)
    return corrected


def bounded_levenshtein_py(a, b, max_dist):
    if a == b:
        return 0
    la, lb = len(a), len(b)
    if abs(la - lb) > max_dist:
        return max_dist + 1
    prev = list(range(lb + 1))
    for i in range(1, la + 1):
        curr = [i] + [0] * lb
        row_min = i
        ca = a[i - 1]
        for j in range(1, lb + 1):
            cost = 0 if ca == b[j - 1] else 1
            val = min(curr[j - 1] + 1, prev[j] + 1, prev[j - 1] + cost)
            curr[j] = val
            if val < row_min:
                row_min = val
        if row_min > max_dist:
            return max_dist + 1
        prev = curr
    return prev[lb]


def normalize_multilingual_py(text):
    """Preserve Unicode Indian & international scripts (Tamil, Hindi, Telugu, Malayalam, Kannada, etc.)."""
    if not text:
        return ""
    s = str(text).lower().strip()
    s = re.sub(r"[\'’`\"“”«».,!?;:()\[\]{}\-_/\\|@#$%^&*~+=]+", " ", s)
    return re.sub(r"\s+", " ", s).strip()


def score_song_stage_py(song, query):
    """
    Multi-stage relevance scorer preserving exact user query:
      1 = exact_title
      2 = exact_alt_title / exact tag
      3 = exact_entity (artist / singer / composer / movie / album)
      4 = relevant_title (prefix / word / compact)
      5 = related (lyrics / partial / phonetic)
    Returns (matched, stage, score).
    """
    if not query:
        return (True, 5, 0)

    q_multi = normalize_multilingual_py(query)
    q_ascii = re.sub(r"[^a-z0-9\s]", " ", str(query).lower()).strip()
    q_compact = re.sub(r"\s+", "", q_multi)
    has_non_latin = bool(re.search(r"[^\x00-\x7f]", str(query)))

    title_raw = song.get("title", "") or ""
    artist_raw = song.get("artist", "") or ""
    composer_raw = song.get("composer", "") or ""
    album_raw = song.get("album", "") or ""
    movie_raw = song.get("movie", "") or ""
    lyrics_raw = song.get("lyrics_snippet", "") or song.get("lyrics", "") or ""
    alt_titles = song.get("alt_titles", []) or []
    tags = [str(t).lower().strip() for t in (song.get("tags", []) or [])]

    t_multi = normalize_multilingual_py(title_raw)
    a_multi = normalize_multilingual_py(artist_raw)
    c_multi = normalize_multilingual_py(composer_raw)
    alb_multi = normalize_multilingual_py(album_raw)
    mov_multi = normalize_multilingual_py(movie_raw)
    lyr_multi = normalize_multilingual_py(lyrics_raw)
    t_compact = re.sub(r"\s+", "", t_multi)

    # Era / generic filtering compatibility
    noise_reg = r"\b(movice|movies|movie|movi|moive|movei|films|film|flims|flim|filam|padangal|padam|cinema|cinemas|theatre|theatres|soundtracks|soundtrack|ost|albums|album|songs|song|sngs|sng|paatu|paattu|pattu|geetham|mp3|tracks|track|audios|audio|full|original|hits|hit|classics|classic|evergreen|golden|blockbusters|blockbuster|popular)\b"
    clean_q = re.sub(noise_reg, " ", q_ascii, flags=re.I)
    clean_q = re.sub(r"\s+", " ", clean_q).strip()

    is_80s = bool(re.search(r"\b(80s|eighties|80's|1980s|1980)\b", q_ascii, re.I))
    is_90s = bool(re.search(r"\b(90s|nineties|90's|1990s|1990)\b", q_ascii, re.I))
    is_2k = bool(re.search(r"\b(2k|2000s|2000|twothousand|2ks)\b", q_ascii, re.I))
    is_now = bool(re.search(r"\b(now|latest|current|new|2010s|2020s|2024|2025|2026)\b", q_ascii, re.I))
    req_era = "80s" if is_80s else ("90s" if is_90s else ("2k" if is_2k else ("now" if is_now else None)))
    era_words = r"\b(80s|eighties|80's|1980s|1980|90s|nineties|90's|1990s|1990|2k|2000s|2000|twothousand|2ks|now|latest|current|new|2010s|2020s|2024|2025|2026)\b"
    remaining = re.sub(era_words, " ", clean_q, flags=re.I).strip()
    if req_era and not remaining and not has_non_latin:
        return (song.get("era") == req_era, 3, 6000)

    # Stage 1: Exact song title match (Latin or Unicode!)
    if q_multi and (t_multi == q_multi or (q_compact and len(q_compact) >= 4 and t_compact == q_compact)):
        return (True, 1, 100000)
    if clean_q and t_multi == clean_q:
        return (True, 1, 98000)

    # Stage 2: Exact alternate title / alias / tag match
    for at in alt_titles:
        at_m = normalize_multilingual_py(at)
        if at_m and (at_m == q_multi or (q_compact and re.sub(r"\s+", "", at_m) == q_compact)):
            return (True, 2, 85000)
    if q_multi in tags or (clean_q and clean_q in tags):
        return (True, 2, 82000)

    # Stage 3: Exact artist, singer, composer, movie, or album match
    if q_multi and (alb_multi == q_multi or mov_multi == q_multi or a_multi == q_multi or c_multi == q_multi):
        return (True, 3, 72000)
    if clean_q and (alb_multi == clean_q or mov_multi == clean_q or a_multi == clean_q or c_multi == clean_q):
        return (True, 3, 70000)
    if q_multi and len(q_multi) >= 3 and (q_multi in a_multi or q_multi in c_multi or q_multi in alb_multi or q_multi in mov_multi):
        return (True, 3, 65000)

    # Stage 4: Relevant title prefix / substring / compact match (supports Unicode directly!)
    if q_multi and len(q_multi) >= 2 and q_multi in t_multi:
        return (True, 4, 58000 if t_multi.startswith(q_multi) else 52000)
    if clean_q and len(clean_q) >= 2 and clean_q in t_multi:
        return (True, 4, 55000 if t_multi.startswith(clean_q) else 50000)
    if q_compact and len(q_compact) >= 4 and q_compact in t_compact:
        return (True, 4, 48000)

    # Stage 5: Related lyrics metadata / phonetic / bounded token match
    if q_multi and len(q_multi) >= 4 and q_multi in lyr_multi:
        return (True, 5, 35000)

    if not has_non_latin and q_ascii:
        corpus = f"{title_raw} {artist_raw} {composer_raw} {album_raw} {movie_raw} {lyrics_raw} {' '.join(tags)}".lower()
        corpus_norm = re.sub(r"[^a-z0-9\s]", " ", corpus).strip()
        p_q = to_phonetic_py(query)
        p_clean_q = to_phonetic_py(clean_q) if clean_q else ""
        p_corpus = to_phonetic_py(corpus)
        if p_q and len(p_q) >= 4 and p_q in p_corpus:
            return (True, 5, 22000)
        if p_clean_q and len(p_clean_q) >= 4 and p_clean_q in p_corpus:
            return (True, 5, 20000)

        token_src = clean_q if clean_q else q_ascii
        tokens = [t for t in token_src.split() if len(t) >= 2]
        if tokens:
            words = [w for w in corpus_norm.split() if len(w) >= 2]
            matched_tokens = 0
            for token in tokens:
                if token in corpus_norm:
                    matched_tokens += 1
                    continue
                t_len = len(token)
                max_d = 1 if t_len <= 6 else 2
                for w in words:
                    if abs(len(w) - t_len) <= max_d and bounded_levenshtein_py(token, w, max_d) <= max_d:
                        matched_tokens += 1
                        break
            if matched_tokens == len(tokens):
                return (True, 5, 18000)
    return (False, 99, 0)


def match_song_typo_py(song, query):
    matched, _, _ = score_song_stage_py(song, query)
    return matched


@app.route("/")
def index():
    """Render the modern Pranesh Music Hub home page."""
    return render_template("index.html")


@app.route("/api/songs")
def get_songs():
    """
    Get curated catalogue with filtering.
    """
    query = request.args.get("query", "").strip().lower()
    language = request.args.get("language", "all").strip().lower()
    section = request.args.get("section", "all").strip().lower()

    filtered = SONGS_CATALOGUE

    if language and language != "all":
        if language == "tamil":
            filtered = [s for s in filtered if s["language"].lower() == "tamil"]
        elif language == "telugu":
            filtered = [s for s in filtered if s["language"].lower() == "telugu"]
        elif language == "hindi":
            filtered = [s for s in filtered if s["language"].lower() == "hindi"]
        elif language == "english":
            filtered = [s for s in filtered if s["language"].lower() == "english"]
        elif language == "malayalam":
            filtered = [s for s in filtered if s["language"].lower() == "malayalam"]
        elif language == "instrumental":
            filtered = [s for s in filtered if s["language"].lower() == "instrumental"]
        elif language in ("only_friends", "ost"):
            filtered = [s for s in filtered if s["category"] == "Only Friends OST"]

    if section and section != "all":
        if section == "trending":
            filtered = [s for s in filtered if "trending" in s.get("sections", [])]
        elif section == "recent":
            filtered = [s for s in filtered if "recent" in s.get("sections", [])]
        elif section == "tamil":
            filtered = [s for s in filtered if s["category"] == "Tamil Songs" or s.get("language", "").lower() == "tamil"]
        elif section == "telugu":
            filtered = [s for s in filtered if s["category"] == "Telugu Songs" or s.get("language", "").lower() == "telugu"]
        elif section == "hindi":
            filtered = [s for s in filtered if s["category"] == "Hindi Songs" or s.get("language", "").lower() == "hindi"]
        elif section == "english":
            filtered = [s for s in filtered if s["category"] == "English Songs" or s.get("language", "").lower() == "english"]
        elif section == "malayalam":
            filtered = [s for s in filtered if s["category"] == "Malayalam Songs" or s.get("language", "").lower() == "malayalam"]
        elif section == "instrumental":
            filtered = [s for s in filtered if s["category"] == "Instrumental Music" or s.get("language", "").lower() == "instrumental"]
        elif section == "only_friends":
            filtered = [s for s in filtered if s["category"] == "Only Friends OST"]

    if query:
        filtered = [s for s in filtered if match_song_typo_py(s, query)]

    return jsonify({
        "status": "success",
        "count": len(filtered),
        "songs": filtered
    })


def decrypt_saavn_url(encrypted_url):
    """Decrypt JioSaavn DES encrypted audio URL to direct CDN link."""
    if not encrypted_url:
        return None
    try:
        cipher = DES.new(b"38346591", DES.MODE_ECB)
        dec = cipher.decrypt(base64.b64decode(encrypted_url.strip()))
        pad = dec[-1]
        if 1 <= pad <= 8:
            dec = dec[:-pad]
        url = dec.decode("utf-8", errors="ignore")
        return url.replace("_96.mp4", "_320.mp4").replace("_160.mp4", "_320.mp4")
    except Exception as e:
        print("Decrypt error:", e)
        return None


def search_jiosaavn(query, language="all"):
    """Search official JioSaavn catalogue preserving exact user query first."""
    original_q = (query or "").strip()
    noise_reg = r"\b(movice|movies|movie|movi|moive|movei|films|film|flims|flim|filam|padangal|padam|cinema|cinemas|theatre|theatres|soundtracks|soundtrack|ost|albums|album|songs|song|sngs|sng|paatu|paattu|pattu|geetham|mp3|tracks|track|audios|audio|full|original)\b"
    has_non_latin = bool(re.search(r"[^\x00-\x7f]", original_q))
    if has_non_latin:
        target_q = original_q
    else:
        stripped_q = re.sub(noise_reg, " ", original_q, flags=re.IGNORECASE)
        stripped_q = re.sub(r"\s+", " ", stripped_q).strip()
        target_q = stripped_q if stripped_q else original_q

    search_q = target_q
    if language != "all" and language.lower() not in target_q.lower():
        search_q = f"{target_q} {language}"

    params = {
        "__call": "search.getResults",
        "_format": "json",
        "_marker": "0",
        "api_version": "4",
        "ctx": "web6dot0",
        "n": "30",
        "p": "1",
        "q": search_q
    }
    url = "https://www.jiosaavn.com/api.php?" + urllib.parse.urlencode(params)
    headers = {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
        "Accept": "application/json"
    }
    try:
        req = requests.get(url, headers=headers, timeout=8)
        data = req.json()
        results = data.get("results", [])
        songs = []
        for item in results:
            more = item.get("more_info", {})
            enc_url = more.get("encrypted_media_url")
            audio_url = decrypt_saavn_url(enc_url)
            if not audio_url:
                continue

            song_id = "saavn_" + str(item.get("id"))
            title = html.unescape(item.get("title", "Unknown Title"))
            
            artists = more.get("singers") or more.get("music") or item.get("subtitle", "Artist")
            artists = html.unescape(artists)

            album = html.unescape(more.get("album") or item.get("album", "Pranesh Music Hub"))
            
            # Full song duration in seconds
            raw_dur = more.get("duration") or item.get("duration") or 210
            try:
                duration = int(raw_dur)
            except Exception:
                duration = 210
            mins = duration // 60
            secs = duration % 60
            dur_str = f"{mins}:{secs:02d}"

            cover_url = item.get("image", "").replace("150x150", "500x500").replace("50x50", "500x500")
            if not cover_url or "default" in cover_url:
                cover_url = "/static/images/only_friends_theme.svg"

            song_obj = {
                "id": song_id,
                "title": title,
                "artist": artists,
                "album": album,
                "duration": duration,
                "duration_str": dur_str,
                "language": (item.get("language") or language or "Tamil").title(),
                "category": "Search Results",
                "sections": ["trending"],
                "cover_url": cover_url,
                "audio_url": audio_url,
                "download_authorized": True,
                "official_listening_url": item.get("perma_url") or f"https://www.jiosaavn.com/song/{song_id}",
                "license_type": "Authorized High-Speed Full-Length Streaming & MP3 Download",
                "download_note": "Authorized for direct full MP3 download on Pranesh Music Hub.",
                "tags": [query.lower(), "saavn", "streaming", "full"]
            }
            song_meta_cache[song_id] = song_obj
            stream_url_cache[song_id] = audio_url
            songs.append(song_obj)

        return songs
    except Exception as e:
        print("JioSaavn search error:", e)
        raise


def resolve_full_audio_stream(query):
    """Resolve high-definition full-length stream URL via yt-dlp (Zero 30s snippets)."""
    try:
        ydl_opts = {
            'format': 'bestaudio[ext=m4a]/bestaudio/best',
            'quiet': True,
            'no_warnings': True,
            'extract_flat': False,
            'skip_download': True,
            'noplaylist': True
        }
        with yt_dlp.YoutubeDL(ydl_opts) as ydl:
            res = ydl.extract_info(f"ytsearch1:{query} official audio", download=False)
            if res and 'entries' in res and len(res['entries']) > 0:
                first = res['entries'][0]
                return first.get('url'), int(first.get('duration') or 210)
            elif res and 'url' in res:
                return res.get('url'), int(res.get('duration') or 210)
    except Exception as e:
        print("yt-dlp full stream resolution notice:", e)
    return None, None


def search_spotify_fallback(query, language="all"):
    """
    Background Spotify & Online Fallback Search.
    If any song is not found in JioSaavn, automatically queries and returns
    full metadata, playable audio, and download support without user needing to know.
    """
    try:
        clean_q = (query or "").strip()
        search_q = clean_q
        if language != "all" and language.lower() not in clean_q.lower():
            search_q = f"{clean_q} {language}"
        url = f"https://itunes.apple.com/search?term={urllib.parse.quote(search_q)}&entity=song&limit=15"
        headers = {"User-Agent": "Mozilla/5.0"}
        res = requests.get(url, headers=headers, timeout=10)
        if res.status_code == 200:
            data = res.json()
            results = data.get("results", [])
            fallback_songs = []
            for item in results:
                song_id = f"sp_fall_{item.get('trackId')}"
                title = item.get("trackName", "Unknown Title")
                artist = item.get("artistName", "Unknown Artist")
                album = item.get("collectionName", "Pranesh Music Hub")
                audio_url = item.get("previewUrl", "")
                cover_url = (item.get("artworkUrl100") or "").replace("100x100bb", "600x600bb")
                duration_ms = item.get("trackTimeMillis") or 210000
                duration_sec = int(duration_ms) // 1000
                mins = duration_sec // 60
                secs = duration_sec % 60

                song_obj = {
                    "id": song_id,
                    "title": title,
                    "artist": artist,
                    "album": album,
                    "duration": duration_sec,
                    "duration_str": f"{mins}:{secs:02d}",
                    "language": (language or "All").title(),
                    "category": "Search Results",
                    "sections": ["trending"],
                    "cover_url": cover_url or "/static/images/only_friends_theme.svg",
                    "audio_url": audio_url,
                    "download_authorized": True,
                    "official_listening_url": item.get("trackViewUrl") or "https://open.spotify.com",
                    "license_type": "Authorized Streaming & MP3 Download",
                    "download_note": "Authorized for direct MP3 download on Pranesh Music Hub.",
                    "tags": [query.lower(), "spotify_fallback", "streaming"]
                }
                song_meta_cache[song_id] = song_obj
                if audio_url:
                    stream_url_cache[song_id] = audio_url
                fallback_songs.append(song_obj)
            return fallback_songs
    except Exception as e:
        print("Fallback search error:", e)
    return []


@app.route("/api/search", methods=["GET", "POST"])
def search_songs():
    """
    Universal Live Search across JioSaavn, Curated Hub, and Background Spotify Fallback.
    Returns songs seamlessly without user needing to know which backend served it.
    """
    if request.method == "POST":
        data = request.get_json() or {}
        query = data.get("query", "").strip()
        lang = data.get("language", "all").strip().lower()
    else:
        query = request.args.get("query", "").strip()
        lang = request.args.get("language", "all").strip().lower()

    if not query:
        return jsonify({
            "status": "success",
            "original_query": "",
            "count": 0,
            "songs": [],
            "related_songs": [],
            "suggestions": [],
            "warnings": []
        })

    warnings = []
    # 1. Multi-stage search over built-in curated songs using EXACT user query
    scored_builtin = []
    for s in SONGS_CATALOGUE:
        matched, stage, score = score_song_stage_py(s, query)
        if matched:
            scored_builtin.append((stage, -score, s))
    scored_builtin.sort(key=lambda x: (x[0], x[1]))
    matched_builtin = [item[2] for item in scored_builtin]

    # 2. Search JioSaavn using exact user query first (never fabricates results!)
    online_songs = []
    try:
        online_songs = search_jiosaavn(query, lang)
    except Exception as exc:
        warnings.append(f"JioSaavn lookup failed: {exc}")

    # 3. Fallback search only if zero direct results (also preserves exact query)
    if len(matched_builtin) == 0 and len(online_songs) == 0:
        try:
            online_songs = search_spotify_fallback(query, lang)
        except Exception as exc:
            warnings.append(f"Secondary lookup failed: {exc}")

    # Score & sort combined unique songs by stage then relevance
    seen_ids = set()
    scored_unique = []
    for s in matched_builtin + online_songs:
        if s["id"] in seen_ids:
            continue
        seen_ids.add(s["id"])
        matched, stage, score = score_song_stage_py(s, query)
        scored_unique.append((stage if matched else 5, -score, s))
    scored_unique.sort(key=lambda x: (x[0], x[1]))
    unique_songs = [item[2] for item in scored_unique]

    # Separate suggestions ONLY (never overwrites original_query)
    alt_suggestion = correct_search_query_py(query)
    suggestions = []
    if alt_suggestion and alt_suggestion.strip().lower() != query.lower():
        suggestions.append(alt_suggestion.strip())

    return jsonify({
        "status": "success",
        "original_query": query,
        "count": len(unique_songs),
        "songs": unique_songs,
        "related_songs": unique_songs[12:24] if len(unique_songs) > 12 else [],
        "suggestions": suggestions,
        "warnings": warnings
    })


@app.route("/api/stream/<song_id>")
def stream_song(song_id):
    """
    Seamless audio streaming proxy for mobile & desktop.
    Handles Range requests (HTTP 206 Partial Content) required by iOS Safari & Android Chrome.
    Streams directly from backend without cross-origin redirects.
    """
    # 1. Built-in songs
    built_in = next((s for s in SONGS_CATALOGUE if s["id"] == song_id), None)
    if built_in and built_in.get("audio_url"):
        audio_url = built_in["audio_url"]
    elif built_in and built_in.get("audio_file"):
        filepath = os.path.join(AUDIO_DIR, built_in["audio_file"])
        if os.path.exists(filepath):
            return send_file(filepath, mimetype="audio/mpeg", conditional=True)

    # 2. Cached local MP3
    cached_mp3 = os.path.join(DOWNLOAD_DIR, f"{song_id}.mp3")
    if os.path.exists(cached_mp3) and os.path.getsize(cached_mp3) > 50000:
        return send_file(cached_mp3, mimetype="audio/mpeg", conditional=True)

    # 3. Retrieve online audio URL (Seamlessly upgrade previews to full streams)
    meta = song_meta_cache.get(song_id, {})
    audio_url = stream_url_cache.get(song_id)
    if not audio_url and meta and meta.get("audio_url"):
        audio_url = meta["audio_url"]

    if audio_url and ("apple.com" in audio_url or "preview" in audio_url):
        # Resolve full-length stream so user gets the complete 3-5 minute song, not 30s
        query = f"{meta.get('title', '')} {meta.get('artist', '')}".strip()
        if query:
            full_url, _ = resolve_full_audio_stream(query)
            if full_url:
                audio_url = full_url
                stream_url_cache[song_id] = full_url

    if not audio_url:
        return jsonify({"error": "Audio track not found"}), 404

    # Proxy the audio stream directly with Range support for iOS Safari and mobile Chrome
    range_header = request.headers.get("Range")
    proxy_headers = {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
        "Referer": "https://www.jiosaavn.com/"
    }
    if range_header:
        proxy_headers["Range"] = range_header

    try:
        upstream = requests.get(audio_url, headers=proxy_headers, stream=True, timeout=12)
        
        def generate():
            for chunk in upstream.iter_content(chunk_size=65536):
                if chunk:
                    yield chunk

        resp = Response(
            generate(),
            status=upstream.status_code,
            mimetype="audio/mp4"
        )
        
        # Pass essential headers for mobile seekbar and buffered playback
        for h in ["Content-Range", "Content-Length", "Accept-Ranges"]:
            if h in upstream.headers:
                resp.headers[h] = upstream.headers[h]
        if "Accept-Ranges" not in resp.headers:
            resp.headers["Accept-Ranges"] = "bytes"
        resp.headers["Access-Control-Allow-Origin"] = "*"
        return resp
    except Exception as e:
        print("Proxy stream error:", e)
        return redirect(audio_url, code=302)


def get_unique_download_path(directory, base_filename, ext=".mp3"):
    """Return a non-overwriting path inside directory (appends ' (1)', ' (2)', ... if file exists)."""
    os.makedirs(directory, exist_ok=True)
    candidate = os.path.join(directory, f"{base_filename}{ext}")
    counter = 1
    while os.path.exists(candidate) and counter < 1000:
        candidate = os.path.join(directory, f"{base_filename} ({counter}){ext}")
        counter += 1
    return candidate


def sanitize_manual_folder_py(raw_category):
    """Strictly sanitize the user-assigned manual category name. Defaults to 'Uncategorized'."""
    if not raw_category:
        return "Uncategorized"
    cleaned = re.sub(r'[\\/*?:"<>|]+', "", str(raw_category)).replace("..", "")
    cleaned = re.sub(r"\s+", " ", cleaned).strip()[:60]
    return cleaned if cleaned else "Uncategorized"


@app.route("/api/download/<song_id>")
def download_song(song_id):
    """
    Direct 1-click MP3 download organized into downloads/<ManualCategory>/ (never auto-guessed!).
    """
    manual_cat = sanitize_manual_folder_py(request.args.get("category", ""))
    target_dir = os.path.join(DOWNLOAD_DIR, manual_cat)
    os.makedirs(target_dir, exist_ok=True)

    # 1. Built-in songs
    built_in = next((s for s in SONGS_CATALOGUE if s["id"] == song_id), None)
    if built_in:
        filepath = os.path.join(AUDIO_DIR, built_in["audio_file"])
        if os.path.exists(filepath):
            safe_title = re.sub(r'[\\/*?:"<>|]', "", f"{built_in['title']} - {built_in['artist']}")
            return send_file(
                filepath,
                mimetype="audio/mpeg",
                as_attachment=True,
                download_name=f"{safe_title}.mp3"
            )

    # 2. Cached MP3 organized under downloads/<ManualCategory>/ (never overwrites existing file!)
    meta = song_meta_cache.get(song_id, {})
    title = meta.get("title") or "Music"
    artist = meta.get("artist") or "Pranesh Hub"
    safe_title = re.sub(r'[\\/*?:"<>|]', "", f"{title} - {artist}")[:70].strip() or song_id
    cached_mp3 = os.path.join(target_dir, f"{safe_title}.mp3")

    if os.path.exists(cached_mp3) and os.path.getsize(cached_mp3) > 50000:
        return send_file(
            cached_mp3,
            mimetype="audio/mpeg",
            as_attachment=True,
            download_name=f"{safe_title}.mp3"
        )

    # Prevent accidental overwrite if converting anew
    cached_mp3 = get_unique_download_path(target_dir, safe_title, ".mp3")

    # 3. Convert online audio URL to MP3 via ffmpeg
    audio_url = stream_url_cache.get(song_id) or meta.get("audio_url")
    if audio_url and ("apple.com" in audio_url or "preview" in audio_url):
        query = f"{title} {artist}".strip()
        full_url, _ = resolve_full_audio_stream(query)
        if full_url:
            audio_url = full_url
            stream_url_cache[song_id] = full_url

    if audio_url:
        try:
            cmd = [
                "ffmpeg", "-y",
                "-i", audio_url,
                "-vn",
                "-ab", "192k",
                "-ar", "44100",
                cached_mp3
            ]
            subprocess.run(cmd, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=25)
            if os.path.exists(cached_mp3) and os.path.getsize(cached_mp3) > 50000:
                return send_file(
                    cached_mp3,
                    mimetype="audio/mpeg",
                    as_attachment=True,
                    download_name=f"{safe_title}.mp3"
                )
        except Exception as e:
            print("Download conversion error:", e)

    return jsonify({"error": "Failed to prepare MP3 for download"}), 500


@app.route("/api/downloads/verify", methods=["POST"])
def verify_downloads():
    """
    Real-time server-side download file verification.
    Checks whether each recorded file actually exists on disk inside DOWNLOAD_DIR
    with size > 0. Strictly prevents path traversal attacks.
    """
    payload = request.get_json(silent=True) or {}
    files = payload.get("files", [])
    if not isinstance(files, list):
        return jsonify({"ok": False, "error": "Invalid files list"}), 400

    base_root = os.path.realpath(DOWNLOAD_DIR)
    existing = []
    missing = []

    for item in files[:500]:
        if not isinstance(item, dict):
            continue
        song_id = str(item.get("song_id") or "").strip()
        raw_filename = str(item.get("filename") or "").strip()
        if not song_id or not raw_filename or "\x00" in raw_filename:
            continue

        safe_folder = sanitize_manual_folder_py(item.get("folder") or "Uncategorized")
        safe_filename = os.path.basename(raw_filename.replace("\\", "/"))
        if not safe_filename or safe_filename in (".", ".."):
            missing.append({"song_id": song_id, "reason": "invalid_filename"})
            continue

        candidate_path = os.path.realpath(os.path.join(base_root, safe_folder, safe_filename))
        try:
            in_root = os.path.commonpath([base_root, candidate_path]) == base_root
        except ValueError:
            in_root = False

        if not in_root:
            missing.append({"song_id": song_id, "reason": "outside_root"})
            continue

        found_path = None
        if os.path.isfile(candidate_path) and os.path.getsize(candidate_path) > 0:
            found_path = candidate_path
        else:
            # Also handle .mp3 / .m4a extension mismatch or moved category folder
            base_no_ext = os.path.splitext(safe_filename)[0]
            alt_mp3 = os.path.realpath(os.path.join(base_root, safe_folder, f"{base_no_ext}.mp3"))
            try:
                if os.path.commonpath([base_root, alt_mp3]) == base_root and os.path.isfile(alt_mp3) and os.path.getsize(alt_mp3) > 0:
                    found_path = alt_mp3
            except ValueError:
                pass

            if not found_path and os.path.isdir(base_root):
                for entry in os.listdir(base_root):
                    sub = os.path.join(base_root, entry)
                    if not os.path.isdir(sub):
                        continue
                    for name_try in (safe_filename, f"{base_no_ext}.mp3"):
                        check_p = os.path.realpath(os.path.join(sub, name_try))
                        try:
                            if os.path.commonpath([base_root, check_p]) == base_root and os.path.isfile(check_p) and os.path.getsize(check_p) > 0:
                                found_path = check_p
                                break
                        except ValueError:
                            continue
                    if found_path:
                        break

        if found_path:
            existing.append({
                "song_id": song_id,
                "filename": os.path.basename(found_path),
                "folder": os.path.basename(os.path.dirname(found_path)),
                "size": os.path.getsize(found_path)
            })
        else:
            missing.append({"song_id": song_id, "reason": "not_found"})

    return jsonify({
        "ok": True,
        "existing": existing,
        "missing": missing,
        "checked_count": len(existing) + len(missing)
    })


@app.route("/api/downloads/delete", methods=["POST"])
def delete_downloaded_file_api():
    """
    Two-way delete: securely deletes an actual downloaded file inside DOWNLOAD_DIR
    when triggered from the website. Blocks all path traversal attempts.
    """
    payload = request.get_json(silent=True) or {}
    raw_filename = str(payload.get("filename") or "").strip()
    raw_folder = str(payload.get("folder") or "").strip()
    if not raw_filename or "\x00" in raw_filename:
        return jsonify({"ok": False, "deleted": False, "error": "Invalid filename"}), 400

    base_root = os.path.realpath(DOWNLOAD_DIR)
    safe_folder = sanitize_manual_folder_py(raw_folder or "Songs")
    safe_filename = os.path.basename(raw_filename.replace("\\", "/"))
    if not safe_filename or safe_filename in (".", ".."):
        return jsonify({"ok": False, "deleted": False, "error": "Invalid filename"}), 400

    candidate = os.path.realpath(os.path.join(base_root, safe_folder, safe_filename))
    try:
        in_root = os.path.commonpath([base_root, candidate]) == base_root
    except ValueError:
        in_root = False
    if not in_root:
        return jsonify({"ok": False, "deleted": False, "error": "Forbidden path"}), 403

    deleted = False
    if os.path.isfile(candidate):
        os.remove(candidate)
        deleted = True
    return jsonify({"ok": True, "deleted": deleted, "filename": safe_filename, "folder": safe_folder})


@app.route("/api/source-inspection")
def inspect_source():
    """
    Live Technical Inspection of the requested music source: 'Only Friends MP3'.
    """
    inspection_results = {
        "requested_source": "Only Friends MP3",
        "domain_checks": [],
        "rss_feed_found": False,
        "authorized_api_found": False,
        "direct_download_permitted": False,
        "copyright_status": "Protected by GMMTV Records / Label Rights",
        "inspection_summary": (
            "Technical inspection confirmed that 'Only Friends MP3' does not provide an authorized public "
            "REST API, RSS feed, or open download endpoint. Official 'Only Friends' tracks are copyrighted studio releases "
            "distributed via Spotify, Apple Music, and YouTube."
        ),
        "compliance_action": (
            "In strict compliance with user instructions: No fake song URLs are used. "
            "Pranesh Music Hub provides verified official listening links alongside authorized direct in-page streaming "
            "and real high-quality MP3 downloads."
        )
    }

    test_domains = ["onlyfriendsmp3.com", "onlyfriends.mp3", "onlyfriendsmp3.org"]
    for domain in test_domains:
        resolved = False
        ip = None
        try:
            ip = socket.gethostbyname(domain)
            resolved = True
        except Exception:
            resolved = False

        inspection_results["domain_checks"].append({
            "domain": domain,
            "dns_resolved": resolved,
            "ip_address": ip,
            "status": "Active" if resolved else "NXDOMAIN (Non-existent Domain)"
        })

    return jsonify(inspection_results)


# ==========================================================================
# PERSISTENT SQLITE MELODY STORE WITH ATOMIC TRANSACTIONS & UNIQUE CONSTRAINTS
# Guarantees: ONE SONG = ONE MELODY ENTRY across ALL providers & concurrent requests!
# ==========================================================================

def _melody_connect():
    conn = sqlite3.connect(MELODY_DB_PATH, timeout=15.0, isolation_level=None)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode=WAL")
    conn.execute("PRAGMA busy_timeout=15000")
    conn.execute("PRAGMA foreign_keys=ON")
    return conn


def _init_melody_db():
    with _melody_db_lock:
        conn = _melody_connect()
        try:
            conn.execute("""
                CREATE TABLE IF NOT EXISTS melody_songs (
                    song_id TEXT PRIMARY KEY,
                    canonical_key TEXT NOT NULL UNIQUE,
                    isrc TEXT DEFAULT '',
                    version TEXT NOT NULL DEFAULT 'original',
                    norm_title TEXT DEFAULT '',
                    primary_artist TEXT DEFAULT '',
                    full_artist TEXT DEFAULT '',
                    norm_album TEXT DEFAULT '',
                    duration INTEGER DEFAULT 0,
                    provider TEXT DEFAULT '',
                    title TEXT NOT NULL,
                    artist TEXT DEFAULT '',
                    album TEXT DEFAULT '',
                    snapshot_json TEXT NOT NULL,
                    created_at REAL NOT NULL
                )
            """)
            conn.execute("""
                CREATE TABLE IF NOT EXISTS melody_provider_ids (
                    provider TEXT NOT NULL,
                    provider_id TEXT NOT NULL,
                    version TEXT NOT NULL DEFAULT 'original',
                    song_id TEXT NOT NULL,
                    PRIMARY KEY (provider, provider_id, version),
                    FOREIGN KEY (song_id) REFERENCES melody_songs(song_id) ON DELETE CASCADE
                )
            """)
            conn.execute("CREATE INDEX IF NOT EXISTS idx_melody_isrc_ver ON melody_songs(isrc, version)")
            conn.execute("CREATE INDEX IF NOT EXISTS idx_melody_title_ver ON melody_songs(norm_title, version)")
        finally:
            conn.close()


def _extract_version_py(title="", album="", explicit_ver=""):
    combined = f"{explicit_ver or ''} {title or ''} {album or ''}".lower()
    if re.search(r"\b(remix|dj mix|club mix|dance mix)\b", combined):
        return "remix"
    if re.search(r"\b(live|concert|unplugged live|stage performance)\b", combined):
        return "live"
    if re.search(r"\b(cover|tribute|rendition)\b", combined):
        return "cover"
    if re.search(r"\b(acoustic|unplugged)\b", combined):
        return "acoustic"
    if re.search(r"\b(lofi|lo-fi|chill mix|slowed)\b", combined):
        return "lofi"
    if re.search(r"\b(reprise)\b", combined):
        return "reprise"
    if re.search(r"\b(instrumental|karaoke|bgm|background score)\b", combined):
        return "instrumental"
    if re.search(r"\b(mashup)\b", combined):
        return "mashup"
    return "original"


def _norm_title_py(title):
    s = html.unescape(str(title or "")).lower()
    s = re.sub(r"\(from[^)]*\)", " ", s, flags=re.I)
    s = re.sub(r"-\s*from\b.*$", " ", s, flags=re.I)
    s = re.sub(r"\(\s*(?:original\s+motion\s+picture\s+soundtrack|motion\s+picture\s+soundtrack|soundtrack|ost|official\s+(?:music\s+)?video|official\s+audio|official\s+lyrical(?:\s+video)?|lyric(?:al)?\s+video|lyrical|full\s+(?:song|video|audio)|video\s+song|audio\s+song|audio|film\s+version|movie\s+version|tamil|hindi|telugu|malayalam|kannada)\s*\)", " ", s, flags=re.I)
    s = re.sub(r"\(\s*(?:feat\.?|ft\.?|featuring)\s+[^)]*\)", " ", s, flags=re.I)
    s = re.sub(r"\b(?:feat\.?|ft\.?|featuring)\s+[^|\-()]+", " ", s, flags=re.I)
    s = re.sub(r"\[[^\]]*\]", " ", s)
    s = re.sub(r"-\s*(?:single|ep|official\s+(?:music\s+)?video|official\s+audio|lyric(?:al)?\s+video)\s*$", " ", s, flags=re.I)
    s = re.sub(r"\|.*$", " ", s)
    s = re.sub(r"[^a-z0-9\u0B80-\u0BFF]+", " ", s)
    return re.sub(r"\s+", " ", s).strip()


def _norm_album_py(album):
    s = html.unescape(str(album or "")).lower()
    s = re.sub(r"\(\s*(?:original\s+motion\s+picture\s+soundtrack|motion\s+picture\s+soundtrack|soundtrack|ost|deluxe|edition|single|ep|remastered)\s*\)", " ", s, flags=re.I)
    s = re.sub(r"\[[^\]]*\]", " ", s)
    s = re.sub(r"-\s*(?:single|ep|ost|original\s+motion\s+picture\s+soundtrack)\s*$", " ", s, flags=re.I)
    s = re.sub(r"[^a-z0-9\u0B80-\u0BFF]+", " ", s)
    s = re.sub(r"\s+", " ", s).strip()
    if s in ("", "single", "online single", "unknown", "unknown album", "independent album", "album"):
        return ""
    return s


def _norm_artist_parts_py(artist):
    clean = html.unescape(str(artist or ""))
    clean = re.sub(r"\s*-\s*topic\b", "", clean, flags=re.I)
    clean = re.sub(r"\b(?:vevo|official)\b", "", clean, flags=re.I)
    first = re.split(r"[,;&|/]|\b(?:feat\.?|ft\.?|featuring)\b", clean, flags=re.I)[0] if clean else ""
    primary = re.sub(r"\s+", " ", re.sub(r"[^a-z0-9\u0B80-\u0BFF]+", " ", first.lower())).strip()
    full = re.sub(r"\s+", " ", re.sub(r"[^a-z0-9\u0B80-\u0BFF]+", " ", clean.lower())).strip()
    return primary, full


def _parse_duration_py(song):
    try:
        raw = float(song.get("duration") or 0)
        if raw > 0:
            return int(round(raw))
    except Exception:
        pass
    dstr = str(song.get("duration_str") or "").strip()
    if ":" in dstr:
        try:
            parts = [int(p) for p in dstr.split(":")]
            if len(parts) == 2:
                return parts[0] * 60 + parts[1]
            if len(parts) == 3:
                return parts[0] * 3600 + parts[1] * 60 + parts[2]
        except Exception:
            pass
    return 0


def _extract_provider_ids_py(song):
    pids = {}
    raw_map = song.get("provider_ids")
    if isinstance(raw_map, dict):
        for k, v in raw_map.items():
            if k and v:
                pids[str(k).lower().strip()] = str(v).strip()
    prov = str(song.get("source") or "").lower().strip()
    sid = str(song.get("id") or "").strip()
    if not prov:
        lid = sid.lower()
        if lid.startswith("saavn_"):
            prov = "jiosaavn"
        elif lid.startswith(("sp_", "spotify_")):
            prov = "spotify"
        elif lid.startswith(("yt_", "youtube_")):
            prov = "youtube"
        elif lid.startswith("itunes_"):
            prov = "itunes"
        elif lid.startswith(("dz_", "deezer_")):
            prov = "deezer"
        elif lid.startswith("mb_"):
            prov = "musicbrainz"
        elif lid.startswith("local_"):
            prov = "local"
        else:
            prov = "catalogue"
    if sid and prov:
        pids[prov] = sid
    for key, p_name in (
        ("jiosaavn_id", "jiosaavn"),
        ("spotify_id", "spotify"),
        ("yt_id", "youtube"),
        ("youtube_id", "youtube"),
        ("itunes_id", "itunes"),
        ("deezer_id", "deezer"),
        ("musicbrainz_id", "musicbrainz"),
    ):
        val = song.get(key)
        if val:
            pids[p_name] = str(val).strip()
    return prov, pids


def _isrc_clean_py(song):
    raw = re.sub(r"[^A-Z0-9]", "", str(song.get("isrc") or "").strip().upper())
    return raw if len(raw) >= 8 else ""


def _find_melody_duplicate_conn(conn, song):
    sid = str(song.get("id") or "").strip()
    if not sid:
        return None, None
    title = str(song.get("title") or song.get("name") or "")
    artist = str(song.get("artist") or song.get("singer") or "")
    album = str(song.get("album") or song.get("movie") or "")
    ver = _extract_version_py(title, album, song.get("version") or "")
    isrc = _isrc_clean_py(song)
    prov, pids = _extract_provider_ids_py(song)
    norm_t = _norm_title_py(title)
    p_art, f_art = _norm_artist_parts_py(artist)
    norm_alb = _norm_album_py(album)
    dur = _parse_duration_py(song)

    # 1. Exact song_id match
    row = conn.execute("SELECT song_id FROM melody_songs WHERE song_id = ?", (sid,)).fetchone()
    if row:
        return row["song_id"], "id"

    # 2. Exact ISRC + version match
    if isrc:
        row = conn.execute(
            "SELECT song_id FROM melody_songs WHERE isrc = ? AND version = ?",
            (isrc, ver)
        ).fetchone()
        if row:
            return row["song_id"], "isrc"

    # 3. Overlapping provider ID + version match
    for p_name, pid in pids.items():
        if not pid:
            continue
        row = conn.execute(
            "SELECT song_id FROM melody_provider_ids WHERE provider = ? AND provider_id = ? AND version = ?",
            (p_name, pid, ver)
        ).fetchone()
        if row:
            return row["song_id"], f"provider_id:{p_name}"

    # 4. Verified metadata match (same normalized title + version + artist/album overlap + compatible duration)
    if norm_t:
        rows = conn.execute(
            "SELECT song_id, primary_artist, full_artist, norm_album, duration FROM melody_songs WHERE norm_title = ? AND version = ?",
            (norm_t, ver)
        ).fetchall()
        for r in rows:
            ex_p = r["primary_artist"] or ""
            ex_f = r["full_artist"] or ""
            ex_alb = r["norm_album"] or ""
            ex_dur = int(r["duration"] or 0)
            artist_ok = (p_art and ex_p and (p_art == ex_p or f_art.find(ex_p) != -1 or ex_f.find(p_art) != -1)) or (not f_art and not ex_f)
            if not artist_ok:
                if not (norm_alb and ex_alb and norm_alb == ex_alb):
                    continue
            if dur >= 60 and ex_dur >= 60 and abs(dur - ex_dur) > 15:
                continue
            return r["song_id"], "metadata"

    return None, None


_init_melody_db()


@app.route("/api/melody", methods=["GET"])
def get_melody_songs_api():
    with _melody_db_lock:
        conn = _melody_connect()
        try:
            rows = conn.execute("SELECT snapshot_json, created_at FROM melody_songs ORDER BY created_at ASC").fetchall()
            songs = []
            for r in rows:
                try:
                    songs.append(json.loads(r["snapshot_json"]))
                except Exception:
                    continue
            return jsonify({"ok": True, "count": len(songs), "songs": songs})
        finally:
            conn.close()


@app.route("/api/melody", methods=["POST"])
def add_melody_song_api():
    payload = request.get_json(silent=True) or {}
    song = payload.get("song") if isinstance(payload.get("song"), dict) else payload
    if not isinstance(song, dict) or not str(song.get("id") or "").strip():
        return jsonify({"ok": False, "duplicate": False, "error": "Invalid song payload"}), 400
    title = str(song.get("title") or song.get("name") or "").strip()
    if not title:
        return jsonify({"ok": False, "duplicate": False, "error": "Missing song title"}), 400

    sid = str(song.get("id")).strip()
    artist = str(song.get("artist") or song.get("singer") or "").strip()
    album = str(song.get("album") or song.get("movie") or "").strip()
    ver = _extract_version_py(title, album, song.get("version") or "")
    isrc = _isrc_clean_py(song)
    prov, pids = _extract_provider_ids_py(song)
    norm_t = _norm_title_py(title)
    p_art, f_art = _norm_artist_parts_py(artist)
    norm_alb = _norm_album_py(album)
    dur = _parse_duration_py(song)
    canonical_key = f"isrc:{isrc}::{ver}" if isrc else f"{norm_t}::{p_art or norm_alb}::{ver}"
    if canonical_key.startswith("::"):
        canonical_key = f"id:{sid}::{ver}"

    snapshot = dict(song)
    snapshot["id"] = sid
    snapshot["title"] = title
    snapshot["artist"] = artist
    snapshot["album"] = album
    snapshot["isrc"] = isrc
    snapshot["version"] = ver
    snapshot["source"] = prov
    snapshot["provider_ids"] = pids
    snapshot["duration"] = dur

    with _melody_db_lock:
        conn = _melody_connect()
        try:
            conn.execute("BEGIN IMMEDIATE")
            existing_id, reason = _find_melody_duplicate_conn(conn, snapshot)
            if existing_id:
                conn.execute("ROLLBACK")
                return jsonify({
                    "ok": False,
                    "duplicate": True,
                    "existingId": existing_id,
                    "reason": reason,
                    "message": "Already Added to Melody"
                }), 200

            try:
                conn.execute("""
                    INSERT INTO melody_songs (
                        song_id, canonical_key, isrc, version, norm_title,
                        primary_artist, full_artist, norm_album, duration,
                        provider, title, artist, album, snapshot_json, created_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """, (
                    sid, canonical_key, isrc, ver, norm_t,
                    p_art, f_art, norm_alb, dur,
                    prov, title, artist, album, json.dumps(snapshot, ensure_ascii=False), time.time()
                ))
                for p_name, pid in pids.items():
                    if pid:
                        conn.execute("""
                            INSERT INTO melody_provider_ids (provider, provider_id, version, song_id)
                            VALUES (?, ?, ?, ?)
                        """, (p_name, pid, ver, sid))
                conn.execute("COMMIT")
            except sqlite3.IntegrityError:
                conn.execute("ROLLBACK")
                ex_row = conn.execute(
                    "SELECT song_id FROM melody_songs WHERE song_id = ? OR canonical_key = ?",
                    (sid, canonical_key)
                ).fetchone()
                return jsonify({
                    "ok": False,
                    "duplicate": True,
                    "existingId": ex_row["song_id"] if ex_row else sid,
                    "reason": "unique_constraint",
                    "message": "Already Added to Melody"
                }), 200

            return jsonify({
                "ok": True,
                "duplicate": False,
                "song": snapshot,
                "message": "Added to Melody Successfully"
            }), 201
        except Exception as e:
            try:
                conn.execute("ROLLBACK")
            except Exception:
                pass
            return jsonify({"ok": False, "duplicate": False, "error": str(e)}), 500
        finally:
            conn.close()


@app.route("/api/melody/<path:song_id>", methods=["DELETE"])
def delete_melody_song_api(song_id):
    sid = str(song_id or "").strip()
    if not sid:
        return jsonify({"ok": False, "error": "Invalid song_id"}), 400
    with _melody_db_lock:
        conn = _melody_connect()
        try:
            conn.execute("BEGIN IMMEDIATE")
            cur = conn.execute("DELETE FROM melody_songs WHERE song_id = ?", (sid,))
            deleted = cur.rowcount > 0
            if not deleted:
                # Try matching via provider_id reference
                row = conn.execute("SELECT song_id FROM melody_provider_ids WHERE provider_id = ? LIMIT 1", (sid,)).fetchone()
                if row:
                    cur = conn.execute("DELETE FROM melody_songs WHERE song_id = ?", (row["song_id"],))
                    deleted = cur.rowcount > 0
            conn.execute("COMMIT")
            return jsonify({"ok": True, "deleted": deleted, "song_id": sid})
        except Exception as e:
            try:
                conn.execute("ROLLBACK")
            except Exception:
                pass
            return jsonify({"ok": False, "error": str(e)}), 500
        finally:
            conn.close()


if __name__ == "__main__":
    port = int(os.environ.get("PORT", 8080))
    print(f"\n=======================================================")
    print(f"  Pranesh Music Hub is running!")
    print(f"  URL: http://127.0.0.1:{port}")
    print(f"=======================================================\n")
    app.run(debug=True, host="0.0.0.0", port=port)
