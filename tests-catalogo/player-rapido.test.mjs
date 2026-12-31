import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const app = readFileSync(new URL("../maxflix-publish/assets/app.js", import.meta.url), "utf8");
const sw = readFileSync(new URL("../maxflix-publish/sw.js", import.meta.url), "utf8");

test("biblioteca HLS pre-carrega ocioso e na intencao, nao so no clique", () => {
  assert.match(app, /function preloadPlayerLib\(\)/);
  assert.match(app, /requestIdleCallback/);
  assert.match(app, /data-addon-stream/);
  assert.match(app, /pointerover.*intent|intent.*pointerover/s);
  assert.match(app, /perfProfile\.slow/); // saveData/2G nao pre-carrega
});

test("prazo total da fonte compartilhado entre motores", () => {
  assert.match(app, /deadlineAt/);
  assert.match(app, /const left = deadlineAt - Date\.now\(\)/);
  assert.match(app, /deadlineAt = 0; deadlineExtensions = 0; \/\/ rota reserva/);
});

test("fonte morta de filme troca em 10s havendo outra; timeouts HLS menores", () => {
  assert.match(app, /candidates\.length > 1 \? 10000 : 20000/);
  assert.match(app, /manifestLoadingTimeOut: opts\.live \? 9000 : 8000/);
  assert.match(app, /fragLoadingTimeOut: opts\.live \? 12000 : 10000/);
});

test("fontes pre-buscadas ao abrir a ficha, clique usa cache", () => {
  assert.match(app, /const fetchStreams = \(streamId\) =>/);
  assert.match(app, /if \(!reason\) \{[\s\S]*?fetchStreams\(mainBtn\.dataset\.addonStream\)/);
  assert.match(app, /const streams = await fetchStreams\(btn\.dataset\.addonStream\)/);
});

test("cache v103", () => assert.match(sw, /maxflix-v103-player-rapido|104-plataformas-centradas|105-player-pc|106-embed-player|107-overlay-apk|108-fontes-rapidas|109-tv-rapido|110-player-desktop|111-extensao-auto|112-auto-site|113-history-pc|114-windows-libvlc|115-tela-preta|116-layout-sem-rolagem|117-desktop-inicio|118-versoes-atuais|119-interface-moderna/));
