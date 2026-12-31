// Embed Player (30/12 22:37): iframe oficial autorizado dentro da
// interface, deteccao Embed/HLS/DASH/MP4, um player por vez, so no
// clique, tela cheia/responsivo, anime direto preservado, canal TV
// com incorporacao oficial como alternativa. Pagamento intocado.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const app = readFileSync(new URL("../maxflix-publish/assets/app.js", import.meta.url), "utf8");
const css = readFileSync(new URL("../maxflix-publish/assets/style.css", import.meta.url), "utf8");
const sw = readFileSync(new URL("../maxflix-publish/sw.js", import.meta.url), "utf8");
const grab = (name) => {
  const start = app.indexOf(`function ${name}(`);
  assert.ok(start >= 0, name);
  let depth = 0; const i = app.indexOf("{", start);
  for (let j = i; j < app.length; j++) {
    if (app[j] === "{") depth++;
    if (app[j] === "}" && --depth === 0) return app.slice(start, j + 1);
  }
  throw new Error(name);
};
const fns = new Function(
  [grab("detectStreamFormat"), grab("engineChain"),
   grab("validEmbedPlayerUrl"), grab("streamCandidates"),
   "return { detectStreamFormat, engineChain, validEmbedPlayerUrl, streamCandidates };"]
   .join("\n"))();

test("detecta Embed, HLS, DASH e MP4 automaticamente", () => {
  assert.equal(fns.detectStreamFormat("https://www.youtube-nocookie.com/embed/abc123"), "embed");
  assert.equal(fns.detectStreamFormat("https://player.vimeo.com/video/123"), "embed");
  assert.equal(fns.detectStreamFormat("https://fornecedor.example/embed/canal-1"), "embed");
  assert.equal(fns.detectStreamFormat("https://x/live", "embed"), "embed");
  assert.equal(fns.detectStreamFormat("https://x/a.m3u8"), "hls");
  assert.equal(fns.detectStreamFormat("https://x/a.mpd"), "dash");
  assert.equal(fns.detectStreamFormat("https://x/filme.mp4"), "file");
  // pagina comum e stream disfarcado de embed nao viram iframe
  assert.notEqual(fns.detectStreamFormat("https://site.example/anime/ep1"), "embed");
  assert.equal(fns.detectStreamFormat("https://x/embed/a.m3u8"), "hls");
  assert.deepEqual(fns.engineChain("embed", null), ["embed"]);
});

test("so incorporacao oficial HTTPS entra; canonica sem tracking", () => {
  assert.equal(fns.validEmbedPlayerUrl("https://www.youtube.com/watch?v=abc123XYZ&utm_source=x"),
    "https://www.youtube-nocookie.com/embed/abc123XYZ");
  assert.equal(fns.validEmbedPlayerUrl("https://vimeo.com/12345"),
    "https://player.vimeo.com/video/12345");
  assert.equal(fns.validEmbedPlayerUrl("http://www.youtube.com/embed/abc"), null);
  assert.equal(fns.validEmbedPlayerUrl("https://cdn.example/video.m3u8"), null);
  assert.equal(fns.validEmbedPlayerUrl("https://site.example/anime/ep1"), null);
  assert.equal(fns.validEmbedPlayerUrl("https://127.0.0.1/embed/x"), null);
  assert.equal(fns.validEmbedPlayerUrl("javascript:alert(1)"), null);
});

test("anime/filme: direto primeiro, embed oficial de reserva", () => {
  const c = fns.streamCandidates([
    { url: "https://cdn.example/ep1.m3u8", title: "HLS" },
    { externalUrl: "https://fornecedor.example/embed/ep1", title: "Embed" },
    { url: "https://cdn.example/ep1.mp4", externalUrl: "https://fornecedor.example/embed/ep1b" },
  ]);
  assert.equal(c[0].url, "https://cdn.example/ep1.m3u8"); // nao muda o que tocava
  assert.ok(c.some(x => x.type === "embed"));
  assert.ok(c.findIndex(x => x.type === "embed") > 0);
  // so embed: entra (antes era descartado e dava "nao deu play")
  const only = fns.streamCandidates([{ externalUrl: "https://fornecedor.example/embed/x" }]);
  assert.equal(only.length, 1); assert.equal(only[0].type, "embed");
});

test("um iframe por vez, so no clique, dentro da interface", () => {
  assert.match(app, /let activeEmbed = null/);
  assert.match(app, /function destroyEmbedPlayer\(\)/);
  assert.match(app, /frame\.src = "about:blank"/);
  // nasce no mount (clique em assistir), nunca na listagem/poster
  assert.match(app, /frame\.src = src; \/\/ carrega so agora \(clique\)/);
  assert.doesNotMatch(app, /embedPoster[\s\S]{0,400}<iframe/);
  // trocar de canal/fonte mata o anterior
  assert.match(app, /function stopPlayback\(\) \{\s+destroyEmbedPlayer\(\)/);
  assert.match(app, /destroyUniversalEngine\(\); \/\/ mata motor MSE e o embed anterior/);
  // permissoes do fornecedor respeitadas
  assert.match(app, /allow-scripts allow-same-origin allow-presentation/);
  assert.match(app, /strict-origin-when-cross-origin/);
  assert.match(app, /frame\.allowFullscreen = true/);
});

test("canal TV embed sem proxy; APK embed-only cai p/ iframe", () => {
  assert.match(app, /Canal com incorporacao oficial: iframe direto do fornecedor/);
  assert.match(app, /attachPlayer\(video, embedUrl, "embed"/);
  assert.match(app, /throw new Error\("embed_only"\)/);
  assert.match(app, /nativeCandidates = candidates\.filter/);
  // embed bloqueado nao trava: proxima fonte
  assert.match(app, /next\("embed-bloqueado-ou-fora"\)/);
});

test("tela cheia e responsivo; cache v106; pagamento intocado", () => {
  assert.match(css, /\.embed-player-frame\{position:absolute;inset:0/);
  assert.match(css, /:fullscreen \.embed-player-frame/);
  assert.match(sw, /maxflix-v106-embed-player|107-overlay-apk|108-fontes-rapidas|109-tv-rapido|110-player-desktop|111-extensao-auto|112-auto-site|113-history-pc|114-windows-libvlc|115-tela-preta|116-layout-sem-rolagem|117-desktop-inicio|118-versoes-atuais|119-interface-moderna/);
  assert.match(app, /price_cents: 999/);
  assert.doesNotMatch(app, /mountEmbedPlayer[\s\S]{0,300}mercado/i);
});
