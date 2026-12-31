import test from "node:test"; import assert from "node:assert"; import fs from "node:fs";
const read = (p) => fs.readFileSync(new URL(p, import.meta.url), "utf8");
const app = read("../maxflix-publish/assets/app.js");
const sw = read("../maxflix-publish/sw.js");
const index = read("../maxflix-publish/index.html");

test("auto-site v112: fila automatica extensao -> proxy -> direto", () => {
  assert.match(app, /const fallbackQueue = \(Array\.isArray\(fallbackUrl\)/);
  assert.match(app, /routeIndex < fallbackQueue\.length/);
  assert.match(app, /fallbackQueue = \[d\.proxy_url/);
  assert.match(app, /useExt && \/\^https:\/i\.test\(stream\.url\)/);
  assert.match(app, /currentRoute = \(\) => currentViaExtension \? "extension"/);
});

test("auto-site v112: ponte que aparece no meio refaz sozinha", () => {
  assert.match(app, /function waitForExtension/);
  assert.match(app, /await waitForExtension\(700, true\)/);
  assert.match(app, /appeared && !extensionAtStart/);
  assert.match(app, /extRetried = true; idx = 0; return attempt\(\);/);
});

test("auto-site v112: canal fonte unica ganha segunda passada com proxy novo", () => {
  assert.match(app, /item\?\.kind === "channel" && order\.length === 1/);
  assert.match(app, /\["rede", "autenticacao", "manifesto", "segmento"\]/);
  assert.match(sw, /maxflix-v112-auto-site/);
  assert.match(index, /20261230autosite1/);
});
