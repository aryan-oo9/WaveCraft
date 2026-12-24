from __future__ import annotations

import hashlib
from pathlib import Path
from unittest.mock import patch
from uuid import uuid4

import httpx
from fastapi.testclient import TestClient

from app.core.config import get_settings
from app.core.storage import LocalDiskStorage
from app.db.models import Track
from app.db.session import SessionLocal
from app.main import app
from app.services.itunes_metadata import (
    clean_itunes_query,
    download_cover_art,
    is_allowed_apple_cdn_url,
    search_itunes_candidates,
    upscale_artwork_url,
)

client = TestClient(app)


def test_clean_itunes_query_and_upscale() -> None:
    assert (
        clean_itunes_query("Aasa Kooda (From _Think Indie_)", "Sai Abhyankkar - Topic")
        == "Sai Abhyankkar Aasa Kooda"
    )
    assert clean_itunes_query("Jhol (128kbit_Opus).opus", "Maanu VEVO") == "Maanu Jhol"
    assert (
        upscale_artwork_url("http://is1-ssl.mzstatic.com/image/thumb/100x100bb.jpg")
        == "https://is1-ssl.mzstatic.com/image/thumb/600x600bb.jpg"
    )
    assert is_allowed_apple_cdn_url("https://is1-ssl.mzstatic.com/image/thumb/600x600bb.jpg")
    assert not is_allowed_apple_cdn_url("http://is1-ssl.mzstatic.com/image/thumb/600x600bb.jpg")
    assert not is_allowed_apple_cdn_url("https://evil.example.com/600x600bb.jpg")


def test_search_itunes_scoring_prefers_duration_match_and_falls_back_to_us() -> None:
    seen_countries: list[str] = []

    def handler(request: httpx.Request) -> httpx.Response:
        country = request.url.params.get("country", "")
        seen_countries.append(country)
        if country == "IN":
            return httpx.Response(200, json={"resultCount": 0, "results": []})
        return httpx.Response(
            200,
            json={
                "resultCount": 2,
                "results": [
                    {
                        "trackId": 1001,
                        "trackName": "Jhol (Live Extended)",
                        "artistName": "Maanu",
                        "collectionName": "Live Sessions",
                        "releaseDate": "2024-05-01T07:00:00Z",
                        "primaryGenreName": "Indie Pop",
                        "trackExplicitness": "notExplicit",
                        "trackTimeMillis": 320000,  # 320s -> huge mismatch vs 265s
                        "artworkUrl100": "https://is1-ssl.mzstatic.com/image/thumb/100x100bb.jpg",
                    },
                    {
                        "trackId": 1002,
                        "trackName": "Jhol",
                        "artistName": "Maanu & Annural Khalid",
                        "collectionName": "Jhol - Single",
                        "releaseDate": "2024-06-14T07:00:00Z",
                        "primaryGenreName": "Pop",
                        "trackExplicitness": "explicit",
                        "trackTimeMillis": 265200,  # 265.2s -> exact match
                        "artworkUrl100": "https://is1-ssl.mzstatic.com/image/thumb/100x100bb.jpg",
                    },
                ],
            },
        )

    mock_client = httpx.Client(transport=httpx.MockTransport(handler))
    candidates = search_itunes_candidates(
        "Maanu Jhol",
        ref_title="Jhol",
        ref_artist="Maanu",
        duration_sec=265.0,
        http_client=mock_client,
    )
    assert seen_countries == ["IN", "US"]
    assert len(candidates) == 2
    assert candidates[0]["itunes_track_id"] == 1002
    assert candidates[0]["year"] == "2024"
    assert candidates[0]["explicit"] is True
    assert candidates[0]["artwork_url"].endswith("600x600bb.jpg")
    assert candidates[0]["score"] > candidates[1]["score"]


