// Logo no PC (30/12 22:22): print dele no navegador mostrava so
// "Carregando transmissao..." no meio, sem a logo do titulo que o APK
// ja mostrava. Player web agora mostra logo -> capa -> fundo brilhando,
// nome uma vez embaixo, e letra inicial so se nenhuma imagem carregar.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const app = readFileSync(new URL("../maxflix-publish/assets/app.js", import.meta.url), "utf8");
const css = readFileSync(new URL("../maxflix-publish/assets/style.css", import.meta.url), "utf8");
const sw = readFileSync(new URL("../maxflix-publish/sw.js", import.meta.url), "utf8");

test("player web usa logo do titulo com fallback capa/fundo/letra", () => {
  assert.match(app, /meta\?\.logo, meta\?\.poster, meta\?\.background/);
  assert.match(app, /function streamLoadingHTML/);
  assert.match(app, /function bindStreamLoadingLogo/);
  assert.match(app, /streamLoadingHTML\(meta, stream\.title \|\| stream\.name\)/);
  assert.match(app, /bindStreamLoadingLogo\(box, meta\)/);
  // ja aparece enquanto busca as fontes, nao so depois
  assert.match(app, /streamLoadingHTML\(m, m\.name,\s*"Buscando transmissão autorizada…"\);\s*bindStreamLoadingLogo\(box, m\);/);
  // sem o texto solto antigo no meio da tela
  assert.doesNotMatch(app, /<p class="muted" data-stream-status>Carregando transmissão…<\/p>/);
});

test("fallback de imagem anda na ordem e letra so no fim", () => {
  const start = app.indexOf("const streamLoadingLogos");
  const end = app.indexOf("function playStreamCandidates");
  const src = app.slice(start, end);
  const cleanLogoUrl = (u) => String(u || "").trim().replace(/^http:\/\//i, "https://");
  const esc = (s) => String(s ?? "");
  const cleanPlayerTitle = (raw, fb) => String(raw || fb || "");
  const { streamLoadingLogos, streamLoadingHTML, bindStreamLoadingLogo } =
    new Function("cleanLogoUrl", "esc", "cleanPlayerTitle",
      src + "; return { streamLoadingLogos, streamLoadingHTML, bindStreamLoadingLogo };")(
      cleanLogoUrl, esc, cleanPlayerTitle);
  const meta = { name: "Dragon Ball Super: Beerus",
    logo: "http://img/logo.png", poster: "https://img/capa.jpg",
    background: "https://img/fundo.jpg" };
  assert.deepEqual(streamLoadingLogos(meta),
    ["https://img/logo.png", "https://img/capa.jpg", "https://img/fundo.jpg"]);
  const html = streamLoadingHTML(meta);
  assert.match(html, /stream-loading-logo/);
  assert.match(html, /Dragon Ball Super: Beerus/);
  assert.match(html, /data-stream-loading-letter hidden/);
  // sem imagem nenhuma: letra visivel
  assert.match(streamLoadingHTML({ name: "Beerus" }),
    /data-stream-loading-letter>B</);
  // erro em todas: letra aparece; sucesso: logo aparece e letra some
  const img = {}, letter = { hidden: true };
  const root = { querySelector: (q) => q.includes("logo") ? img : letter };
  bindStreamLoadingLogo(root, meta);
  assert.equal(img.src, "https://img/logo.png");
  img.onerror(); assert.equal(img.src, "https://img/capa.jpg");
  img.onerror(); assert.equal(img.src, "https://img/fundo.jpg");
  img.onerror(); assert.equal(img.hidden, true); assert.equal(letter.hidden, false);
  bindStreamLoadingLogo(root, meta);
  img.onload(); assert.equal(img.hidden, false); assert.equal(letter.hidden, true);
});

test("logo larga brilhando no centro; titulo do canto espera tocar", () => {
  assert.match(css, /\.stream-loading\{position:absolute;inset:0/);
  assert.match(css, /\.stream-loading-logo\{width:min\(420px,78vw\)/);
  assert.match(css, /animation:logoGlow/);
  assert.match(css, /\.cine-player:has\(\[data-stream-status\]\) \.fine\{opacity:0\}/);
  assert.match(sw, /maxflix-v101-logo-pc|102-sem-globoplay|103-player-rapido|104-plataformas-centradas|105-player-pc|106-embed-player|107-overlay-apk|108-fontes-rapidas|109-tv-rapido|110-player-desktop|111-extensao-auto|112-auto-site|113-history-pc|114-windows-libvlc|115-tela-preta|116-layout-sem-rolagem|117-desktop-inicio|118-versoes-atuais|119-interface-moderna/);
});
