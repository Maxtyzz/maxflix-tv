// PIN adultos "Failed to send a request to the Edge Function"
// (30/12 21:58): a area-adulta PUBLICADA era versao antiga e respondia
// Access-Control-Allow-Origin com caminho
// ("https://maxtyzz.github.io/maxflix-tv/"), que o navegador rejeita
// (origem real e "https://maxtyzz.github.io") -> functions.invoke
// falha na rede antes de ler qualquer resposta. As outras funcoes ja
// respondiam a origem certa. A correcao e republicar a area-adulta a
// partir de functions-bundle/area-adulta.ts (colar inteiro no editor
// do Supabase, Verify JWT ON); este teste trava a origem do CORS na
// fonte e no bundle para nunca voltar o caminho.
// Rodar: node --test tests-catalogo/pin-adultos-cors.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const plans = readFileSync(new URL(
  "../supabase/functions/_shared/plans.ts", import.meta.url), "utf8");
const bundle = readFileSync(new URL(
  "../functions-bundle/area-adulta.ts", import.meta.url), "utf8");
const config = readFileSync(new URL(
  "../supabase/config.toml", import.meta.url), "utf8");

// Mesma extracao de origem do _shared/plans.ts.
const originOf = (u) => u.replace(/\/$/, "")
  .replace(/(https?:\/\/[^/]+).*/, "$1");

test("CORS sai so a origem, sem caminho do PUBLIC_URL", () => {
  assert.equal(originOf("https://maxtyzz.github.io/maxflix-tv/"),
    "https://maxtyzz.github.io");
  assert.equal(originOf("https://maxtyzz.github.io/maxflix-tv"),
    "https://maxtyzz.github.io");
  assert.equal(originOf("https://maxtyzz.github.io/"),
    "https://maxtyzz.github.io");
});

test("fonte e bundle da area-adulta usam a extracao de origem", () => {
  const re = /"Access-Control-Allow-Origin": \(\(\(globalThis as any\)\.Deno\?\.env\.get\("PUBLIC_URL"\) \?\? "\*"\)\.replace\(\/\\\/\$\/,""\)\.replace\(\/\(https\?:\\\/\\\/\[\^\/\]\+\)\.\*\/,"\$1"\)\)/;
  assert.match(plans, re);
  assert.match(bundle, re);
});

test("bundle area-adulta auto-contido e com o PIN atual", () => {
  assert.doesNotMatch(bundle, /from "\.\.\/_shared\//);
  assert.match(bundle, /getUser\(jwt\)/);
  assert.match(bundle, /profile_lookup_failed/);
  assert.match(bundle, /pin_not_set/);
  assert.match(bundle, /adult_locked/);
  assert.equal((bundle.match(/Deno\.serve/g) || []).length, 1);
});

test("Verify JWT da area-adulta travado ON no config", () => {
  assert.match(config, /\[functions\.area-adulta\]\s*\nverify_jwt = true/);
});
