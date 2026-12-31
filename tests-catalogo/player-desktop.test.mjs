// Player desktop (30/12 22:52): celular/TV tocavam, navegador
// Windows falhava. Deteccao de recursos (MediaSource, H.264/H.265/AAC,
// hardware via decodingInfo, autoplay), cadeia so com motor viavel,
// autoplay barrado nao vira sucesso, erro real de cada tentativa
// registrado. Mobile preservado; pagamento/planos/catalogo intocados.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const app = readFileSync(new URL("../maxflix-publish/assets/app.js", import.meta.url), "utf8");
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
  ["let playerCapsCache = null;",
   grab("playerCapabilities"), grab("codecPlayable"),
   grab("engineChain"),
   "return { playerCapabilities, codecPlayable, engineChain };"]
   .join("\n"))();

const chromeWin = { mse: true, nativeHls: false, h264: true,
  hevc: false, aac: true, desktop: true, windows: true };
const android = { mse: true, nativeHls: false, h264: true,
  hevc: true, aac: true, desktop: false, windows: false };
const ios = { mse: false, nativeHls: true, h264: true,
  hevc: true, aac: true, desktop: false, windows: false };
const semMse = { mse: false, nativeHls: false, h264: true,
  hevc: false, aac: true, desktop: true, windows: true };

test("cadeia desktop: HLS.js/Shaka/MPEGTS/nativo conforme formato", () => {
  assert.deepEqual(fns.engineChain("hls", null, chromeWin),
    ["hls", "shaka", "native"]);
  assert.deepEqual(fns.engineChain("dash", null, chromeWin),
    ["shaka", "native"]);
  assert.deepEqual(fns.engineChain("mpegts", null, chromeWin),
    ["mpegts", "hls", "native"]);
  assert.deepEqual(fns.engineChain("file", null, chromeWin),
    ["native", "shaka"]);
  assert.deepEqual(fns.engineChain("embed", null, chromeWin), ["embed"]);
});

test("sem MediaSource motor MSE nem entra na fila", () => {
  assert.deepEqual(fns.engineChain("hls", null, semMse), ["native"]);
  assert.deepEqual(fns.engineChain("dash", null, semMse), ["native"]);
  assert.deepEqual(fns.engineChain("stream", null, semMse), ["native"]);
});

test("mobile preservado: Android MSE igual, iOS nativo primeiro", () => {
  assert.deepEqual(fns.engineChain("hls", null, android),
    ["hls", "shaka", "native"]);
  assert.deepEqual(fns.engineChain("hls", null, ios), ["native"]);
  assert.deepEqual(fns.engineChain("embed", null, null), ["embed"]);
});

test("codec: HEVC barrado sem suporte, H.264/AAC liberados", () => {
  assert.equal(fns.codecPlayable("hev1.1.6.L93.B0", chromeWin), false);
  assert.equal(fns.codecPlayable("hvc1.1.6.L93.B0", android), true);
  assert.equal(fns.codecPlayable("avc1.640028,mp4a.40.2", chromeWin), true);
  assert.equal(fns.codecPlayable("", chromeWin), true); // sem info nao barra
  assert.equal(fns.codecPlayable(null, chromeWin), true);
});

test("deteccao le MediaSource, codecs, hardware e autoplay", () => {
  assert.match(app, /MediaSource\.isTypeSupported/);
  assert.match(app, /avc1\.640028/);
  assert.match(app, /hev1\.1\.6\.L93\.B0/);
  assert.match(app, /mp4a\.40\.2/);
  assert.match(app, /mediaCapabilities\?\.decodingInfo/);
  assert.match(app, /powerEfficient/);
  assert.match(app, /getAutoplayPolicy/);
  assert.match(app, /preferredVideoCodecs/);
  assert.match(app, /autoLevelCapping/);
  assert.match(app, /codec-nao-suportado/);
});

test("autoplay barrado: tenta mutado, desmuta no gesto, sem falso ok", () => {
  assert.match(app, /NotAllowedError/);
  assert.match(app, /autoplayMuted = true; video\.muted = true/);
  assert.match(app, /onAutoplayBlocked/);
  assert.doesNotMatch(app,
    /if \(err\?\.name === "NotAllowedError"\) ok\(\)/);
});

test("erro real de cada tentativa registrado e devolvido", () => {
  assert.match(app, /const attempts = \[\]/);
  assert.match(app, /logAttempt\(chain\[/);
  assert.match(app, /\{ diagnosis: diag, attempts, caps \}/);
  assert.match(app, /opts\.onAttempt/);
});

test("cache v110", () =>
  assert.match(sw, /maxflix-v(110-player-desktop|111-extensao-auto|112-auto-site|113-history-pc|114-windows-libvlc|115-tela-preta|116-layout-sem-rolagem|117-desktop-inicio|118-versoes-atuais|119-interface-moderna)/));
