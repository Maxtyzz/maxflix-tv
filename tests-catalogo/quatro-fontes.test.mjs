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

test("sem sondagem, uma rota por vez; rota provada entra primeiro", () => {
  assert.doesNotMatch(app, /probeManifest|raceRoute/);
  assert.match(app, /routeOrder\(d, src\.id\)/);
  assert.match(app, /attachPlayer\(video, firstUrl, d\.type, fallbackQueue/);
});
test("prazo por rota maior que a espera da playlist no proxy", () => {
  assert.match(app, /sources\.length > 1 \? 12000 : 16000[\s\S]{0,80}sources\.length > 1 \? 20000 : 30000/);
  assert.match(app, /armDeadline\(budget, \(\) => nextEngine/);
  assert.match(proxy, /setTimeout\(\(\) => ctrl\.abort\(\), u \? 20000 : 6000\)/);
});
test("entrega sempre manda proxy_url e proxy assina segmento de CDN", () => {
  assert.match(entregar, /proxy_url: proxyUrl/);
  assert.match(proxy, /usig/);
  assert.match(proxy, /validSegment/);
});
