// Logo do filme + nomes (30/12 20:35): print dele mostrava "?" no
// meio, nome duplicado (canto + embaixo da logo) e "Carregando fonte
// 1 de 15". Causa: filme de addon nao mandava logo/capa pro player e
// o titulo da fonte vinha com emoji e varias linhas.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const app = readFileSync(new URL("../maxflix-publish/assets/app.js", import.meta.url), "utf8");
const sw = readFileSync(new URL("../maxflix-publish/sw.js", import.meta.url), "utf8");
const player = readFileSync(new URL("../apk-build-native/app/src/main/java/br/com/maxflix/tv/PlayerActivity.java", import.meta.url), "utf8");
const manifest = readFileSync(new URL("../apk-build-native/app/src/main/AndroidManifest.xml", import.meta.url), "utf8");

test("site manda logo do filme (logo -> capa -> fundo) pro player", () => {
  assert.match(app, /meta\?\.logo, meta\?\.poster, meta\?\.background/);
  assert.match(app, /logo_urls: logos/);
  assert.match(app, /meta: \{ \.\.\.m, type: mtype \}/);
});
test("nome limpo de uma linha, dublado vira informacao", () => {
  assert.match(app, /function cleanPlayerTitle/);
  assert.match(app, /streamAudioInfo/);
  assert.doesNotMatch(app, /fonte \$\{idx \+ 1\} de/);
});
test("player: sem fonte x de y, nome uma vez, letra sem emoji", () => {
  assert.doesNotMatch(player, /Carregando… fonte/);
  assert.doesNotMatch(player, /"fonte " \+ \(routeIndex/);
  assert.match(player, /cleanTitle\(o\.optString\("title"/);
  assert.match(player, /firstLetter\(title\)/);
  assert.match(player, /titleView\.setVisibility\(View\.GONE\)/);
});
test("player: logo com fallback e letra some quando carrega", () => {
  assert.match(player, /infoLogoUrls/);
  assert.match(player, /loadLogo\(loadingLogoView, loadingLetterView, seq\)/);
  assert.match(player, /letter\.setVisibility\(View\.GONE\)/);
  assert.match(player, /dp\(300\), dp\(140\)/);
});
test("fechar lista com seta, versao/cache novos", () => {
  assert.match(player, /close\.setText\("\\u2039"\)/);
  assert.match(manifest, /versionName="1\.2\.6"/);
  assert.match(manifest, /versionCode="11"/);
  assert.match(sw, /maxflix-v(84-logo-filme-nomes|85-senha-adultos|86-senha-servidor|87-logo-apk|88-player-sobre-info|89-player-universal|90-volume-player|91-busca-apk|92-botao-diminuir|93-vitalicia|94-otimizacao|95-setinhas-trilhas|96-busca-site|97-generos-filmes|98-qualidade-audio|99-sincronizando-canais|100-plataformas-demo|101-logo-pc|102-sem-globoplay|103-player-rapido|104-plataformas-centradas|105-player-pc|106-embed-player|107-overlay-apk|108-fontes-rapidas|109-tv-rapido|110-player-desktop|111-extensao-auto|112-auto-site|113-history-pc|114-windows-libvlc|115-tela-preta|116-layout-sem-rolagem|117-desktop-inicio|118-versoes-atuais|119-interface-moderna)/);
});
