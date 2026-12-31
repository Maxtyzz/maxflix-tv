// Vitalicia bloqueada (print dele 30/12 21:41): Configuracoes mostrava
// Admin - Vitalicia, mas Fish TV pedia "Assinar para assistir".
// Causa: render inicial buscava a grade antes do loadMe; accessible
// nascia false e ficava preso no cache channelCatalog.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const app = readFileSync(new URL("../maxflix-publish/assets/app.js", import.meta.url), "utf8");
const sw = readFileSync(new URL("../maxflix-publish/sw.js", import.meta.url), "utf8");

test("grade espera o perfil antes de normalizar accessible", () => {
  const channels = app.slice(app.indexOf("async function ensureChannels"),
    app.indexOf("async function ensureCatalog"));
  const catalog = app.slice(app.indexOf("async function ensureCatalog"),
    app.indexOf("function parseM3U"));
  assert.ok(channels.indexOf("await ensureMe()") <
    channels.indexOf("if (channelCatalog?.length)"));
  assert.ok(catalog.indexOf("await ensureMe()") <
    catalog.indexOf("if (catalog.length)"));
  assert.match(app, /const ensureMe = \(\) => mePromise \?\?= loadMe\(\)/);
  assert.match(app, /ensureMe\(\)\.then\(\(\) => \{ if \(!\["inicio"/);
});

test("mudou identidade/papel/assinatura, cache da grade cai", () => {
  const loadMe = app.slice(app.indexOf("async function loadMe"),
    app.indexOf("const activeSub"));
  assert.match(loadMe, /before !== after/);
  assert.match(loadMe, /catalog = \[\]; channelCatalog = null;/);
});

test("trava do canal confere admin/assinante na hora", () => {
  assert.match(app,
    /const channelLocked = \(i\) => !i\.accessible && !isAdmin\(\) && !activeSub\(\);/);
  assert.equal((app.match(/if \(!e\.demo && channelLocked\(e\)\)/g) || []).length, 2);
  assert.doesNotMatch(app, /if \(!e\.demo && !e\.accessible\)/);
  assert.match(app, /const locked = channelLocked\(i\);/);
});

test("cache novo da vitalicia", () => {
  assert.match(sw, /maxflix-(?:v9[3-9]|v10[0-9]|v11[0-9])-/);
});
