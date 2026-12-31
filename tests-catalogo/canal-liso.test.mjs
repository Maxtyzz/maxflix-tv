// Canal liso/rápido: pré-busca, rota lembrada, fail-fast e HLS enxuto.
// Rodar: node --test tests-catalogo/canal-liso.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const app = readFileSync(new URL("../maxflix-publish/assets/app.js", import.meta.url), "utf8");
const proxy = readFileSync(new URL("../supabase/functions/stream-proxy/index.ts", import.meta.url), "utf8");
const bundle = readFileSync(new URL("../functions-bundle/stream-proxy.ts", import.meta.url), "utf8");

test("clique não espera entrega de novo: cache + pré-busca na guia", () => {
  assert.match(app, /deliveryCache/);
  assert.match(app, /b\.onpointerenter = b\.onfocus/);
  assert.match(app, /prefetchChannel\(entryOf/);
});
test("rota que funcionou entra primeiro e erro de rede cai já p/ proxy", () => {
  assert.doesNotMatch(app, /probeManifest|raceRoute/);
  assert.match(app, /return \[d\.proxy_url, d\.url\]/);
  assert.match(app, /saveRoutePref\(src\.id/);
  assert.match(app, /NETWORK_ERROR && netRetries < 1/); // rede: recupera/troca de motor-rota
  assert.match(app, /sources\.length > 1 \? 12000 : 16000[\s\S]{0,80}sources\.length > 1 \? 20000 : 30000/);
});
test("HLS abre rápido e sobe qualidade sozinho", () => {
  assert.match(app, /liveSyncDurationCount: 2/);
  assert.match(app, /startFragPrefetch: true/);
  assert.match(app, /manifestLoadingTimeOut: opts\.live \? 9000 : 8000/);
  assert.match(app, /inst\.nextLevel = start/);
  assert.match(app, /video\.oncanplay = ok/);
});
test("proxy não consulta banco por segmento e não pendura no fornecedor", () => {
  for (const src of [proxy, bundle]) {
    assert.match(src, /materialCache/);
    assert.match(src, /setTimeout\(\(\) => ctrl\.abort\(\), u \? 20000 : 6000\)/);
    assert.match(src, /Cache-Control", "private, max-age=60"/);
  }
});
