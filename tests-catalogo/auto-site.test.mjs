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
  assert.match(app, /order\.length === 1 \|\| fastBlock/);
  assert.match(app, /\["rede", "autenticacao", "manifesto", "segmento"\]/);
  assert.match(sw, /maxflix-v112-auto-site|maxflix-v113-history-pc|maxflix-v114-windows-libvlc|115-tela-preta|maxflix-v115-tela-preta|maxflix-v116-layout-sem-rolagem|maxflix-v117-desktop-inicio|118-versoes-atuais|119-interface-moderna/);
  assert.match(index, /20261230autosite1|20261230historypc1|20261230windows1|20261230telapreta1|20261230semrolagem1|20261231desktopinicio1|20261231versoes1|20261231interface1/);
});
