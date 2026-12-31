import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const css = readFileSync(new URL("../maxflix-publish/assets/style.css", import.meta.url), "utf8");
const app = readFileSync(new URL("../maxflix-publish/assets/app.js", import.meta.url), "utf8");
const sw = readFileSync(new URL("../maxflix-publish/sw.js", import.meta.url), "utf8");
const index = readFileSync(new URL("../maxflix-publish/index.html", import.meta.url), "utf8");

// Print dele 30/12 23:54 (desktop/Windows, guia TV): "tira esse layout
// de site de ter a coisa pra rolar pra baixo". Desktop vira aplicativo:
// pagina nao rola, conteudo rola so por dentro do #app e a TV cabe
// numa tela so (lista rola por dentro, player preenche, sem nota/rodape).
test("cache v116 layout sem rolagem", () =>
  assert.match(sw, /maxflix-v116-layout-sem-rolagem|maxflix-v117-desktop-inicio|118-versoes-atuais|119-interface-moderna/));

test("desktop: pagina travada, rolagem so dentro do #app", () => {
  const bloco = css.slice(css.indexOf("v116: layout de aplicativo"));
  assert.match(bloco, /@media\(min-width:901px\)\{/);
  assert.match(bloco, /html,body\{height:100dvh;overflow:hidden\}/);
  assert.match(bloco, /\.shell\{height:100dvh;display:flex;flex-direction:column;overflow:hidden\}/);
  assert.match(bloco, /#app\{flex:1 1 auto;min-height:0;overflow-y:auto;overflow-x:hidden;/);
  assert.match(bloco, /\.footer\{display:none\}/);
  assert.match(bloco, /\.page\{min-height:100%;animation:none\}/);
});

test("TV desktop cabe numa tela: player preenche, controles visiveis, sem nota", () => {
  const bloco = css.slice(css.indexOf("v116: layout de aplicativo"));
  assert.match(bloco, /\.tv-page\{height:100%;display:flex;/);
  assert.match(bloco, /\.tv-layout\{flex:1 1 auto;min-width:0;min-height:0;align-items:stretch\}/);
  assert.match(bloco, /\.tv-guide\{position:relative;top:auto;height:100%;min-height:0\}/);
  assert.match(bloco, /\.tv-stage\{position:relative;top:auto;height:100%;min-height:0;/);
  assert.match(bloco, /\.tv-player-wrap\{flex:1 1 auto;min-height:0\}/);
  assert.match(bloco, /\.tv-player-wrap video\{width:100%;height:100%;max-height:none\}/);
  assert.match(bloco, /\.tv-controls\{flex:0 0 auto;/);
  assert.match(bloco, /\.tv-note\{display:none\}/);
  // lista de canais continua rolando por dentro da guia
  assert.match(css, /\.tv-channel-list\{flex:1;min-height:120px;overflow-y:auto;/);
});

test("janela baixa 720p aperta topo/guia/controles", () => {
  assert.match(css, /@media\(min-width:901px\) and \(max-height:760px\)\{/);
});

test("trocar de guia volta pro topo do #app, nao da pagina", () => {
  assert.match(app, /app\.scrollTop = 0;/);
  assert.match(app, /if \(appEl\) appEl\.scrollTop = 0;/);
});

test("versao dos assets subiu junto", () =>
  assert.match(index, /style\.css\?v=20261230semrolagem1|style\.css\?v=20261231desktopinicio1|20261231versoes1|20261231interface1/));
