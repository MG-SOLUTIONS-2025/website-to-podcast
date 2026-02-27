# website-to-podcast

Convert long-form web articles into podcast-quality MP3s and sync them to a private RSS feed that works in Apple Podcasts, Overcast, Pocket Casts, and any RSS-capable app.

```
Article page → [Extension] → NeuPhonic TTS → lamejs MP3 → [Backend] → GCS → RSS feed
                                ↑ ONNX/WASM NER (local, no server)
```

---

## How it works

1. Click the extension icon on any article page → **Convert Page to Audio**
2. The service worker extracts text (Readability.js), chunks it, runs GLiNER2 NER locally to tag the episode category, calls NeuPhonic TTS in streaming chunks, encodes PCM → MP3 in-browser via lamejs, then POSTs the MP3 to the backend
3. The backend writes the MP3 to GCS and prepends a new `<item>` to the RSS feed XML atomically
4. The feed URL appears in the extension popup → copy into any podcast app

**No audio ever touches a server during encoding.** Only the final MP3 is uploaded.

---

## Prerequisites

| Tool | Purpose |
|---|---|
| Node ≥ 20 | Build extension |
| `uv` | Python dependency management |
| Google Cloud SDK (`gcloud`) | Backend deployment |
| GCS bucket | Audio + feed storage |
| [NeuPhonic](https://neuphonic.com) API key | TTS (BYOK) |

---

## Local development

### 1 — Backend

```bash
# From repo root
cd backend
GCS_BUCKET_NAME=my-bucket uv run uvicorn backend.main:app --reload --port 8000
```

`/health` → `{"status":"ok"}` confirms it's up.

> **GCS auth in local dev:** `gcloud auth application-default login` sets up credentials that the GCS client picks up automatically. No service account JSON needed locally.

### 2 — Extension (load unpacked)

```bash
cd extension
npm install
npm run build        # outputs to extension/dist/
```

Then in Chrome:

1. Navigate to `chrome://extensions`
2. Enable **Developer mode** (top-right toggle)
3. Click **Load unpacked** → select `extension/dist/`
4. Open any article page → click the extension icon

For live reloading during development:

```bash
npm run dev   # watches src/, rebuilds on save
```

After each rebuild, click the refresh icon on the extension card in `chrome://extensions` (service workers don't hot-reload automatically in Chrome).

### 3 — Point the extension at your local backend

In the extension popup → **Settings** tab:
- **Backend URL**: `http://localhost:8000`
- **NeuPhonic API Key**: your key from the NeuPhonic dashboard

Settings are saved to `chrome.storage.local` (never bundled, never synced).

---

## GCP deployment (backend)

### One-time setup

```bash
# Create Artifact Registry repo
gcloud artifacts repositories create website-to-audio \
  --repository-format=docker \
  --location=us-central1

# Create GCS bucket
gsutil mb -l us-central1 gs://YOUR_BUCKET_NAME

# Make feed.xml public (episodes stay private by signed URL or direct GCS URL)
# The backend calls blob.make_public() on feed.xml automatically on each write.

# Connect Cloud Build trigger to this repo (GitHub → Cloud Build → triggers)
```

### Deploy

```bash
gcloud builds submit \
  --config backend/cloudbuild.yaml \
  --substitutions _GCS_BUCKET_NAME=YOUR_BUCKET_NAME
```

The build pipeline: Docker build → Artifact Registry → Cloud Run (`us-central1`, min 0 instances, 512 MB RAM, 300 s timeout).

Required env vars on Cloud Run (set via `--set-env-vars` or Cloud Run console):

| Variable | Description |
|---|---|
| `GCS_BUCKET_NAME` | GCS bucket name (required) |
| `FEED_TITLE` | Podcast title shown in apps (optional) |
| `FEED_AUTHOR` | Author name in feed (optional) |
| `ALLOWED_ORIGINS` | Comma-separated allowed CORS origins (optional; `chrome-extension://*` is always allowed via regex) |

---

## Chrome Web Store — publishing

### Package the extension

```bash
cd extension
npm run build
# Zip the dist/ directory — that's your submission artifact
zip -r ../website-to-audio-extension.zip dist/
```

### Store listing requirements

| Item | Notes |
|---|---|
| **Manifest V3** | Already using MV3 — required since Jan 2023 |
| **Icons** | Replace placeholder PNGs in `extension/icons/` with real artwork (16, 32, 48, 128 px) before submission |
| **Privacy policy** | Required because the extension reads page content. Host a simple policy page and link it in the listing |
| **Permissions justification** | `activeTab` + `tabs` + `storage` + `scripting` — each requires a written justification during submission |
| **Single-purpose description** | CWS policy: describe exactly one thing the extension does |
| **Screenshots** | At least 1 screenshot (1280×800 or 640×400) of the popup in action |

### Submission

1. Pay the one-time **$5 developer registration fee** at [chrome.google.com/webstore/devconsole](https://chrome.google.com/webstore/devconsole)
2. Upload the ZIP → fill in store listing → submit for review
3. Review typically takes **1–3 business days** for new extensions; subsequent updates are faster

### Permissions review tips

The extension requests `host_permissions: <all_urls>` (needed for content script injection on any article). Google's reviewers scrutinize this. In your justification:
- Explain it's needed to extract article text from any domain
- Note no data is sent to third parties except: NeuPhonic TTS API (audio synthesis, user's own key) and the user-configured backend URL

---

## Project structure

```
extension/
  manifest.json           MV3 manifest (source of truth for @crxjs/vite-plugin)
  vite.config.ts
  src/
    background/index.ts   Service worker — full conversion pipeline
    content/
      extractor.ts        Readability.js extraction + Wayback Machine fallback
      paywall.ts          Soft paywall bypass (document_start)
    popup/
      popup.html          Extension UI (3 tabs: Convert / Feed / Settings)
      popup.ts            Popup controller
    utils/
      chunker.ts          200–400 char sentence-boundary chunker
      ner.ts              GLiNER2 NER → category heuristic (ONNX/WASM, local)
      storage.ts          chrome.storage wrappers (settings: local, job: session)

backend/
  main.py                 FastAPI app + CORS
  routers/
    upload.py             POST /upload — GCS write + episode creation
    feed.py               GET /feed, GET /feed/xml — RSS management
    spotify.py            Placeholder (Spotify Partner API not yet approved)
  models/episode.py       Pydantic Episode + EpisodeMetadata
  Dockerfile              python:3.13-slim + uv
  cloudbuild.yaml         Cloud Build → Artifact Registry → Cloud Run

scripts/
  export_gliner2_onnx.py  One-time GLiNER2 → ONNX export (optional)
```

---

## Known limitations / next steps

- **Spotify**: requires Spotify Partner API approval. The `/spotify` router is a placeholder.
- **GLiNER2 first run**: ~400 MB model download on first conversion; cached in IndexedDB after that. Show the warning banner in the popup.
- **Signed URLs**: `episodes/*.mp3` blobs are public-read via direct GCS URL. For a private feed, replace with signed URLs (requires backend to generate them at feed-read time).
- **No auth on backend**: the `/upload` endpoint is open. For production, add a pre-shared secret header or Cloud Run IAM.
- **Icons**: placeholder PNGs are solid-colour squares. Replace before CWS submission.
