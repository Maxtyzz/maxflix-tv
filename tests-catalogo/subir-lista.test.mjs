// subir-lista: dedupe na lista + existente vira update (upsert), nunca
// insert puro contra materials_url_unique.
// Rodar: node --test tests-catalogo/subir-lista.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parseM3uReport, parseJsonReport, summarize }
  from "../supabase/functions/_shared/catalog.ts";

const fn = readFileSync(new URL(
  "../supabase/functions/subir-lista/index.ts", import.meta.url), "utf8");
const bundle = readFileSync(new URL(
  "../functions-bundle/subir-lista.ts", import.meta.url), "utf8");
const app = readFileSync(new URL(
  "../maxflix-publish/assets/app.js", import.meta.url), "utf8");

const M3U = `#EXTM3U
#EXTINF:-1 tvg-id="a" group-title="Geral",Canal Novo
https://cdn.exemplo.com/novo.m3u8
#EXTINF:-1 tvg-id="b" group-title="Geral",Canal Existente
https://cdn.exemplo.com/existente.m3u8
#EXTINF:-1 group-title="Geral",Repetido na lista
https://cdn.exemplo.com/novo.m3u8
#EXTINF:-1 group-title="Geral",Inseguro
http://cdn.exemplo.com/http.m3u8
`;

test("novo adiciona, existente atualiza, repetido na lista ignora", () => {
  const items = parseM3uReport(M3U, true,
    new Set(["https://cdn.exemplo.com/existente.m3u8"]));
  assert.deepEqual(items.map((i) => i.status),
    ["imported", "updated", "duplicate", "incompatible"]);
  const s = summarize(items);
  assert.equal(s.added, 1); assert.equal(s.updated, 1);
  assert.equal(s.ignored, 2); assert.equal(s.imported, 2);
  assert.equal(s.excluded, 2); assert.equal(s.found, 4);
});

test("URL existente sem normalização no banco ainda casa (update)", () => {
  const items = parseM3uReport(M3U, true,
    new Set(["  https://CDN.exemplo.com:443/existente.m3u8 "]));
  assert.equal(items[1].status, "updated");
});

test("sem direitos confirmados: existente NÃO é atualizado nem apagado", () => {
  const items = parseM3uReport(M3U, false,
    new Set(["https://cdn.exemplo.com/existente.m3u8"]));
  assert.equal(items[1].status, "pending_authorization");
  assert.match(items[1].reason, /NÃO foi alterado/);
  assert.equal(summarize(items).updated, 0);
});

test("JSON: mesmo comportamento", () => {
  const items = parseJsonReport(JSON.stringify([
    { name: "A", url: "https://x.com/a.m3u8" },
    { name: "A2", url: "https://x.com/a.m3u8" },
    { name: "B", url: "https://x.com/b.m3u8" },
  ]), true, new Set(["https://x.com/b.m3u8"]));
  assert.deepEqual(items.map((i) => i.status),
    ["imported", "duplicate", "updated"]);
});

test("gravação é upsert na URL em todos os caminhos (sem insert puro)", () => {
  for (const src of [fn, bundle]) {
    assert.match(src, /\.upsert\(batch, \{ onConflict: "url" \}\)/);
    assert.match(src, /\.upsert\(batch\.map\(legacyOf\), \{ onConflict: "url" \}\)/);
    // insert em lote proibido; o linha-a-linha tem fallback conflito->update
    assert.doesNotMatch(src, /\.insert\(legacy\)/);
    assert.match(src, /res\.error && !prev/);
    // existentes paginados, sem o teto escondido do limit(5000)
    assert.match(src, /\.range\(from, from \+ 999\)/);
    assert.doesNotMatch(src, /\.limit\(5000\)/);
  }
  // fallback do frontend idem
  assert.doesNotMatch(app, /insert\(legacy\)/);
  assert.match(app, /upsert\(legacy, \{ onConflict: "url" \}\)/);
});

test("bundle sem import relativo/remoto e com a lógica nova", () => {
  assert.doesNotMatch(bundle, /from\s+["']\.\.?\//);
  assert.doesNotMatch(bundle, /raw\.githubusercontent/);
  assert.match(bundle, /status: "updated"/);
});
