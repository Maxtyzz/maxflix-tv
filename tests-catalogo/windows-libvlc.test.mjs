import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const app = readFileSync(new URL("../maxflix-publish/assets/app.js", import.meta.url), "utf8");
const appHtml = readFileSync(new URL("../maxflix-publish/app.html", import.meta.url), "utf8");
const sw = readFileSync(new URL("../maxflix-publish/sw.js", import.meta.url), "utf8");

test("cache v114+", () => assert.match(sw, /maxflix-v114-windows-libvlc|115-tela-preta|maxflix-v115-tela-preta|maxflix-v116-layout-sem-rolagem|maxflix-v117-desktop-inicio|118-versoes-atuais|119-interface-moderna/));

test("card Windows na guia Download com versao, tamanho e SHA", () => {
  assert.match(app, /Windows 10\/11 \(PC\)/);
  assert.match(app, /Baixar para Windows/);
  assert.match(app, /WIN_SHA256 = "3c14da24[0-9a-f]{56}"/);
  assert.match(app, /releases\/latest\/download\/MaxFlix-TV-Setup\.exe/);
  assert.match(app, /quem já assina não paga de novo/);
  // Cards existentes preservados.
  assert.match(app, /APK Android \+ TV \(v1\.2\.6\)/);
  assert.doesNotMatch(app, /Extensão do Chrome\/Edge — PC igual ao APK/); // card removido a pedido dele 31/12 00:04
});

test("app.html tem botao Windows e SHA", () => {
  assert.match(appHtml, /Baixar para Windows 10\/11 · v1.0.4/);
  assert.match(appHtml, /MaxFlix-TV-Setup\.exe/);
  assert.match(appHtml, /3c14da24[0-9a-f]{56}/);
  assert.match(appHtml, /Baixar o APK v1\.2\.6/);
});

test("payload nativo leva Referer e User-Agent da fonte", () => {
  assert.match(app, /referer: d\.referer \|\| src\?\.referer/);
  assert.match(app, /user_agent: d\.user_agent \|\| src\?\.user_agent/);
});

test("home (inicio) tem card e botoes de download Windows ao lado do APK", () => {
  const inicio = app.slice(app.indexOf("function pageInicio"), app.indexOf("let homeHeroTimer"));
  assert.match(inicio, /home-quick-windows/);
  assert.match(inicio, /Baixe a MaxFlix para PC/);
  assert.match(inicio, /Baixar para Windows · \$\{WIN_SIZE\}/);
  assert.match(inicio, /href="\$\{WIN_URL\}">↓ Baixar para Windows/);
  assert.match(inicio, /Baixar o APK v1\.2\.6/);
  assert.match(inicio, /Assine a partir de/);
});
