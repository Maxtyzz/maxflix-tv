// Senha nos canais adultos (30/12 20:51): ele ativou os canais XXX
// da TV e pediu senha para liberar. Adultos fora da guia/busca/
// favoritos ate desbloquear com o PIN +18; entrega no servidor exige
// a sessao (adult_locked), inclusive para admin.
// Rodar: node --test tests-catalogo/senha-adultos.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const app = readFileSync(new URL(
  "../maxflix-publish/assets/app.js", import.meta.url), "utf8");
const sw = readFileSync(new URL(
  "../maxflix-publish/sw.js", import.meta.url), "utf8");
const entregar = readFileSync(new URL(
  "../supabase/functions/entregar-material/index.ts", import.meta.url), "utf8");
const bundle = readFileSync(new URL(
  "../functions-bundle/entregar-material.ts", import.meta.url), "utf8");

test("canal adulto identificado por categoria/grupo, so canal", () => {
  assert.match(app, /const ADULT_CHANNEL_RE = \/\(adultos\?\|xxx\|\\\+18\|onlyfans\|privacy\)\/i/);
  assert.match(app, /adult: isAdultChannel\(i\)/);
  assert.match(app, /adult: sources\.some\(\(x\) => x\.adult\)/);
});

test("guia esconde adultos sem senha e guia Adultos pede PIN", () => {
  assert.match(app, /const visibleEntries = \(\) => entries\.filter\(\(e\) => adultToken \|\| !e\.adult\)/);
  assert.match(app, /const ADULT_GUIDE = "🔞 Adultos"/);
  assert.match(app, /data-adult-unlock/);
  assert.match(app, /guide === "Todos" \? !e\.adult/);
  assert.match(app, /data-adult-lock/);
});

test("play e lista nativa nao abrem adulto bloqueado", () => {
  assert.match(app, /if \(e\.adult && !adultToken\)\s*\n\s*return openAdultPinModal/);
  assert.match(app, /\(adultToken \|\| !e\.adult\)\);/);
  assert.match(app, /if \(e\?\.adult && !adultToken\) return null;/);
});

test("PIN reusa area-adulta: cria na 1a vez e desbloqueia", () => {
  assert.match(app, /async function openAdultPinModal\(onUnlocked\)/);
  assert.match(app, /fn\("area-adulta", \{ action: "setup", age_confirmed: true,/);
  assert.match(app, /fn\("area-adulta", \{ action: "unlock", pin \}\)/);
  assert.match(app, /adult_session_token: adultToken/);
  // admin nao contorna adult_locked pela rota reserva
  assert.match(app, /if \(\/adult_locked\/\.test\(e\.message \|\| ""\)\) throw e;/);
});

test("bloqueia ao sair da TV e limpa cache de entrega", () => {
  assert.match(app, /const ADULT_ROUTES = \["adulto", "tv", "canais", "favoritos"\]/);
  assert.match(app, /deliveryCache\.clear\(\); \/\/ URL adulta/);
});

test("servidor: entregar-material exige sessao +18 p/ adulto", () => {
  for (const src of [entregar, bundle]) {
    assert.match(src, /isAdultChannel/);
    assert.match(src, /adult_session_token/);
    assert.match(src, /return json\(\{ error: "adult_locked" \}, 423\)/);
    assert.match(src, /from\("adult_sessions"\)/);
  }
});

test("cache novo p/ site e APK atualizarem", () => {
  assert.match(sw, /maxflix-v87-logo-apk|88-player-sobre-info|89-player-universal|90-volume-player|91-busca-apk|92-botao-diminuir|93-vitalicia|94-otimizacao|95-setinhas-trilhas|96-busca-site|97-generos-filmes|98-qualidade-audio|99-sincronizando-canais|100-plataformas-demo|101-logo-pc|102-sem-globoplay|103-player-rapido|104-plataformas-centradas|105-player-pc|106-embed-player|107-overlay-apk|108-fontes-rapidas|109-tv-rapido|110-player-desktop|111-extensao-auto|112-auto-site|113-history-pc|114-windows-libvlc|115-tela-preta|116-layout-sem-rolagem|117-desktop-inicio|118-versoes-atuais|119-interface-moderna/);
});
