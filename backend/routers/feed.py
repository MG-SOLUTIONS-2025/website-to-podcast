"""
RSS feed router.

Manages a podcast-compatible RSS 2.0 feed with iTunes namespace extensions.
Feed is stored as feed.xml in the GCS bucket (public-read).
Each new episode is prepended to the feed atomically.
"""

import os
from datetime import UTC
from email.utils import format_datetime
from xml.etree import ElementTree as ET

from fastapi import APIRouter, HTTPException
from google.api_core import exceptions as gcs_exceptions
from google.cloud import storage as gcs

from ..models.episode import Episode

router = APIRouter(prefix="/feed", tags=["feed"])

BUCKET_NAME = os.environ.get("GCS_BUCKET_NAME", "")
FEED_TITLE = os.environ.get("FEED_TITLE", "My Website to Audio Feed")
FEED_DESCRIPTION = os.environ.get("FEED_DESCRIPTION", "Articles converted to audio")
FEED_AUTHOR = os.environ.get("FEED_AUTHOR", "Website to Audio")

_ITUNES_NS = "http://www.itunes.com/dtds/podcast-1.0.dtd"

ET.register_namespace("itunes", _ITUNES_NS)


def _feed_url() -> str:
    return f"https://storage.googleapis.com/{BUCKET_NAME}/feed.xml"


def _build_empty_feed() -> ET.Element:
    rss = ET.Element("rss", version="2.0", attrib={
        "xmlns:itunes": _ITUNES_NS,
    })
    channel = ET.SubElement(rss, "channel")
    ET.SubElement(channel, "title").text = FEED_TITLE
    ET.SubElement(channel, "description").text = FEED_DESCRIPTION
    ET.SubElement(channel, "link").text = _feed_url()
    ET.SubElement(channel, "language").text = "en-us"
    ET.SubElement(channel, f"{{{_ITUNES_NS}}}explicit").text = "no"
    ET.SubElement(channel, f"{{{_ITUNES_NS}}}author").text = FEED_AUTHOR
    ET.SubElement(channel, f"{{{_ITUNES_NS}}}type").text = "episodic"
    return rss


def _episode_to_item(episode: Episode) -> ET.Element:
    item = ET.Element("item")
    ET.SubElement(item, "title").text = episode.title
    ET.SubElement(item, "description").text = episode.description
    ET.SubElement(item, "guid", isPermaLink="false").text = episode.guid
    ET.SubElement(item, "pubDate").text = format_datetime(
        episode.pub_date.astimezone(UTC)
    )
    ET.SubElement(
        item,
        "enclosure",
        url=episode.audio_url,
        length=str(episode.file_size_bytes),
        type="audio/mpeg",
    )
    ET.SubElement(item, f"{{{_ITUNES_NS}}}duration").text = str(episode.duration_seconds)
    ET.SubElement(item, f"{{{_ITUNES_NS}}}author").text = episode.author
    if episode.category != "general":
        ET.SubElement(item, f"{{{_ITUNES_NS}}}keywords").text = episode.category
    if episode.article_url:
        ET.SubElement(item, "link").text = episode.article_url
    return item


def _load_feed_xml(blob: gcs.Blob) -> ET.Element:
    try:
        if not blob.exists():
            return _build_empty_feed()
        xml_bytes = blob.download_as_bytes()
        return ET.fromstring(xml_bytes.decode("utf-8"))
    except gcs_exceptions.GoogleAPIError as exc:
        raise HTTPException(status_code=502, detail=f"GCS error: {exc}") from exc


def _save_feed_xml(blob: gcs.Blob, root: ET.Element, generation: int) -> None:
    xml_str = ET.tostring(root, encoding="unicode", xml_declaration=False)
    xml_bytes = f'<?xml version="1.0" encoding="UTF-8"?>\n{xml_str}'.encode()
    blob.content_type = "application/rss+xml; charset=utf-8"
    blob.cache_control = "public, max-age=60"
    try:
        blob.upload_from_string(xml_bytes, if_generation_match=generation)
        blob.make_public()
    except gcs_exceptions.GoogleAPIError as exc:
        raise HTTPException(status_code=502, detail=f"GCS error: {exc}") from exc


async def append_episode_to_feed(episode: Episode) -> str:
    """Add a new episode to the RSS feed and return the feed URL."""
    if not BUCKET_NAME:
        raise HTTPException(status_code=500, detail="GCS_BUCKET_NAME env var not set")

    try:
        client = gcs.Client()
    except gcs_exceptions.GoogleAPIError as exc:
        raise HTTPException(status_code=502, detail=f"GCS error: {exc}") from exc

    bucket = client.bucket(BUCKET_NAME)

    for attempt in range(2):
        blob = bucket.blob("feed.xml")
        try:
            blob.reload() if blob.exists() else None
        except gcs_exceptions.GoogleAPIError:
            pass
        generation = blob.generation if blob.generation is not None else 0

        root = _load_feed_xml(blob)
        channel = root.find("channel")
        if channel is None:
            root = _build_empty_feed()
            channel = root.find("channel")

        # Prepend new item (newest first)
        item = _episode_to_item(episode)
        existing_items = channel.findall("item")  # type: ignore[union-attr]
        if existing_items:
            first_item_index = list(channel).index(existing_items[0])  # type: ignore[union-attr]
            channel.insert(first_item_index, item)  # type: ignore[union-attr]
        else:
            channel.append(item)  # type: ignore[union-attr]

        try:
            _save_feed_xml(blob, root, generation)
            return _feed_url()
        except HTTPException as exc:
            if exc.status_code == 502 and attempt == 0:
                # Likely a PreconditionFailed (concurrent write) — retry once
                continue
            raise

    return _feed_url()


@router.get("")
async def get_feed() -> dict:
    return {"feed_url": _feed_url()}


@router.get("/xml")
async def get_feed_xml() -> dict:
    """Return feed metadata (redirect to GCS for actual XML)."""
    if not BUCKET_NAME:
        raise HTTPException(status_code=500, detail="GCS_BUCKET_NAME env var not set")

    try:
        client = gcs.Client()
        bucket = client.bucket(BUCKET_NAME)
        blob = bucket.blob("feed.xml")
        exists = blob.exists()
    except gcs_exceptions.GoogleAPIError as exc:
        raise HTTPException(status_code=502, detail=f"GCS error: {exc}") from exc

    return {
        "exists": exists,
        "url": _feed_url(),
    }
