// Player universal (30/12 21:26): HLS.js + Shaka (DASH) + MPEGTS.js
// + nativo, deteccao de formato, cadeia de motores na mesma fonte,
// diagnostico separado e controles qualidade/audio/legenda/fullscreen.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const app = readFileSync(new URL("../maxflix-publish/assets/app.js", import.meta.url), "utf8");
const css = readFileSync(new URL("../maxflix-publish/assets/style.css", import.meta.url), "utf8");
const sw = readFileSync(new URL("../maxflix-publish/sw.js", import.meta.url), "utf8");
// Extrai as funcoes puras e testa de verdade (nao so grep).
const grab = (name) => {
  const start = app.indexOf(`function ${name}(`);
  assert.ok(start >= 0, name);
  let depth = 0, i = app.indexOf("{", start);
  for (let j = i; j < app.length; j++) {
    if (app[j] === "{") depth++;
    if (app[j] === "}" && --depth === 0) return app.slice(start, j + 1);
  }
  throw new Error(name);
};
const sandbox = { location: { protocol: "https:" }, window: { MediaSource: {} } };
const fns = new Function("location", "window",
  [grab("detectStreamFormat"), grab("engineChain"),
   grab("diagnosePlaybackError"),
   "return { detectStreamFormat, engineChain, diagnosePlaybackError };"]
   .join("\n"))(sandbox.location, sandbox.window);

test("detecta formato real pela URL e pelo type do servidor", () => {
  assert.equal(fns.detectStreamFormat("https://x/a.m3u8?t=1"), "hls");
  assert.equal(fns.detectStreamFormat("https://x/a.mpd"), "dash");
  assert.equal(fns.detectStreamFormat("https://x/a.ts"), "mpegts");
  assert.equal(fns.detectStreamFormat("https://x/a.flv"), "mpegts");
  assert.equal(fns.detectStreamFormat("https://x/filme.mp4"), "file");
  assert.equal(fns.detectStreamFormat("https://proxy/stream-proxy?x=1", "hls"), "hls");
  assert.equal(fns.detectStreamFormat("https://x/live/123"), "stream");
});
test("cadeia de motores: um falhar nao declara a fonte morta", () => {
  const v = { canPlayType: () => "" };
  assert.deepEqual(fns.engineChain("hls", v), ["hls", "shaka", "native"]);
  assert.deepEqual(fns.engineChain("dash", v), ["shaka", "native"]);
  assert.deepEqual(fns.engineChain("mpegts", v), ["mpegts", "hls", "native"]);
  assert.deepEqual(fns.engineChain("file", v), ["native", "shaka"]);
  assert.deepEqual(fns.engineChain("stream", v),
    ["hls", "mpegts", "shaka", "native"]);
});
test("diagnostico separado por causa", () => {
  assert.equal(fns.diagnosePlaybackError({}, "http://x/a.m3u8").kind, "https");
  assert.equal(fns.diagnosePlaybackError({ status: 403 }, "https://x").kind, "autenticacao");
  assert.equal(fns.diagnosePlaybackError({ details: "manifestLoadError" }, "https://x").kind, "manifesto");
  assert.equal(fns.diagnosePlaybackError({ details: "fragLoadError" }, "https://x").kind, "segmento");
  assert.equal(fns.diagnosePlaybackError({ details: "bufferAppendError codec" }, "https://x").kind, "codec");
  assert.equal(fns.diagnosePlaybackError({ details: "Failed to fetch" }, "https://x").kind, "cors");
});
test("motores integrados lazy, sem extensao obrigatoria", () => {
  assert.match(app, /shaka-player@4\.10\.9\/dist\/shaka-player\.compiled\.js/);
  assert.match(app, /mpegts\.js@1\.7\.3\/dist\/mpegts\.js/);
  assert.match(app, /ensureShaka/); assert.match(app, /ensureMpegts/);
  assert.match(app, /starters\[chain\[idx\]\]\(src, nextEngine\)/);
  // rota reserva (proxy) so depois de todos os motores da rota
  assert.match(app, /idx < chain\.length[\s\S]{0,600}routeIndex < fallbackQueue\.length/);
  // filmes/series usam o mesmo player universal
  assert.match(app, /attachPlayer\(v, firstUrl, detectStreamFormat\(stream\.url\)/);
});
test("recuperacao automatica e controles", () => {
  assert.match(app, /armStallWatch/);
  assert.match(app, /retryParameters: \{ maxAttempts: 2/);
  assert.match(app, /recoverMediaError/);
  assert.match(app, /mountUniversalControls/);
  assert.match(app, /Qualidade: Auto/);
  assert.match(app, /setSubtitle/); assert.match(app, /setAudio/);
  assert.match(css, /\.universal-controls\{/);
  assert.match(sw, /maxflix-v89-player-universal|90-volume-player|91-busca-apk|92-botao-diminuir|93-vitalicia|94-otimizacao|95-setinhas-trilhas|96-busca-site|97-generos-filmes|98-qualidade-audio|99-sincronizando-canais|100-plataformas-demo|101-logo-pc|102-sem-globoplay|103-player-rapido|104-plataformas-centradas|105-player-pc|106-embed-player|107-overlay-apk|108-fontes-rapidas|109-tv-rapido|110-player-desktop|111-extensao-auto|112-auto-site|113-history-pc|114-windows-libvlc|115-tela-preta|116-layout-sem-rolagem|117-desktop-inicio|118-versoes-atuais|119-interface-moderna/);
});
test("nao mexeu em pagamento/assinatura/planos", () => {
  assert.doesNotMatch(app, /player-universal[\s\S]{0,80}mercado/i);
  assert.match(app, /price_cents: 999/);
});
