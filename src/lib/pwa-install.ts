// "Install FoodSense": browser-only state for the install button and banner.
//
// - Chrome/Edge/Android fire `beforeinstallprompt` when the app can be
//   installed. We keep the event (and stop the browser's own mini-infobar) so
//   our button can call prompt() later. It can fire before React hydrates, so
//   the listener is attached as soon as this module loads in the browser.
// - iPhone/iPad have no install prompt: we show "Add to Home Screen" steps.
// - Already installed (display-mode: standalone, or iOS navigator.standalone):
//   show nothing.

type BeforeInstallPromptEvent = Event & {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
};

/**
 * installed: running as the installed app (or just installed).
 * prompt: the browser offered an install prompt (Android/Chrome/Edge).
 * ios: iPhone/iPad, where installing is manual.
 * unavailable: no way to install from here (e.g. Firefox, or not installable yet).
 * unknown: during server rendering and hydration.
 */
export type InstallState = "installed" | "prompt" | "ios" | "unavailable" | "unknown";

let deferredPrompt: BeforeInstallPromptEvent | null = null;
let justInstalled = false;
const listeners = new Set<() => void>();

function emit() {
  listeners.forEach((listener) => listener());
}

if (typeof window !== "undefined") {
  window.addEventListener("beforeinstallprompt", (event) => {
    event.preventDefault();
    deferredPrompt = event as BeforeInstallPromptEvent;
    emit();
  });
  window.addEventListener("appinstalled", () => {
    deferredPrompt = null;
    justInstalled = true;
    emit();
  });
}

const STANDALONE_QUERY = "(display-mode: standalone)";

export function isStandalone(): boolean {
  const iosStandalone = (navigator as Navigator & { standalone?: boolean }).standalone === true;
  return iosStandalone || window.matchMedia(STANDALONE_QUERY).matches;
}

export function isIos(): boolean {
  const ua = navigator.userAgent;
  // iPadOS reports itself as a Mac; touch support gives it away.
  return /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
}

export function subscribeInstallState(onChange: () => void): () => void {
  listeners.add(onChange);
  const media = window.matchMedia(STANDALONE_QUERY);
  media.addEventListener("change", onChange);
  return () => {
    listeners.delete(onChange);
    media.removeEventListener("change", onChange);
  };
}

export function getInstallState(): InstallState {
  if (justInstalled || isStandalone()) return "installed";
  if (deferredPrompt) return "prompt";
  if (isIos()) return "ios";
  return "unavailable";
}

export function getServerInstallState(): InstallState {
  return "unknown";
}

/** Shows the browser's install dialog. The prompt can only be used once. */
export async function promptInstall(): Promise<"accepted" | "dismissed" | "unavailable"> {
  const event = deferredPrompt;
  if (!event) return "unavailable";
  deferredPrompt = null;
  emit();
  await event.prompt();
  const { outcome } = await event.userChoice;
  return outcome;
}
