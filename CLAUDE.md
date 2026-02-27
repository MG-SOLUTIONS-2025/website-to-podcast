# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

`website-to-audio` converts long-form web articles into podcast-quality audio files, delivered via a private RSS feed that syncs to Apple Podcasts, Spotify, and any podcast app.

**Architecture:**
- `extension/` — MV3 browser extension (TypeScript + Vite + `@crxjs/vite-plugin`)
- `backend/`   — FastAPI backend deployed on GCP Cloud Run
- `scripts/`   — Utility scripts (ONNX export, etc.)

## Commands

```bash
# Run root placeholder
uv run main.py

# Run backend locally
cd backend && uv run uvicorn backend.main:app --reload --port 8000

# Export GLiNER2 ONNX weights (one-time, requires optimum + torch)
uv run scripts/export_gliner2_onnx.py

# Lint and format (Python)
uv run ruff check .
uv run ruff check --fix .
uv run ruff format .

# Build extension
cd extension && npm install && npm run build

# Dev mode extension (watches for changes)
cd extension && npm run dev
```

## Extension

- **Build tool**: Vite + `@crxjs/vite-plugin` (handles MV3 service worker registration)
- **Entry points**: `manifest.json` is the source of truth; Vite reads it directly
- **Load in Chrome**: `chrome://extensions` → Developer mode → Load unpacked → select `extension/dist/`
- **Key constraint**: No remotely hosted JS/WASM — everything must be bundled at build time (MV3 CSP)
- **State persistence**: All job state in `chrome.storage.session` (survives SW sleep/wake)
- **API keys**: Stored in `chrome.storage.local` only — never bundled

## Backend

- **Framework**: FastAPI + uvicorn
- **Deployment**: GCP Cloud Run (`backend/cloudbuild.yaml`)
- **Storage**: Google Cloud Storage — audio at `gs://{bucket}/episodes/*.mp3`, feed at `gs://{bucket}/feed.xml`
- **Required env vars**:
  - `GCS_BUCKET_NAME` — GCS bucket name
  - `FEED_TITLE` — Podcast title (optional, has default)
  - `FEED_AUTHOR` — Podcast author (optional)
- **Bucket setup**: `episodes/` blobs are private; `feed.xml` is public-read

## Architecture Notes

- All NLP inference (GLiNER2) runs locally in the extension via ONNX/WASM — no server round-trip
- TTS is handled by NeuPhonic API (BYOK — user provides their own key)
- MP3 encoding happens in the service worker via `lamejs` — no server round-trip
- The backend only handles: GCS upload, RSS feed management
- Episode GUID: `sha256(article_url + timestamp)[:16]`

## Add/remove dependencies

```bash
# Backend Python deps
cd backend && uv add <package>
cd backend && uv remove <package>

# Extension npm deps
cd extension && npm install <package>
```
