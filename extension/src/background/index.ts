/**
 * MV3 Service Worker — orchestration hub.
 *
 * Message flow:
 *   popup → START_CONVERSION → [extract from tab OR use manual text]
 *         → chunkText → analyzeText (NER) → synthesizeChunks (NeuPhonic)
 *         → encodeToMp3 (lamejs) → uploadEpisode (backend)
 *         → status messages back to popup
 *
 * All mutable state is persisted to chrome.storage.session before every
 * async boundary so the SW can resume after being killed by the browser.
 */

// @ts-expect-error lamejs has no types
import lamejs from "lamejs";
import { chunkText } from "../utils/chunker.js";
import { analyzeText } from "../utils/ner.js";
import { getSettings, setJobState } from "../utils/storage.js";
import type { ExtractedArticle } from "../content/extractor.js";

// ── Types ────────────────────────────────────────────────────────────────────

interface StartConversionMessage {
  type: "START_CONVERSION";
  source: "page" | "manual";
  text?: string;
}

interface ExtractionResponse {
  success: boolean;
  article?: ExtractedArticle;
  fallbackUrl?: string | null;
}

// ── Helpers ──────────────────────────────────────────────────────────────────

function broadcast(msg: Record<string, unknown>): void {
  chrome.runtime.sendMessage(msg).catch(() => {
    // Popup may be closed — that's fine
  });
}

function updateStatus(
  status: string,
  extra: Record<string, unknown> = {}
): void {
  broadcast({ type: "STATUS_UPDATE", status, ...extra });
}

async function getActiveTabId(): Promise<number | null> {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return tab?.id ?? null;
}

// ── DOM Extraction ───────────────────────────────────────────────────────────

async function extractFromTab(tabId: number): Promise<ExtractedArticle | null> {
  return new Promise((resolve) => {
    chrome.tabs.sendMessage(tabId, { type: "EXTRACT_ARTICLE" }, (response: ExtractionResponse) => {
      if (chrome.runtime.lastError) {
        resolve(null);
        return;
      }
      resolve(response?.article ?? null);
    });
  });
}

// ── NeuPhonic TTS ────────────────────────────────────────────────────────────

/**
 * Synthesize a single text chunk via NeuPhonic SSE endpoint.
 * Returns raw PCM samples (Float32Array).
 */
