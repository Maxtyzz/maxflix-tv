// Nenhum canal TV (30/12 17:44): lista nova tem 21.618 itens
// (17.962 filmes, 12 MB na funcao catalogo); guia esperava tudo,
// os dois caminhos estouravam o prazo e sobrava so a demonstracao.
// Direto p/ visitante ainda pedia coluna sem grant anon (401).
// Correcao: guia pede so kind=channel, colunas publicas p/ anon,
// paginas em paralelo e filtro kind tambem no cliente.
// Rodar: node --test tests-catalogo/canais-tv.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const app = readFileSync(new URL(
  "../maxflix-publish/assets/app.js", import.meta.url), "utf8");
const sw = readFileSync(new URL(
  "../maxflix-publish/sw.js", import.meta.url), "utf8");
const fnSrc = readFileSync(new URL(
  "../supabase/functions/catalogo/index.ts", import.meta.url), "utf8");
const bundle = readFileSync(new URL(
  "../functions-bundle/catalogo.ts", import.meta.url), "utf8");

test("guia de TV pede so canais, nao o catalogo inteiro", () => {
  assert.match(app, /async function ensureChannels\(\)/);
  assert.match(app, /fetchGrade\("channel"\)/);
  assert.match(app, /catalogItems = await ensureChannels\(\)/);
  assert.doesNotMatch(app,
    /catalogItems = \(await ensureCatalog\(\)\)\.filter/);
});

test("filtro kind tambem no cliente (funcao antiga devolve filmes)", () => {
  assert.match(app,
    /buildGrade\(list\.filter\(\(i\) => i\.kind === "channel"\)\)/);
});

test("direto visitante usa colunas publicas, sem 401 de grant", () => {
  assert.match(app, /const GRADE_COLS_PUBLIC = /);
  assert.match(app, /user \? GRADE_COLS : GRADE_COLS_PUBLIC/);
  const pub = app.match(/const GRADE_COLS_PUBLIC = "([^"]+)" \+\s*"([^"]+)"/);
  assert.ok(pub && !/import_status|rights_verified_at/.test(pub[1] + pub[2]));
});

test("paginas da grade em paralelo com count exato", () => {
  assert.match(app, /count: "exact"/);
  assert.match(app, /Promise\.all\(starts\.map\(\(from\) => page\(from\)\)\)/);
  assert.match(app, /if \(kind\) q = q\.eq\("kind", kind\)/);
});

test("funcao catalogo aceita kind e filtra no servidor", () => {
  for (const src of [fnSrc, bundle]) {
    assert.match(src, /\["channel", "movie", "series"\]\.includes\(body\?\.kind\)/);
    assert.match(src, /if \(kind && !legacy\) q = q\.eq\("kind", kind\)/);
  }
});

test("cache novo p/ guia atualizar", () => {
  assert.match(sw, /maxflix-v(?:6[7-9]|7[0-9]|8[0-9]|9[0-9]|10[0-9]|11[0-9])-/);
});
