/* Salão Agenda — service worker do PWA.
 *
 * Segurança: cache SOMENTE do shell/estáticos públicos listados abaixo.
 * Nunca intercepta nem guarda /api/, login/auth, checkout/pagamento,
 * /agendar/:slug, cartão/OG ou qualquer resposta com dados. Essas rotas
 * vão direto para a rede, como antes do PWA.
 */
"use strict";

const CACHE_PREFIX = "salao-agenda-shell-";
const CACHE_NAME = CACHE_PREFIX + "v1";
const SHELL_URLS = [
  "/",
  "/index.html",
  "/app.js",
  "/chunks/legacy-app.js",
  "/styles.css",
  "/manifest.webmanifest",
  "/icons/icon-192.png",
  "/icons/icon-512.png",
  "/icons/maskable-192.png",
  "/icons/maskable-512.png",
  "/icons/apple-touch-icon.png",
  "/icons/icon.svg",
];
const SHELL_PATHS = new Set(SHELL_URLS);
const STATIC_PREFIXES = ["/icons/", "/chunks/", "/assets/"];
const STATIC_EXTENSIONS = /\.(?:css|js|mjs|png|jpg|jpeg|webp|svg|ico|woff|woff2)$/i;

// Rotas dinâmicas/sensíveis: nunca cachear e nem responder pelo SW.
function isNeverCachePath(pathname) {
  return pathname === "/api" || pathname.startsWith("/api/")
    || pathname === "/agendar" || pathname.startsWith("/agendar/")
    || pathname === "/cartao-padrao.png"
    || pathname === "/pagamento" || pathname.startsWith("/pagamento/")
    || pathname === "/checkout" || pathname.startsWith("/checkout/")
    || pathname === "/entrar" || pathname.startsWith("/entrar/")
    || pathname === "/auth" || pathname.startsWith("/auth/")
    || pathname === "/login" || pathname.startsWith("/login/");
}

function isShellNavigation(url, request) {
  return request.mode === "navigate"
    && (url.pathname === "/" || url.pathname === "/index.html");
}

function isCacheableStatic(url, request) {
  if (SHELL_PATHS.has(url.pathname)) return true;
  if (request.mode === "navigate") return false;
  return STATIC_PREFIXES.some((prefix) => url.pathname.startsWith(prefix))
    && STATIC_EXTENSIONS.test(url.pathname);
}

function responseCanBeCached(response) {
  if (!response || response.status !== 200 || response.type !== "basic") return false;
  if (response.headers.has("set-cookie")) return false;
  const cacheControl = (response.headers.get("cache-control") || "").toLowerCase();
  return !/(?:^|,)\s*(?:no-store|private)\b/.test(cacheControl);
}

async function putInCache(request, response) {
  if (!responseCanBeCached(response)) return;
  const cache = await caches.open(CACHE_NAME);
  await cache.put(request, response.clone());
}

// Código/HTML do shell: rede primeiro (deploy novo entra na hora),
// cache só como reserva offline. Ícones/manifest: cache primeiro com
// atualização em segundo plano.
async function networkFirst(request) {
  try {
    const response = await fetch(request);
    await putInCache(request, response);
    return response;
  } catch (error) {
    const cached = await caches.match(request, { ignoreSearch: true });
    if (cached) return cached;
    if (request.mode === "navigate") {
      const shell = await caches.match("/index.html");
      if (shell) return shell;
    }
    throw error;
  }
}

async function staleWhileRevalidate(request, event) {
  const cached = await caches.match(request, { ignoreSearch: true });
  const network = fetch(request).then(async (response) => {
    await putInCache(request, response);
    return response;
  });
  if (cached) {
    event.waitUntil(network.catch(() => undefined));
    return cached;
  }
  return network;
}

self.addEventListener("install", (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME);
    await cache.addAll(SHELL_URLS);
    await self.skipWaiting();
  })());
});

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys
      .filter((key) => key.startsWith(CACHE_PREFIX) && key !== CACHE_NAME)
      .map((key) => caches.delete(key)));
    await self.clients.claim();
  })());
});

self.addEventListener("message", (event) => {
  if (event.data && event.data.type === "SKIP_WAITING") self.skipWaiting();
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET" || request.headers.has("range")) return;

  let url;
  try { url = new URL(request.url); } catch { return; }
  if (url.origin !== self.location.origin) return;
  if (isNeverCachePath(url.pathname)) return;

  if (isShellNavigation(url, request)) {
    event.respondWith(networkFirst(request));
    return;
  }
  if (!isCacheableStatic(url, request)) return;

  if (url.pathname === "/app.js" || url.pathname === "/styles.css"
    || url.pathname.startsWith("/chunks/")) {
    event.respondWith(networkFirst(request));
  } else {
    event.respondWith(staleWhileRevalidate(request, event));
  }
});
