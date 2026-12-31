import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const app = readFileSync(new URL("../maxflix-publish/assets/app.js", import.meta.url), "utf8");
const sw = readFileSync(new URL("../maxflix-publish/sw.js", import.meta.url), "utf8");
const proxy = readFileSync(new URL("../supabase/functions/stream-proxy/index.ts", import.meta.url), "utf8");
const bundle = readFileSync(new URL("../functions-bundle/stream-proxy.ts", import.meta.url), "utf8");

// 30/12 23:10: History Channel 2 fontes "Transmissao indisponivel"
// no PC, tocando no celular (APK direto).

test("progresso real estende o prazo da rota (cadeia do proxy)", () => {
  assert.match(app, /const extendDeadline = \(\) => \{/);
  assert.match(app, /deadlineExtensions >= 2/);
  assert.match(app, /Events\.LEVEL_LOADED, \(\) => extendDeadline\(\)/);
  assert.match(app, /Events\.FRAG_LOADED, \(\) => extendDeadline\(\)/);
  assert.match(app, /MANIFEST_PARSED, \(e, d\) => \{\s*extendDeadline\(\);/);
  // erro explicito continua caindo na hora, sem esperar prazo
  assert.match(app, /if \(err\?\.routeDead\) idx = chain\.length - 1;/);
});

test("segunda passada tambem p/ 2 fontes em bloqueio rapido", () => {
  assert.match(app, /const fastBlock = \(firstErr\?\.attempts \|\| \[\]\)\.some/);
  assert.match(app, /order\.length === 1 \|\| fastBlock/);
  assert.match(app, /setTimeout\(r, 1500\)/); // libera conexao unica
});

test("proxy: desconexao do cliente mata o upstream (conexao unica)", () => {
  for (const src of [proxy, bundle])
    assert.match(src, /req\.signal\.addEventListener\("abort", \(\) => ctrl\.abort\(\)/);
});

test("proxy: cookie do fornecedor guardado por sessao de entrega", () => {
  for (const src of [proxy, bundle]) {
    assert.match(src, /const cookieJar = new Map/);
    assert.match(src, /headers\.Cookie = jar\.cookie/);
    assert.match(src, /jarStore\(jarKey, r\)/);
  }
});

test("proxy: variantes UA/Referer em bloqueio, corpo com prazo", () => {
  for (const src of [proxy, bundle]) {
    assert.match(src, /\{ ua: playerUA, ref: "" \}/);
    assert.match(src, /\{ ua: browserUA, ref: "" \}/);
    assert.match(src, /const readText = async/);
    assert.match(src, /playlist_timeout/);
  }
});

test("cache v113", () => assert.match(sw, /maxflix-v113-history-pc|maxflix-v114-windows-libvlc|115-tela-preta|maxflix-v115-tela-preta|maxflix-v116-layout-sem-rolagem|maxflix-v117-desktop-inicio|118-versoes-atuais|119-interface-moderna/));
