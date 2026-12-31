import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const css = readFileSync(new URL("../maxflix-publish/assets/style.css", import.meta.url), "utf8");
const sw = readFileSync(new URL("../maxflix-publish/sw.js", import.meta.url), "utf8");
test("deitado altura curta: topo fino e menu lateral, sem espremer", () => {
  assert.match(css, /@media\(orientation:landscape\) and \(max-height:540px\) and \(max-width:1023px\)/);
  assert.match(css, /\.nav\{min-height:48px/);
  assert.match(css, /\.mobile-nav\{left:0;right:auto;top:0;bottom:0;width:66px/);
  assert.match(css, /body\{padding-left:66px\}/);
  assert.match(sw, /maxflix-v72-deitado-sem-espremer|73-cartao-escondido|74-apk-download|75-celular-tv-topo|76-player-lista-info-logo|77-troca-canal-direto|79-imagens-nomes|80-inicio-site|81-extensao-chrome|82-admin-canais-timeout|83-admin-canais-timeout|84-logo-filme-nomes|85-senha-adultos|86-senha-servidor|87-logo-apk|88-player-sobre-info|89-player-universal|90-volume-player|91-busca-apk|92-botao-diminuir|93-vitalicia|94-otimizacao|95-setinhas-trilhas|96-busca-site|97-generos-filmes|98-qualidade-audio|99-sincronizando-canais|100-plataformas-demo|101-logo-pc|102-sem-globoplay|103-player-rapido|104-plataformas-centradas|105-player-pc|106-embed-player|107-overlay-apk|108-fontes-rapidas|109-tv-rapido|110-player-desktop|111-extensao-auto|112-auto-site|113-history-pc|114-windows-libvlc|115-tela-preta|116-layout-sem-rolagem|117-desktop-inicio|118-versoes-atuais|119-interface-moderna/);
});
