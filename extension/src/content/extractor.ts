/**
 * Content script: DOM extraction via Readability.js + paywall bypass.
 * Runs at document_idle. Listens for EXTRACT message from the service worker.
 */

import { Readability } from "@mozilla/readability";

export interface ExtractedArticle {
  title: string;
  byline: string;
  content: string;
  textContent: string;
  url: string;
}

function extractArticle(): ExtractedArticle | null {
  // Clone the document to avoid mutating the live DOM
  const docClone = document.cloneNode(true) as Document;

  // Apply paywall bypass before parsing
  applyPaywallBypass(docClone);

  const reader = new Readability(docClone, {
    charThreshold: 500,
  });

  const article = reader.parse();
  if (!article) return null;

  return {
    title: article.title ?? document.title,
    byline: article.byline ?? "",
    content: article.content ?? "",
    textContent: article.textContent ?? "",
    url: window.location.href,
  };
}

function applyPaywallBypass(doc: Document): void {
  // Remove fixed/sticky overlay elements (soft paywall pattern)
  const allElements = doc.querySelectorAll("*");
  for (const el of allElements) {
    const style = window.getComputedStyle(el as Element);
    const position = style.position;
    const overflow = style.overflow;
    const overflowY = style.overflowY;

    // Remove fixed/sticky modals and overlays
    if (position === "fixed" || position === "sticky") {
      const rect = (el as Element).getBoundingClientRect();
      // Only remove full-screen or large overlays
      if (rect.width > window.innerWidth * 0.5 && rect.height > window.innerHeight * 0.3) {
        (el as HTMLElement).remove();
      }
    }

    // Remove overflow:hidden on body/html that hides scrolling content
    if (
      (el === doc.body || el === doc.documentElement) &&
      (overflow === "hidden" || overflowY === "hidden")
    ) {
      (el as HTMLElement).style.overflow = "auto";
      (el as HTMLElement).style.overflowY = "auto";
    }
  }

  // Remove common paywall class/id patterns
  const paywallSelectors = [
    '[class*="paywall"]',
    '[class*="subscription"]',
    '[class*="overlay"]',
    '[id*="paywall"]',
    '[id*="overlay"]',
    '[class*="modal-backdrop"]',
    '[class*="subscribe-wall"]',
  ];
  for (const selector of paywallSelectors) {
    doc.querySelectorAll(selector).forEach((el) => (el as HTMLElement).remove());
  }
}

async function tryWaybackFallback(url: string): Promise<string | null> {
  try {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 5000);
    let response: Response;
    try {
      response = await fetch(
        `https://archive.org/wayback/available?url=${encodeURIComponent(url)}`,
        { signal: controller.signal }
      );
    } finally {
      clearTimeout(timeoutId);
    }
    if (!response.ok) return null;
    const data = (await response.json()) as {
      archived_snapshots?: { closest?: { url?: string; available?: boolean } };
    };
    const snapshot = data.archived_snapshots?.closest;
    if (!snapshot?.available || !snapshot.url) return null;
    return snapshot.url;
  } catch {
    return null;
  }
}

// Listen for extraction requests from the service worker
chrome.runtime.onMessage.addListener(
  (message: { type: string }, _sender, sendResponse) => {
    if (message.type !== "EXTRACT_ARTICLE") return false;

    (async () => {
      try {
        const article = extractArticle();

        if (article && article.textContent.length >= 500) {
          sendResponse({ success: true, article });
          return;
        }

        // Attempt Wayback Machine fallback
        const archiveUrl = await tryWaybackFallback(window.location.href);
        if (archiveUrl) {
          sendResponse({ success: false, fallbackUrl: archiveUrl, article });
          return;
        }

        sendResponse({ success: false, article, fallbackUrl: null });
      } catch {
        sendResponse({ success: false, article: null, fallbackUrl: null });
      }
    })();

    return true; // Keep message channel open for async response
  }
);
