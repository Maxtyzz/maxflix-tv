// MaxFlix TV — Player do PC (extensão Chrome)
// Por que ela existe: no APK o player nativo busca o canal DIRETO do
// aparelho (sem CORS, sem mixed content, HTTP toca). No navegador do PC
// o site é barrado por CORS (HTTPS sem Access-Control-Allow-Origin) e
// por mixed content (canal HTTP em site HTTPS), e caía no proxy, que
// nem sempre alcança o fornecedor ("Transmissão indisponível agora"
// com o canal no ar, 30/12 20:19 — Fish TV, 12 fontes).
// Esta extensão faz o papel do player nativo no PC: o site pede a
// playlist/fragmentos por aqui, a extensão busca DIRETO do computador
// do cliente (mesmo IP, uma conexão só, igual ao APK) e devolve os
// bytes pro player do site. A fonte continua sendo entregue pelo
// servidor só para assinante ativo — a extensão não libera nada
// sozinha e só conversa com o site oficial da MaxFlix.
"use strict";

const VERSION = "1.1.0";
const SITE_ORIGINS = [
  "https://maxtyzz.github.io",
  "http://localhost",
  "http://127.0.0.1",
];
const controllers = new Map(); // id -> AbortController
const ruleIds = new Map(); // host+headers -> id da regra DNR

function b64(bytes) {
  let bin = "";
  const CH = 0x8000;
  for (let i = 0; i < bytes.length; i += CH)
    bin += String.fromCharCode.apply(null, bytes.subarray(i, i + CH));
  return btoa(bin);
}

// Player nativo não manda Origin nem Referer do site, e alguns
// fornecedores só aceitam o User-Agent/Referer que a fonte pede
// (behaviorHints dos addons). A regra vale só para o host da fonte
// que o site mandou buscar — nada muda no resto da navegação.
async function ensureHeaderRule(url, headers) {
  try {
    const host = new URL(url).hostname;
    const ua = String(headers?.userAgent || headers?.["User-Agent"] || "");
    const referer = String(headers?.referer || headers?.Referer || "");
    const key = host + "|" + ua + "|" + referer;
    if (ruleIds.has(key)) return;
    // ID estavel por host+headers: reiniciar o service worker nao
    // sobrescreve a regra de outro canal (colisao da v1.0.0).
    let hash = 0;
    for (let i = 0; i < key.length; i++)
      hash = ((hash << 5) - hash + key.charCodeAt(i)) | 0;
    const id = 1000 + (Math.abs(hash) % 900000);
    const requestHeaders = [
      { header: "origin", operation: "remove" },
      referer
        ? { header: "referer", operation: "set", value: referer }
        : { header: "referer", operation: "remove" },
    ];
    if (ua) requestHeaders.push({ header: "user-agent", operation: "set", value: ua });
    await chrome.declarativeNetRequest.updateSessionRules({
      removeRuleIds: [id],
      addRules: [{
        id, priority: 1,
        action: { type: "modifyHeaders", requestHeaders,
          // "Auto-extensao" (30/12 22:59): com CORS liberado na
          // resposta, DASH/MPEG-TS/MP4 HTTPS tambem tocam direto do
          // PC nos motores do site -- nao so HLS pelo loader.
          responseHeaders: [
            { header: "access-control-allow-origin", operation: "set",
              value: "https://maxtyzz.github.io" },
            { header: "access-control-allow-methods", operation: "set",
              value: "GET, HEAD, OPTIONS" },
            { header: "access-control-allow-headers", operation: "set",
              value: "*" },
            { header: "access-control-expose-headers", operation: "set",
              value: "Content-Length, Content-Range, Accept-Ranges" },
          ] },
        condition: { requestDomains: [host],
          initiatorDomains: ["maxtyzz.github.io", "localhost", "127.0.0.1"],
          resourceTypes: ["xmlhttprequest", "media", "other"] },
      }],
    });
    ruleIds.set(key, id);
  } catch { /* sem regra o fetch ainda tenta do jeito comum */ }
}

