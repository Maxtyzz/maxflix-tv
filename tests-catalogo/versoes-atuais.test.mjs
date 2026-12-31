import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// Ordem permanente do usuário (31/12/2026): o site sempre aponta para as
// versões mais recentes do APK e do desktop. Ao sair versão nova, atualizar
// site + este teste no mesmo trabalho.
const app = readFileSync(new URL("../maxflix-publish/assets/app.js", import.meta.url), "utf8");
const appHtml = readFileSync(new URL("../maxflix-publish/app.html", import.meta.url), "utf8");
const sw = readFileSync(new URL("../maxflix-publish/sw.js", import.meta.url), "utf8");

test("site aponta para o APK mais recente (1.2.6) com SHA certo", () => {
  assert.match(app, /APK_FILE = "MaxFlix-TV-1\.2\.6\.apk"/);
  assert.match(app, /APK_SHA256 = "28a69b7532df2d90bc94b5f839904aab70469c4e4ec1ede829303e4cf1d346ae"/);
  assert.match(app, /Baixar o APK v1\.2\.6/);
  assert.match(appHtml, /Baixar o APK v1\.2\.6/);
  assert.match(appHtml, /downloads\/MaxFlix-TV-1\.2\.6\.apk\.b64\.part/);
  assert.match(appHtml, /28a69b7532df2d90bc94b5f839904aab70469c4e4ec1ede829303e4cf1d346ae/);
  assert.doesNotMatch(app + appHtml, /1\.2\.5/);
});

test("site aponta para o desktop mais recente (1.0.3) com SHA certo", () => {
  assert.match(app, /WIN_VERSION = "1\.0\.3"/);
  assert.match(app, /WIN_SHA256 = "eb3e91823f94bd5adf5f04636be3979888f8a4d01a864bb12f9c5d792286d5eb"/);
  assert.match(appHtml, /Baixar para Windows 10\/11 · v1\.0\.3 · 80,9 MB/);
  assert.match(appHtml, /eb3e91823f94bd5adf5f04636be3979888f8a4d01a864bb12f9c5d792286d5eb/);
  assert.doesNotMatch(app + appHtml, /7ce20f65|2bb61f7f/);
});

test("cache v118 versoes atuais", () => {
  assert.match(sw, /maxflix-v118-versoes-atuais/);
});
