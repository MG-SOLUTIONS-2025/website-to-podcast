/**
 * Paywall bypass utilities (deterministic CSS removal).
 * window.stop() race on DOMContentLoaded to prevent lazy-load paywalls.
 * This module runs standalone when injected before article load.
 */

// Race against DOMContentLoaded: stop further network requests immediately
if (document.readyState === "loading") {
  document.addEventListener(
    "DOMContentLoaded",
    () => {
      window.stop();
    },
    { once: true }
  );
}

// Restore body scroll in case it was locked
function unlockBodyScroll(): void {
  document.body.style.overflow = "auto";
  document.body.style.overflowY = "auto";
  document.documentElement.style.overflow = "auto";
  document.documentElement.style.overflowY = "auto";
  document.body.style.position = "";
}

// Remove fixed overlays injected after load
function removeOverlays(): void {
  const selectors = [
    '[class*="paywall"]',
    '[class*="regwall"]',
    '[class*="metered"]',
    '[class*="subscription-wall"]',
    '[class*="subscribe-gate"]',
    '[data-testid*="paywall"]',
    '[id*="paywall"]',
  ];

  for (const selector of selectors) {
    document.querySelectorAll(selector).forEach((el) => {
      (el as HTMLElement).style.display = "none";
    });
  }

  // Remove large fixed-position overlays
  document.querySelectorAll("*").forEach((el) => {
    const s = window.getComputedStyle(el);
    if (s.position === "fixed" && s.zIndex && parseInt(s.zIndex) > 100) {
      const rect = el.getBoundingClientRect();
      if (rect.width > window.innerWidth * 0.6 && rect.height > window.innerHeight * 0.4) {
        (el as HTMLElement).style.display = "none";
      }
    }
  });
}

unlockBodyScroll();
removeOverlays();

// Also apply on any future DOM mutations (SPA-style injection)
const observer = new MutationObserver(() => {
  removeOverlays();
  unlockBodyScroll();
});

observer.observe(document.body, { childList: true, subtree: true });

export {};
