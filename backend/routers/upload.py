"""
Audio upload router.

Accepts multipart/form-data with:
  - audio: MP3 blob
  - metadata: JSON string conforming to EpisodeMetadata

Writes the MP3 to GCS at gs://{bucket}/episodes/{guid}.mp3
and triggers an RSS feed update.
Returns the public GCS audio URL and updated feed URL.
"""

import hashlib
import json
import os
from datetime import UTC, datetime

from fastapi import APIRouter, File, Form, HTTPException, UploadFile
from google.api_core import exceptions as gcs_exceptions
from google.cloud import storage as gcs

from ..models.episode import Episode, EpisodeMetadata
from .feed import append_episode_to_feed

router = APIRouter(prefix="/upload", tags=["upload"])

BUCKET_NAME = os.environ.get("GCS_BUCKET_NAME", "")
MAX_MP3_BYTES = 50 * 1024 * 1024  # 50 MB


def _make_guid(article_url: str) -> str:
    ts = datetime.now(UTC).isoformat()
    raw = f"{article_url}{ts}"
    return hashlib.sha256(raw.encode()).hexdigest()[:16]


@router.post("")
async def upload_episode(
    audio: UploadFile = File(..., description="MP3 audio file"),
    metadata: str = Form(..., description="JSON-encoded EpisodeMetadata"),
) -> dict:
    if not BUCKET_NAME:
        raise HTTPException(status_code=500, detail="GCS_BUCKET_NAME env var not set")

    # Parse and validate metadata
    try:
        meta = EpisodeMetadata(**json.loads(metadata))
    except Exception as exc:
        raise HTTPException(status_code=422, detail=f"Invalid metadata: {exc}") from exc

    content = await audio.read()

    if len(content) > MAX_MP3_BYTES:
        raise HTTPException(status_code=413, detail="Audio file exceeds 50MB limit")

    if len(content) < 1000:
        raise HTTPException(status_code=400, detail="Audio file too small")

    guid = _make_guid(meta.url)
    blob_name = f"episodes/{guid}.mp3"

    # Upload to GCS
    try:
        client = gcs.Client()
        bucket = client.bucket(BUCKET_NAME)
        blob = bucket.blob(blob_name)
        blob.content_type = "audio/mpeg"
        blob.upload_from_string(content)
    except gcs_exceptions.GoogleAPIError as exc:
        raise HTTPException(status_code=502, detail=f"GCS error: {exc}") from exc

    audio_url = f"https://storage.googleapis.com/{BUCKET_NAME}/{blob_name}"

    episode = Episode(
        guid=guid,
        title=meta.title,
        description=f"Article by {meta.byline}" if meta.byline else meta.title,
        audio_url=audio_url,
        article_url=meta.url or "",
        author=meta.byline or "Unknown",
        category=meta.category,
        duration_seconds=meta.duration_seconds,
        pub_date=datetime.now(UTC),
        file_size_bytes=len(content),
    )

    feed_url = await append_episode_to_feed(episode)

    return {
        "guid": guid,
        "audio_url": audio_url,
        "feed_url": feed_url,
    }
