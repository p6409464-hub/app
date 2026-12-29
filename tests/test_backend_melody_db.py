import concurrent.futures
import os
import sys
import tempfile

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
import app as music_app


def run():
    tmp_db = tempfile.NamedTemporaryFile(suffix=".db", delete=False)
    tmp_db.close()
    orig_db = music_app.MELODY_DB_PATH
    music_app.MELODY_DB_PATH = tmp_db.name
    music_app._init_melody_db()

    try:
        jio_song = {
            "id": "saavn_test_001",
            "title": "Ammadi Vaalanu",
            "artist": "Anirudh Ravichander",
            "album": "Single",
            "duration": 215,
            "source": "jiosaavn",
            "isrc": "INS182699901",
        }
        sp_song = {
            "id": "sp_test_002",
            "title": 'Ammadi Vaalanu (From "Single")',
            "artist": "Anirudh Ravichander",
            "album": "Single (Original Motion Picture Soundtrack)",
            "duration": 216,
            "source": "spotify",
            "isrc": "INS182699901",
        }
        yt_song = {
            "id": "yt_test_003",
            "title": "Ammadi Vaalanu (Official Lyrical Video) | Movie",
            "artist": "Anirudh Ravichander - Topic",
            "album": "Single",
            "duration": 214,
            "source": "youtube",
        }
        remix_song = {
            "id": "saavn_test_remix",
            "title": "Ammadi Vaalanu (Remix)",
            "artist": "Anirudh Ravichander",
            "album": "Single",
            "duration": 215,
            "source": "jiosaavn",
        }

        def post_song(payload):
            with music_app.app.test_client() as client:
                r = client.post("/api/melody", json={"song": payload})
                return r.status_code, r.get_json()

        # 1. Fire 9 simultaneous concurrent requests (3x JioSaavn, 3x Spotify, 3x YouTube)
        batch = [jio_song, sp_song, yt_song] * 3
        with concurrent.futures.ThreadPoolExecutor(max_workers=9) as ex:
            results = list(ex.map(post_song, batch))

        added = [res for code, res in results if res.get("ok") is True and res.get("duplicate") is False]
        dups = [res for code, res in results if res.get("duplicate") is True]
        assert len(added) == 1, f"Expected exactly 1 concurrent insert, got {len(added)}: {results}"
        assert len(dups) == 8, f"Expected 8 duplicate blocks, got {len(dups)}"
        print("[PASS] Backend Test 1: 9 simultaneous cross-provider requests inserted strictly 1 Melody row")

        # 2. Remix kept strictly separate
        code, r_remix = post_song(remix_song)
        assert code == 201 and r_remix["ok"] is True, f"Remix must insert separately: {r_remix}"
        with music_app.app.test_client() as client:
            listing = client.get("/api/melody").get_json()
            assert listing["count"] == 2, f"Expected 2 rows (original + remix), got {listing['count']}"
        print("[PASS] Backend Test 2: Remix version stored separately (2 total rows)")

        # 3. Delete by provider ID / primary ID removes cleanly
        with music_app.app.test_client() as client:
            first_id = listing["songs"][0]["id"]
            del_res = client.delete(f"/api/melody/{first_id}").get_json()
            assert del_res["ok"] is True and del_res["deleted"] is True
            after = client.get("/api/melody").get_json()
            assert after["count"] == 1
        print("[PASS] Backend Test 3: DELETE /api/melody/<id> removed entry cleanly (1 remaining)")

        print("\nALL 3 FLASK SQLITE BACKEND MELODY TESTS PASSED!")
    finally:
        music_app.MELODY_DB_PATH = orig_db
        for ext in ("", "-wal", "-shm"):
            p = tmp_db.name + ext
            if os.path.exists(p):
                try:
                    os.remove(p)
                except OSError:
                    pass


if __name__ == "__main__":
    run()
