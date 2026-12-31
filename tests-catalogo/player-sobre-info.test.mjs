// Player sobre a tela de informacoes (foto 30/12 21:20): clicar Assistir
// abre o player por cima da ficha, no mesmo tamanho, barra de rolar bem
// embaixo e SEM tela cheia automatica ("tela enorme do nada").
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const app = readFileSync(new URL("../maxflix-publish/assets/app.js", import.meta.url), "utf8");
const css = readFileSync(new URL("../maxflix-publish/assets/style.css", import.meta.url), "utf8");
const sw = readFileSync(new URL("../maxflix-publish/sw.js", import.meta.url), "utf8");
test("player cobre a ficha, com voltar para as informacoes", () => {
  assert.match(app, /id="addon-player" class="cine-player" hidden/);
  assert.match(app, /data-cine-back/);
  assert.match(app, /cinePlayer\.hidden = false/);
  assert.match(css, /\.cine-player\{position:absolute;inset:0;z-index:4/);
  assert.doesNotMatch(app, /box\.scrollIntoView\(\{ behavior: "smooth", block: "center" \}\)/);
});
test("sem tela cheia automatica ao dar play", () => {
  assert.doesNotMatch(app, /status\.remove\(\); tryFullscreen/);
  assert.doesNotMatch(app, /attempt\(\);\s+tryFullscreen/);
  // manual continua: botao chama tryFullscreen
  assert.match(app, /fsTried = false; tryFullscreen\(v\)/);
});
test("barra de rolar bem embaixo, com play/pausa", () => {
  assert.match(css, /\.seekbar\{position:absolute;left:12px;right:12px;bottom:10px;/);
  assert.match(app, /data-seek-play/);
  assert.match(sw, /maxflix-v(90-volume-player|91-busca-apk|92-botao-diminuir|93-vitalicia|94-otimizacao|95-setinhas-trilhas|96-busca-site|97-generos-filmes|98-qualidade-audio|99-sincronizando-canais|100-plataformas-demo|101-logo-pc|102-sem-globoplay|103-player-rapido|104-plataformas-centradas|105-player-pc|106-embed-player|107-overlay-apk|108-fontes-rapidas|109-tv-rapido|110-player-desktop|111-extensao-auto|112-auto-site|113-history-pc|114-windows-libvlc|115-tela-preta|116-layout-sem-rolagem|117-desktop-inicio|118-versoes-atuais|119-interface-moderna)/);
});
