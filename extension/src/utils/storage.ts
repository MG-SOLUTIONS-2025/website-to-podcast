/**
 * Type-safe chrome.storage wrappers.
 * All API keys are stored in chrome.storage.local (device-local, not synced).
 * Job state is persisted to chrome.storage.session to survive SW restarts.
 */

export interface AppSettings {
  neuphonic_api_key: string;
  backend_url: string;
}

export interface JobState {
  status: "idle" | "extracting" | "chunking" | "ner" | "tts" | "uploading" | "done" | "error";
  currentChunk: number;
  totalChunks: number;
  errorMessage?: string;
  feedUrl?: string;
  episodeTitle?: string;
}

const SETTINGS_KEY = "app_settings";
const JOB_KEY = "job_state";

export async function getSettings(): Promise<Partial<AppSettings>> {
  return new Promise((resolve) => {
    chrome.storage.local.get(SETTINGS_KEY, (result) => {
      resolve((result[SETTINGS_KEY] as Partial<AppSettings>) ?? {});
    });
  });
}

export async function saveSettings(settings: Partial<AppSettings>): Promise<void> {
  return new Promise((resolve) => {
    chrome.storage.local.get(SETTINGS_KEY, (result) => {
      const existing = (result[SETTINGS_KEY] as Partial<AppSettings>) ?? {};
      chrome.storage.local.set({ [SETTINGS_KEY]: { ...existing, ...settings } }, resolve);
    });
  });
}

export async function getJobState(): Promise<JobState> {
  return new Promise((resolve) => {
    chrome.storage.session.get(JOB_KEY, (result) => {
      resolve(
        (result[JOB_KEY] as JobState) ?? {
          status: "idle",
          currentChunk: 0,
          totalChunks: 0,
        }
      );
    });
  });
}

export async function setJobState(state: Partial<JobState>): Promise<void> {
  return new Promise((resolve) => {
    chrome.storage.session.get(JOB_KEY, (result) => {
      const existing = (result[JOB_KEY] as JobState) ?? {
        status: "idle",
        currentChunk: 0,
        totalChunks: 0,
      };
      chrome.storage.session.set({ [JOB_KEY]: { ...existing, ...state } }, resolve);
    });
  });
}
