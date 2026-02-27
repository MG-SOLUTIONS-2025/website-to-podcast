"""
website-to-audio backend — FastAPI entry point.

Deployed to GCP Cloud Run. Handles:
  - POST /upload  — Accept MP3 + metadata, write to GCS, update RSS
  - GET  /feed    — Return feed URL
  - GET  /feed/xml — Feed metadata
  - GET  /spotify/status — Spotify integration status
"""

import os

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from .routers import feed, spotify, upload

app = FastAPI(
    title="Website to Audio API",
    version="0.1.0",
    description="Convert web articles to podcast audio via NeuPhonic TTS",
)

# Allow requests from the Chrome extension (chrome-extension:// origin)
# and any explicitly configured frontend origin.
ALLOWED_ORIGINS = os.environ.get(
    "ALLOWED_ORIGINS",
    "chrome-extension://*",
).split(",")

app.add_middleware(
    CORSMiddleware,
    allow_origins=ALLOWED_ORIGINS,
    allow_origin_regex=r"chrome-extension://.*",
    allow_credentials=False,
    allow_methods=["GET", "POST"],
    allow_headers=["*"],
)

app.include_router(upload.router)
app.include_router(feed.router)
app.include_router(spotify.router)


@app.get("/health")
async def health() -> dict:
    return {"status": "ok"}