async function handleFetch(port, msg) {
  const id = msg.id;
  let url;
  try {
    url = new URL(String(msg.url || ""));
    if (!/^https?:$/.test(url.protocol)) throw new Error("protocolo");
  } catch {
    port.postMessage({ __maxflixExt: 1, kind: "error", id, code: 0, message: "URL inválida" });
    return;
  }
  const ctl = new AbortController();
  controllers.set(id, ctl);
  const timer = setTimeout(() => ctl.abort(), Math.min(msg.timeoutMs || 20000, 60000));
  try {
    await ensureHeaderRule(url.href, msg.headers || {});
    const headers = {};
    if (Array.isArray(msg.range) && msg.range.length === 2)
      headers.Range = `bytes=${msg.range[0]}-${msg.range[1]}`;
    const resp = await fetch(url.href, {
      method: "GET",
      headers,
      credentials: "omit",
      redirect: "follow",
      cache: "no-store",
      referrerPolicy: "no-referrer",
      signal: ctl.signal,
    });
    if (!resp.ok && resp.status !== 206) {
      port.postMessage({ __maxflixExt: 1, kind: "error", id, code: resp.status,
        message: "HTTP " + resp.status });
      try { await resp.body?.cancel(); } catch { /* já fechou */ }
      return;
    }
    port.postMessage({ __maxflixExt: 1, kind: "head", id, status: resp.status,
      finalUrl: resp.url || url.href,
      contentType: resp.headers.get("content-type") || "",
      contentLength: Number(resp.headers.get("content-length")) || 0 });
    if (!resp.body) {
      const buf = new Uint8Array(await resp.arrayBuffer());
      if (buf.length) port.postMessage({ __maxflixExt: 1, kind: "chunk", id, data: b64(buf) });
    } else {
      const reader = resp.body.getReader();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        // Fragmento grande vai em pedacos de 256 KB: postMessage
        // gigante travava a ponte em canal HD.
        for (let off = 0; value && off < value.length; off += 262144)
          port.postMessage({ __maxflixExt: 1, kind: "chunk", id,
            data: b64(value.subarray(off, off + 262144)) });
      }
    }
    port.postMessage({ __maxflixExt: 1, kind: "done", id });
  } catch (e) {
    port.postMessage({ __maxflixExt: 1, kind: "error", id, code: 0,
      message: ctl.signal.aborted ? "timeout" : String(e?.message || e) });
  } finally {
    clearTimeout(timer);
    controllers.delete(id);
  }
}

chrome.runtime.onConnect.addListener((port) => {
  if (port.name !== "maxflix-fetch") return;
  // Só o site oficial (content script) pode pedir busca de fonte.
  const origin = (() => {
    try { return new URL(port.sender?.url || "").origin; } catch { return ""; }
  })();
  if (!SITE_ORIGINS.some((o) => origin === o || origin.startsWith(o + ":"))) {
    port.disconnect();
    return;
  }
  port.onMessage.addListener((msg) => {
    if (!msg || msg.__maxflixExt !== 1) return;
    if (msg.kind === "fetch") handleFetch(port, msg);
    else if (msg.kind === "arm") {
      // Site pede p/ preparar o host ANTES do play (DASH/TS/MP4
      // direto do PC com CORS/Referer/UA da fonte).
      ensureHeaderRule(String(msg.url || ""), msg.headers || {})
        .then(() => port.postMessage({ __maxflixExt: 1,
          kind: "arm-ok", id: msg.id, version: VERSION }))
        .catch(() => port.postMessage({ __maxflixExt: 1,
          kind: "arm-error", id: msg.id })); }
    else if (msg.kind === "abort") controllers.get(msg.id)?.abort();
    else if (msg.kind === "ping")
      port.postMessage({ __maxflixExt: 1, kind: "pong", id: msg.id, version: VERSION });
  });
  port.onDisconnect.addListener(() => {
    for (const ctl of controllers.values()) ctl.abort();
    controllers.clear();
  });
});