def test_search_itunes_http_error_and_download_cover_art(tmp_path: Path) -> None:
    def failing_handler(_: httpx.Request) -> httpx.Response:
        raise httpx.ReadTimeout("timeout")

    mock_fail = httpx.Client(transport=httpx.MockTransport(failing_handler))
    assert search_itunes_candidates("Jhol", http_client=mock_fail) == []

    # Valid Apple CDN image download
    dest = tmp_path / "cover.jpg"

    def img_handler(_: httpx.Request) -> httpx.Response:
        return httpx.Response(
            200,
            headers={"content-type": "image/jpeg"},
            content=b"\xff\xd8\xff\xe0fake-jpeg-bytes",
        )

    mock_img = httpx.Client(transport=httpx.MockTransport(img_handler))
    assert download_cover_art(
        "https://is1-ssl.mzstatic.com/image/thumb/600x600bb.jpg",
        dest,
        http_client=mock_img,
    )
    assert dest.read_bytes().startswith(b"\xff\xd8\xff\xe0")
    # Non-mzstatic URL rejected
    assert not download_cover_art("https://example.com/cover.jpg", dest, http_client=mock_img)


def test_itunes_candidates_and_enrich_endpoints(tmp_path: Path) -> None:
    track_id = uuid4()
    with SessionLocal() as db:
        track = Track(
            id=track_id,
            title="Jhol (128kbit_Opus)",
            artist="Unknown artist",
            file_key=f"tracks/{track_id}/original.opus",
            file_size_bytes=1024,
            content_hash=hashlib.sha256(f"itunes-{track_id}".encode()).hexdigest(),
            status="ready",
            stems_cached=False,
            song_dna={"bpm": 156.0, "duration_sec": 265.0, "metadata": {}},
        )
        db.add(track)
        db.commit()

    fake_candidate = {
        "itunes_track_id": 9991,
        "title": "Jhol",
        "artist": "Maanu & Annural Khalid",
        "album": "Jhol - Single",
        "year": "2024",
        "genre": "Pop",
        "explicit": False,
        "duration_sec": 265.2,
        "artwork_url": "https://is1-ssl.mzstatic.com/image/thumb/600x600bb.jpg",
        "score": 96.0,
    }

    try:
        with patch(
            "app.api.routes.tracks.search_itunes_candidates",
            return_value=[fake_candidate],
        ):
            r_cand = client.get(f"/api/tracks/{track_id}/itunes-candidates")
            assert r_cand.status_code == 200
            assert r_cand.json()["candidates"][0]["itunes_track_id"] == 9991

        def fake_dl(url: str, dest: Path, **_kwargs) -> bool:
            dest.parent.mkdir(parents=True, exist_ok=True)
            dest.write_bytes(b"\xff\xd8\xff\xe0jpeg")
            return True

        storage_dir = tmp_path / "storage"
        app.dependency_overrides[get_settings] = lambda: get_settings().model_copy(
            update={"storage_root": str(storage_dir)}
        )
        try:
            with (
                patch(
                    "app.services.itunes_metadata.search_itunes_candidates",
                    return_value=[fake_candidate],
                ),
                patch("app.services.itunes_metadata.download_cover_art", side_effect=fake_dl),
            ):
                r_enrich = client.post(
                    f"/api/tracks/{track_id}/enrich",
                    json={"force": True, "itunes_track_id": 9991},
                )
                assert r_enrich.status_code == 200
                body = r_enrich.json()
                assert body["matched"] is True
                assert body["track"]["title"] == "Jhol"
                assert body["track"]["artist"] == "Maanu & Annural Khalid"
                meta = body["track"]["song_dna"]["metadata"]
                assert meta["album"] == "Jhol - Single"
                assert meta["year"] == "2024"
                assert meta["metadata_source"] == "itunes"
                assert meta["has_cover"] is True
                assert LocalDiskStorage(storage_dir).exists(meta["cover_storage_key"])
        finally:
            app.dependency_overrides.clear()
    finally:
        with SessionLocal() as db:
            tr = db.get(Track, track_id)
            if tr is not None:
                db.delete(tr)
                db.commit()
