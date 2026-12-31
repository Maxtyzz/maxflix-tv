// Sem baixar filme (foto 30/12 17:34: menu do player com "Baixar"):
// todo <video> com controlsList="nodownload" e sem menu de contexto
// (botão direito "salvar vídeo como" também some).
// Rodar: node --test tests-catalogo/sem-download.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const app = readFileSync(new URL(
  "../maxflix-publish/assets/app.js", import.meta.url), "utf8");
const sw = readFileSync(new URL(
  "../maxflix-publish/sw.js", import.meta.url), "utf8");

test("todo video sem opcao de baixar", () => {
  const videos = app.match(/<video\b[^>]*>/g) || [];
  assert.ok(videos.length >= 5, `esperava >=5 videos, achei ${videos.length}`);
  for (const tag of videos) {
    assert.match(tag, /controlsList="nodownload"/, tag);
    assert.match(tag, /oncontextmenu="return false"/, tag);
  }
});

test("player de filme/addon e catalogo incluidos", () => {
  assert.match(app, /<video controlsList="nodownload"[^>]*controls playsinline preload="auto">/);
  assert.match(app, /<video controlsList="nodownload"[^>]*id="player" controls/);
  assert.match(sw, /maxflix-v(?:6[4-9]|7[0-9]|8[0-9]|9[0-9]|10[0-9]|11[0-9])-/);
});
