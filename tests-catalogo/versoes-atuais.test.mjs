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

test("site aponta para o desktop mais recente (1.0.4) com SHA certo", () => {
  assert.match(app, /WIN_VERSION = "1\.0\.4"/);
  assert.match(app, /WIN_SHA256 = "3c14da24e40fecd9f81d77ec75118b44f5d58110b192274e83ba86f5389f82ee"/);
  assert.match(appHtml, /Baixar para Windows 10\/11 · v1\.0\.4 · 80,9 MB/);
  assert.match(appHtml, /3c14da24e40fecd9f81d77ec75118b44f5d58110b192274e83ba86f5389f82ee/);
  assert.doesNotMatch(app + appHtml, /7ce20f65|2bb61f7f|eb3e9182/);
});

test("cache v119 interface moderna", () => {
  assert.match(sw, /maxflix-v119-interface-moderna/);
});
