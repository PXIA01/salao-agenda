// PWA do Salão Agenda: captura cedo do convite de instalação e registro
// do service worker. O SW (public/sw.js) cacheia só o shell público;
// API, auth, checkout, agenda pública e cartão/OG nunca entram no cache.

let deferredInstallPrompt = null;
let captureStarted = false;
const listeners = new Set();

function notify() {
  listeners.forEach((listener) => {
    try { listener(deferredInstallPrompt); } catch { /* ouvinte removido */ }
  });
}

export function captureInstallPrompt() {
  if (captureStarted || typeof window === "undefined") return;
  captureStarted = true;
  window.addEventListener("beforeinstallprompt", (event) => {
    // Guarda o convite para abrir no toque em "Baixar app", sem banner
    // automático do navegador por cima da agenda/checkout.
    event.preventDefault();
    deferredInstallPrompt = event;
    notify();
  });
  window.addEventListener("appinstalled", () => {
    deferredInstallPrompt = null;
    notify();
  });
}

export function getDeferredInstallPrompt() {
  return deferredInstallPrompt;
}

export function clearDeferredInstallPrompt() {
  deferredInstallPrompt = null;
  notify();
}

export function onInstallPromptChange(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function isStandaloneApp() {
  if (typeof window === "undefined") return false;
  return window.matchMedia("(display-mode: standalone)").matches
    || window.matchMedia("(display-mode: fullscreen)").matches
    || window.matchMedia("(display-mode: minimal-ui)").matches
    || window.navigator.standalone === true;
}

export function installPlatform() {
  if (typeof window === "undefined") return "outro";
  const ua = window.navigator.userAgent || "";
  const iPadDesktopMode = window.navigator.platform === "MacIntel"
    && window.navigator.maxTouchPoints > 1;
  if (/iPhone|iPad|iPod/i.test(ua) || iPadDesktopMode) return "ios";
  if (/Android/i.test(ua)) return "android";
  return "outro";
}

export function registerServiceWorker() {
  if (typeof window === "undefined" || !("serviceWorker" in window.navigator)) return;
  if (!import.meta.env.PROD) return;
  const register = () => {
    window.navigator.serviceWorker
      .register("/sw.js", { scope: "/", updateViaCache: "none" })
      .catch(() => undefined); // sem SW o site continua normal
  };
  if (document.readyState === "complete") register();
  else window.addEventListener("load", register, { once: true });
}
