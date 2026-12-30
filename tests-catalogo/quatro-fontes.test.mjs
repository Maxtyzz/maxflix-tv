// History FHD: 4 fontes e nenhuma respondeu. Causas corrigidas:
// direto sem CORS insistido primeiro + teto de 7s menor que os 8s que
// o proxy espera a playlist do fornecedor.
// Rodar: node --test tests-catalogo/quatro-fontes.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const app = readFileSync(new URL("../maxflix-publish/assets/app.js", import.meta.url), "utf8");
const entregar = readFileSync(new URL("../functions-bundle/entregar-material.ts", import.meta.url), "utf8");
const proxy = readFileSync(new URL("../functions-bundle/stream-proxy.ts", import.meta.url), "utf8");

test("proxy primeiro, direto só se já provou neste aparelho", () => {
  assert.match(app, /routePref\(src\.id\) !== "direct"/);
  assert.match(app, /attachPlayer\(video, proxyFirst \? d\.proxy_url : d\.url/);
});
test("prazo por rota maior que a espera da playlist no proxy", () => {
  assert.match(app, /timeoutMs: sources\.length > 1 \? 12000 : 20000/);
  assert.match(app, /armDeadline\(\)/);
  assert.match(proxy, /AbortSignal\.timeout\(u \? 30000 : 8000\)/);
});
test("entrega sempre manda proxy_url e proxy assina segmento de CDN", () => {
  assert.match(entregar, /proxy_url: proxyUrl/);
  assert.match(proxy, /usig/);
  assert.match(proxy, /validSegment/);
});
