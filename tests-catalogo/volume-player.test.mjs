// Volume na barra do player (foto 30/12 21:31: "faltou apenas onde
// aumentar e diminuir volume"). A barra propria cobre os controles
// nativos, entao ela mesma ganha botao de silenciar + barrinha.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const app = readFileSync(new URL("../maxflix-publish/assets/app.js", import.meta.url), "utf8");
const css = readFileSync(new URL("../maxflix-publish/assets/style.css", import.meta.url), "utf8");
const sw = readFileSync(new URL("../maxflix-publish/sw.js", import.meta.url), "utf8");
test("barra tem silenciar e barrinha de volume", () => {
  assert.match(app, /data-volume-mute/);
  assert.match(app, /data-volume-range min="0" max="100"/);
  assert.match(app, /video\.volume = Number\(volRange\.value\) \/ 100/);
  assert.match(app, /video\.muted = !video\.muted/);
  assert.match(app, /addEventListener\("volumechange", syncVolume\)/);
});
test("nivel de volume lembrado no aparelho", () => {
  assert.match(app, /localStorage\.getItem\("maxflix-volume"\)/);
  assert.match(app, /localStorage\.setItem\("maxflix-volume"/);
});
test("barrinha de volume nao rouba a barra de selecionar parte", () => {
  assert.match(css, /\.seekbar \[data-volume-range\]\{flex:0 1 90px/);
  assert.match(app, /data-seek-range/);
  assert.match(sw, /maxflix-v(90-volume-player|91-busca-apk|92-botao-diminuir|93-vitalicia|94-otimizacao|95-setinhas-trilhas|92-botao-diminuir|93-vitalicia|94-otimizacao|95-setinhas-trilhas|96-busca-site|97-generos-filmes|98-qualidade-audio|99-sincronizando-canais|100-plataformas-demo|101-logo-pc|102-sem-globoplay|103-player-rapido|104-plataformas-centradas|105-player-pc|106-embed-player|107-overlay-apk|108-fontes-rapidas|109-tv-rapido|110-player-desktop|111-extensao-auto|112-auto-site|113-history-pc|114-windows-libvlc|115-tela-preta|116-layout-sem-rolagem|117-desktop-inicio|118-versoes-atuais|119-interface-moderna)/);
});
