/**
 * Extension popup UI controller.
 * Communicates with the service worker via chrome.runtime.sendMessage.
 */

import { getSettings, saveSettings, getJobState } from "../utils/storage.js";

// ── Tab switching ─────────────────────────────────────────────────────────────

document.querySelectorAll(".tab").forEach((btn) => {
  btn.addEventListener("click", () => {
    const target = (btn as HTMLElement).dataset.tab!;
    document.querySelectorAll(".tab").forEach((t) => t.classList.remove("active"));
    document.querySelectorAll(".tab-panel").forEach((p) => p.classList.remove("active"));
    btn.classList.add("active");
    document.getElementById(`tab-${target}`)!.classList.add("active");
  });
});

// ── Settings ──────────────────────────────────────────────────────────────────

async function loadSettings(): Promise<void> {
  const settings = await getSettings();
  const keyInput = document.getElementById("input-neuphonic-key") as HTMLInputElement;
  const urlInput = document.getElementById("input-backend-url") as HTMLInputElement;

  if (settings.neuphonic_api_key) keyInput.value = settings.neuphonic_api_key;
  if (settings.backend_url) urlInput.value = settings.backend_url;
}

document.getElementById("btn-save-settings")!.addEventListener("click", async () => {
  const key = (document.getElementById("input-neuphonic-key") as HTMLInputElement).value.trim();
  const url = (document.getElementById("input-backend-url") as HTMLInputElement).value.trim();

  await saveSettings({ neuphonic_api_key: key, backend_url: url });

  const confirm = document.getElementById("save-confirm")!;
  confirm.textContent = "Settings saved.";
  setTimeout(() => { confirm.textContent = ""; }, 2000);
});

// ── Status display ────────────────────────────────────────────────────────────

function setStatus(
  text: string,
  state: "idle" | "active" | "success" | "error",
  progress?: number
): void {
  const dot = document.getElementById("status-dot")!;
  const statusText = document.getElementById("status-text")!;
  const progressFill = document.getElementById("progress-fill") as HTMLDivElement;

  statusText.textContent = text;
  dot.className = `status-dot${state === "active" ? " active" : state === "success" ? " success" : state === "error" ? " error" : ""}`;

  if (progress !== undefined) {
    progressFill.style.width = `${progress}%`;
  }
}

// ── Convert button ────────────────────────────────────────────────────────────

document.getElementById("btn-convert")!.addEventListener("click", async () => {
  const settings = await getSettings();
  if (!settings.neuphonic_api_key) {
    setStatus("Set your NeuPhonic API key in Settings first", "error");
    return;
  }
  if (!settings.backend_url) {
    setStatus("Set your backend URL in Settings first", "error");
    return;
  }

  setStatus("Extracting article…", "active", 5);
  (document.getElementById("btn-convert") as HTMLButtonElement).disabled = true;

  chrome.runtime.sendMessage({ type: "START_CONVERSION", source: "page" });
});

// ── Manual paste ──────────────────────────────────────────────────────────────

document.getElementById("manual-toggle")!.addEventListener("click", () => {
  const area = document.getElementById("manual-area")!;
  area.classList.toggle("visible");
});

document.getElementById("btn-convert-manual")!.addEventListener("click", async () => {
  const text = (document.getElementById("manual-text") as HTMLTextAreaElement).value.trim();
  if (text.length < 100) {
    setStatus("Please paste at least 100 characters", "error");
    return;
  }

  const settings = await getSettings();
  if (!settings.neuphonic_api_key || !settings.backend_url) {
    setStatus("Configure API key and backend URL in Settings", "error");
    return;
  }

  setStatus("Processing pasted text…", "active", 5);
  (document.getElementById("btn-convert-manual") as HTMLButtonElement).disabled = true;

  chrome.runtime.sendMessage({ type: "START_CONVERSION", source: "manual", text });
});

// ── Service worker message handler ───────────────────────────────────────────

chrome.runtime.onMessage.addListener((message: { type: string; [key: string]: unknown }) => {
  switch (message.type) {
    case "STATUS_UPDATE": {
      const { status, currentChunk, totalChunks, errorMessage } = message as {
        type: string;
        status: string;
        currentChunk: number;
        totalChunks: number;
        errorMessage?: string;
      };

      const statusLabels: Record<string, string> = {
        extracting: "Extracting article…",
        chunking: "Splitting text into chunks…",
        ner: "Running AI analysis…",
        tts: `Synthesizing audio (${currentChunk} of ${totalChunks} chunks)…`,
        uploading: "Uploading to cloud…",
        done: "Done! Episode added to your feed.",
        error: `Error: ${errorMessage ?? "unknown error"}`,
      };

      const progress =
        status === "tts" && totalChunks > 0
          ? Math.round(10 + (currentChunk / totalChunks) * 75)
          : status === "uploading"
          ? 90
          : status === "done"
          ? 100
          : undefined;

      setStatus(
        statusLabels[status] ?? status,
        status === "done" ? "success" : status === "error" ? "error" : "active",
        progress
      );

      if (status === "done" || status === "error") {
        (document.getElementById("btn-convert") as HTMLButtonElement).disabled = false;
        (document.getElementById("btn-convert-manual") as HTMLButtonElement).disabled = false;
      }

      if (status === "ner") {
        document.getElementById("ner-banner")!.style.display = "block";
      } else {
        document.getElementById("ner-banner")!.style.display = "none";
      }
      break;
    }

    case "FEED_UPDATED": {
      const { feedUrl } = message as { type: string; feedUrl: string };
      const feedInput = document.getElementById("feed-url-input") as HTMLInputElement;
      feedInput.value = feedUrl;

      const appleLink = document.getElementById("apple-link") as HTMLAnchorElement;
      appleLink.href = `podcast://${feedUrl.replace(/^https?:\/\//, "")}`;
      break;
    }
  }
});

// ── Feed tab ──────────────────────────────────────────────────────────────────

document.getElementById("btn-copy-feed")!.addEventListener("click", () => {
  const url = (document.getElementById("feed-url-input") as HTMLInputElement).value;
  if (url) {
    navigator.clipboard.writeText(url).catch(console.error);
    (document.getElementById("btn-copy-feed") as HTMLButtonElement).textContent = "Copied!";
    setTimeout(() => {
      (document.getElementById("btn-copy-feed") as HTMLButtonElement).textContent = "Copy";
    }, 1500);
  }
});

document.getElementById("generic-rss-action")!.addEventListener("click", () => {
  const url = (document.getElementById("feed-url-input") as HTMLInputElement).value;
  if (url) alert(`Your RSS feed URL:\n\n${url}`);
});

// ── Init ──────────────────────────────────────────────────────────────────────

async function init(): Promise<void> {
  await loadSettings();

  // Restore any in-progress state
  const job = await getJobState();
  if (job.status !== "idle") {
    const labels: Record<string, string> = {
      extracting: "Extracting article…",
      chunking: "Splitting text into chunks…",
      ner: "Running AI analysis…",
      tts: `Synthesizing audio (${job.currentChunk} of ${job.totalChunks} chunks)…`,
      uploading: "Uploading to cloud…",
      done: "Done! Episode added to your feed.",
      error: job.errorMessage ?? "Error",
    };
    setStatus(
      labels[job.status] ?? job.status,
      job.status === "done" ? "success" : job.status === "error" ? "error" : "active"
    );
  }
}

init().catch(console.error);