async function synthesizeChunk(
  text: string,
  apiKey: string
): Promise<Float32Array> {
  const response = await fetch("https://api.neuphonic.com/speak/en", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${apiKey}`,
      Accept: "text/event-stream",
    },
    body: JSON.stringify({
      text,
      voice: "default",
      sample_rate: 22050,
    }),
  });

  if (!response.ok) {
    throw new Error(`NeuPhonic error ${response.status}: ${await response.text()}`);
  }

  const reader = response.body!.getReader();
  const decoder = new TextDecoder();
  const pcmChunks: Float32Array[] = [];

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;

    const text = decoder.decode(value, { stream: true });
    const lines = text.split("\n");
    for (const line of lines) {
      if (!line.startsWith("data: ")) continue;
      const payload = line.slice(6).trim();
      if (payload === "[DONE]") break;
      try {
        const json = JSON.parse(payload) as { audio?: number[] };
        if (json.audio) {
          pcmChunks.push(new Float32Array(json.audio));
        }
      } catch {
        // Ignore malformed SSE lines
      }
    }
  }

  if (pcmChunks.length === 0) return new Float32Array(0);

  const totalLength = pcmChunks.reduce((sum, c) => sum + c.length, 0);
  const merged = new Float32Array(totalLength);
  let offset = 0;
  for (const chunk of pcmChunks) {
    merged.set(chunk, offset);
    offset += chunk.length;
  }
  return merged;
}

// ── MP3 Encoding ─────────────────────────────────────────────────────────────

function encodePcmToMp3(pcm: Float32Array, sampleRate = 22050): Uint8Array {
  const mp3Encoder = new lamejs.Mp3Encoder(1, sampleRate, 128);
  const BLOCK = 1152;
  const mp3Parts: Int8Array[] = [];

  // lamejs expects Int16 samples
  const samples = new Int16Array(pcm.length);
  for (let i = 0; i < pcm.length; i++) {
    samples[i] = Math.max(-32768, Math.min(32767, pcm[i] * 32767));
  }

  for (let i = 0; i < samples.length; i += BLOCK) {
    const chunk = samples.subarray(i, i + BLOCK);
    const encoded = mp3Encoder.encodeBuffer(chunk);
    if (encoded.length > 0) mp3Parts.push(encoded);
  }

  const flushed = mp3Encoder.flush();
  if (flushed.length > 0) mp3Parts.push(flushed);

  const totalSize = mp3Parts.reduce((s, p) => s + p.length, 0);
  const result = new Uint8Array(totalSize);
  let offset = 0;
  for (const part of mp3Parts) {
    result.set(new Uint8Array(part.buffer, part.byteOffset, part.byteLength), offset);
    offset += part.length;
  }
  return result;
}

// ── Upload to Backend ─────────────────────────────────────────────────────────

async function uploadEpisode(
  mp3: Uint8Array,
  metadata: {
    title: string;
    byline: string;
    url: string;
    category: string;
    duration_seconds: number;
  },
  backendUrl: string
): Promise<string> {
  const form = new FormData();
  form.append("audio", new Blob([mp3 as BlobPart], { type: "audio/mpeg" }), "episode.mp3");
  form.append("metadata", JSON.stringify(metadata));

  const response = await fetch(`${backendUrl}/upload`, {
    method: "POST",
    body: form,
  });

  if (!response.ok) {
    throw new Error(`Upload failed ${response.status}: ${await response.text()}`);
  }

  const data = (await response.json()) as { feed_url: string };
  return data.feed_url;
}

// ── Main Orchestration ────────────────────────────────────────────────────────

async function runConversion(
  articleText: string,
  title: string,
  byline: string,
  url: string
): Promise<void> {
  const settings = await getSettings();
  const apiKey = settings.neuphonic_api_key!;
  const backendUrl = settings.backend_url!;

  // Phase 1: Chunk text
  await setJobState({ status: "chunking" });
  updateStatus("chunking");
  const chunks = chunkText(articleText);
  await setJobState({ totalChunks: chunks.length });

  // Phase 2: NER analysis (non-blocking on failure)
  await setJobState({ status: "ner" });
  updateStatus("ner");
  let category = "general";
  try {
    const nerResult = await analyzeText(articleText, (progress, message) => {
      broadcast({ type: "NER_PROGRESS", progress, message });
    });
    category = nerResult.category;
  } catch (err) {
    console.warn("NER failed, continuing without metadata:", err);
  }

  // Phase 3: TTS synthesis
  await setJobState({ status: "tts", currentChunk: 0, totalChunks: chunks.length });
  updateStatus("tts", { currentChunk: 0, totalChunks: chunks.length });

  const allPcm: Float32Array[] = [];
  for (const chunk of chunks) {
    await setJobState({ currentChunk: chunk.index + 1 });
    broadcast({
      type: "STATUS_UPDATE",
      status: "tts",
      currentChunk: chunk.index + 1,
      totalChunks: chunks.length,
    });

    const pcm = await synthesizeChunk(chunk.text, apiKey);
    allPcm.push(pcm);
  }

  // Merge all PCM
  const totalSamples = allPcm.reduce((s, p) => s + p.length, 0);
  const mergedPcm = new Float32Array(totalSamples);
  let pcmOffset = 0;
  for (const p of allPcm) {
    mergedPcm.set(p, pcmOffset);
    pcmOffset += p.length;
  }

  const durationSeconds = Math.round(mergedPcm.length / 22050);

  // Phase 4: MP3 encoding
  const mp3 = encodePcmToMp3(mergedPcm);

  // Phase 5: Upload
  await setJobState({ status: "uploading" });
  updateStatus("uploading");
  const feedUrl = await uploadEpisode(mp3, { title, byline, url, category, duration_seconds: durationSeconds }, backendUrl);

  await setJobState({ status: "done", feedUrl });
  updateStatus("done", { feedUrl });
  broadcast({ type: "FEED_UPDATED", feedUrl });
}

// ── Message listener ──────────────────────────────────────────────────────────

chrome.runtime.onMessage.addListener(
  (message: StartConversionMessage, _sender, _sendResponse) => {
    if (message.type !== "START_CONVERSION") return;

    (async () => {
      try {
        await setJobState({ status: "extracting", currentChunk: 0, totalChunks: 0 });
        broadcast({ type: "STATUS_UPDATE", status: "extracting" });

        let articleText: string;
        let title: string;
        let byline: string;
        let url: string;

        if (message.source === "manual" && message.text) {
          articleText = message.text;
          title = "Manual Paste";
          byline = "";
          url = "";
        } else {
          // Extract from active tab
          const tabId = await getActiveTabId();
          if (!tabId) throw new Error("No active tab found");

          const article = await extractFromTab(tabId);
          if (!article || article.textContent.length < 500) {
            throw new Error(
              "Could not extract article text. Try the 'Paste text manually' option."
            );
          }

          articleText = article.textContent;
          title = article.title;
          byline = article.byline;
          url = article.url;
        }

        await runConversion(articleText, title, byline, url);
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        await setJobState({ status: "error", errorMessage: message });
        updateStatus("error", { errorMessage: message });
      }
    })();
  }
);
