// Ponte entre o site da MaxFlix (página) e a extensão.
// O site detecta a extensão pelo atributo no <html> e pede as fontes
// por postMessage; aqui só repassa para o service worker e devolve
// as respostas. Nenhuma URL de canal fica guardada na extensão.
"use strict";
(() => {
  const VERSION = "1.1.0";
  document.documentElement.dataset.maxflixExtension = VERSION;
  let port = null;
  const connect = () => {
    if (port) return port;
    try {
      port = chrome.runtime.connect({ name: "maxflix-fetch" });
      port.onMessage.addListener((msg) => {
        if (msg && msg.__maxflixExt === 1)
          window.postMessage(msg, window.location.origin);
      });
      port.onDisconnect.addListener(() => { port = null; });
    } catch { port = null; }
    return port;
  };
  const announce = () => window.postMessage(
    { __maxflixExt: 1, kind: "pong", version: VERSION }, window.location.origin);
  window.addEventListener("message", (e) => {
    if (e.source !== window || e.origin !== window.location.origin) return;
    const msg = e.data;
    if (!msg || msg.__maxflixExt !== 1) return;
    if (msg.kind === "ping") { announce(); return; }
    if (msg.kind === "fetch" || msg.kind === "abort" || msg.kind === "arm") connect()?.postMessage(msg);
  });
  announce();
})();
