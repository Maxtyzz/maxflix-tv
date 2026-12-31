// Canais sumiram (foto 30/12 17:29: guia só com 2 de demonstração):
// grade busca função catalogo e direto (RLS) EM PARALELO, primeiro
// com canais vence; vazia tenta de novo; guia avisa "carregando".
// Rodar: node --test tests-catalogo/canais-voltam.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const app = readFileSync(new URL(
  "../maxflix-publish/assets/app.js", import.meta.url), "utf8");
const sw = readFileSync(new URL(
  "../maxflix-publish/sw.js", import.meta.url), "utf8");

test("grade em paralelo: catalogo e direto, primeiro com canais vence", () => {
  assert.match(app, /async function fetchGradeDirect\(kind = null\)/);
  assert.match(app, /const viaFn = withTimeout\(fn\("catalogo", kind \? \{ kind \} : \{\}\), 20000/);
  assert.match(app, /const viaDirect = fetchGradeDirect\(kind\)/);
  assert.match(app, /for \(const p of \[viaFn, viaDirect\]\)/);
  // sequencial antigo (7s e só depois fallback) não volta
  assert.doesNotMatch(app, /withTimeout\(fn\("catalogo"\), 7000/);
});

test("grade vazia tenta de novo uma vez antes de só demo", () => {
  assert.match(app, /if \(!catalog\.length\) \{[\s\S]*?setTimeout\(r, 1800\)[\s\S]*?catalog = buildGrade\(await fetchGrade\(\)\)/);
});

test("guia avisa carregando e some quando canais chegam", () => {
  assert.match(app, /Sincronizando canais…/);
  assert.match(app, /\} else note\.hidden = true;/);
  assert.match(sw, /maxflix-v(?:6[4-9]|7[0-9]|8[0-9]|9[0-9]|10[0-9]|11[0-9])-/);
});

test("direto p/ não-admin não vaza canal só-admin na grade", () => {
  assert.match(app, /return isAdmin\(\) \? items\s*\n?\s*: items\.filter\(\(i\) => \["subscriber", "free"\]\.includes\(i\.access_level\)\)/);
});
