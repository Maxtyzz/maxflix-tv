import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const app = readFileSync(new URL("../maxflix-publish/assets/app.js", import.meta.url), "utf8");
const css = readFileSync(new URL("../maxflix-publish/assets/style.css", import.meta.url), "utf8");
const index = readFileSync(new URL("../maxflix-publish/index.html", import.meta.url), "utf8");
const appHtml = readFileSync(new URL("../maxflix-publish/app.html", import.meta.url), "utf8");
const sw = readFileSync(new URL("../maxflix-publish/sw.js", import.meta.url), "utf8");

test("v119 interface moderna: foco forte, paineis translucidos, cara da Max", () => {
  assert.match(sw, /maxflix-v119-interface-moderna/);
  assert.match(css, /outline:4px solid var\(--red2\)/);
  assert.match(css, /\.poster:focus-visible[^{]*\{transform:scale\(1\.045\)/);
  assert.match(css, /\.tv-row\.active/);
  assert.match(css, /backdrop-filter:blur\(14px\)/);
  assert.match(css, /--red:#EF233C/); // identidade preto/vermelho intacta
});
test("uma so Configuracoes no topo (sem duplicada)", () => {
  const top = index.slice(index.indexOf('<header class="top">'), index.indexOf('</header>'));
  assert.equal((top.match(/Configurações/g) || []).length, 1);
});
test("sem texto de demonstracao de 60 segundos na interface do cliente", () => {
  assert.doesNotMatch(app, /demonstração gratuita de \$\{|Demo liberada|Demo grátis/);
  assert.match(app, /Liberado para conhecer/);
  assert.match(app, /experimente 1 hora grátis/i);
});
test("card da extensao fora do download; APK e Windows ficam", () => {
  assert.doesNotMatch(app, /id="ext-btn"/);
  assert.doesNotMatch(appHtml, /id="ext"|Baixar a extensão/);
  assert.match(app, /APK Android \+ TV \(v1\.2\.6\)/);
  assert.match(app, /Windows 10\/11 \(PC\)/);
});
