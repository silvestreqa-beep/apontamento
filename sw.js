const CACHE = "apontamento-v92";
const ARQUIVOS = ["./", "index.html", "config.js", "xlsx.js", "obras.js", "concreto.js", "frota.js", "qualidade.js", "atividade.js", "manifest.webmanifest", "icon-192.png", "icon-512.png", "icon-maskable-512.png", "apple-touch-icon.png", "favicon.png", "modulo-apontamento.png", "modulo-concreto.png", "modulo-logistica.png", "modulo-qualidade.png", "modulo-comercial.png", "modulo-engenharia.png", "modulo-administracao.png", "modulo-planejamento.png", "modulo-financeiro.png"];

addEventListener("install", e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(ARQUIVOS)).then(() => skipWaiting()));
});

addEventListener("activate", e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => clients.claim()));
});

// Rede primeiro (atualizações chegam logo); o cache só vale offline. A API (outro origin) nem passa por aqui.
addEventListener("fetch", e => {
  const r = e.request;
  if (r.method !== "GET" || new URL(r.url).origin !== location.origin) return;
  // guarda sem a query: links ?convite= / ?ver= trazem tokens que não devem ficar no cache do aparelho
  const u = new URL(r.url); u.search = "";
  e.respondWith(fetch(r).then(res => {
    if (res.ok) { const copia = res.clone(); caches.open(CACHE).then(c => c.put(u.href, copia)); }
    return res;
  }).catch(() => caches.match(u.href).then(x => x || caches.match("index.html"))));
});
