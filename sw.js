// Service worker: deixa o app abrir rápido e funcionar com sinal fraco.
// Arquivos do app: rede primeiro (atualizações aparecem na hora), cache se estiver offline.
// Biblioteca do Supabase no CDN: cache primeiro (versão fixa, não muda).
// Chamadas à API do Supabase: nunca passam pelo cache.
const VERSION = "futpro-v3.1.0";

const APP_FILES = [
    "./",
    "index.html",
    "manifest.webmanifest",
    "css/base.css",
    "css/components.css",
    "css/views.css",
    "js/main.js",
    "js/config.js",
    "js/store.js",
    "js/domain/rules.js",
    "js/data/local-repo.js",
    "js/data/migrate.js",
    "js/data/supabase-repo.js",
    "js/ui/dom.js",
    "js/ui/feedback.js",
    "js/utils/format.js",
    "js/utils/id.js",
    "js/views/auth.js",
    "js/views/finance.js",
    "js/views/history.js",
    "js/views/match.js",
    "js/views/players.js",
    "js/views/settings.js",
    "icons/icon-192.png",
    "icons/icon-512.png",
    "icons/apple-touch-icon.png"
];

self.addEventListener("install", event => {
    event.waitUntil(caches.open(VERSION).then(cache => cache.addAll(APP_FILES)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", event => {
    event.waitUntil(
        caches.keys()
            .then(keys => Promise.all(keys.filter(key => key !== VERSION).map(key => caches.delete(key))))
            .then(() => self.clients.claim())
    );
});

self.addEventListener("fetch", event => {
    const { request } = event;
    if (request.method !== "GET") return;
    const url = new URL(request.url);

    if (url.origin === self.location.origin) {
        event.respondWith(networkFirst(request));
    } else if (url.hostname === "cdn.jsdelivr.net") {
        event.respondWith(cacheFirst(request));
    }
    // Demais (API do Supabase etc.): segue direto para a rede.
});

async function networkFirst(request) {
    const cache = await caches.open(VERSION);
    try {
        const response = await fetch(request);
        if (response.ok) cache.put(request, response.clone());
        return response;
    } catch (error) {
        const cached = await cache.match(request, { ignoreSearch: true });
        if (cached) return cached;
        if (request.mode === "navigate") return cache.match("index.html");
        throw error;
    }
}

async function cacheFirst(request) {
    const cache = await caches.open(VERSION);
    const cached = await cache.match(request);
    if (cached) return cached;
    const response = await fetch(request);
    if (response.ok) cache.put(request, response.clone());
    return response;
}
