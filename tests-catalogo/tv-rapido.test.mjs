import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const app = readFileSync(new URL("../maxflix-publish/assets/app.js", import.meta.url), "utf8");
const sw = readFileSync(new URL("../maxflix-publish/sw.js", import.meta.url), "utf8");
const proxy = readFileSync(new URL("../supabase/functions/stream-proxy/index.ts", import.meta.url), "utf8");
const bundle = readFileSync(new URL("../functions-bundle/stream-proxy.ts", import.meta.url), "utf8");

// 30/12 22:45: History no PC "fica conferindo e nao da player igual
// no cel". Rota morta queimava 14s (proxy) + ate 30s (direto), com
// shaka/nativo repetindo a mesma URL bloqueada depois do Hls.js.

test("erro de rede pula os motores da mesma rota e cai na reserva", () => {
  assert.match(app, /routeDead: d\.type === H\.ErrorTypes\.NETWORK_ERROR/);
  assert.match(app, /routeDead: detail\.category === 1/); // shaka rede
  assert.match(app, /if \(err\?\.routeDead\) idx = chain\.length - 1;/);
  // codec/midia NAO marca routeDead: proximo motor ainda pode tocar
  assert.doesNotMatch(app, /MEDIA_ERROR[\s\S]{0,200}routeDead: true/);
});

test("prazos ao vivo curtos: rota 9s/10s, fonte 12s/16s", () => {
  assert.match(app, /opts\.live \? 9000 : 14000/);
  assert.match(app, /opts\.live \? 10000 : 30000/);
  assert.match(app, /item\?\.kind === "channel"[\s\S]{0,60}12000 : 16000/);
  assert.match(app, /manifestLoadingTimeOut: opts\.live \? 9000 : 8000/);
  assert.match(app, /fragLoadingTimeOut: opts\.live \? 12000 : 10000/);
});

test("entrega pre-buscada ao selecionar o canal, nao so no hover", () => {
  assert.match(app, /if \(!channelLocked\(e\)\) prefetchChannel\(e\);/);
});

test("proxy: playlist 6s e 2a chance so em bloqueio rapido", () => {
  for (const src of [proxy, bundle]) {
    assert.match(src, /u \? 20000 : 6000/);
    assert.match(src, /!\[401, 403, 429\]\.includes\(r\.status\)/);
    assert.doesNotMatch(src, /u \? 30000 : 12000/);
  }
});

test("cache v109", () => assert.match(sw, /maxflix-v109-tv-rapido|110-player-desktop|111-extensao-auto|112-auto-site|113-history-pc|114-windows-libvlc|115-tela-preta|116-layout-sem-rolagem|117-desktop-inicio|118-versoes-atuais|119-interface-moderna/));
