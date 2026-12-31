// Player aberto (30/12 19:51-19:56): aba de canais a esquerda p/
// selecionar outro canal, info do canal no canto esquerdo inferior
// (numero/nome/programa) e logo no meio brilhando enquanto carrega.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const app = readFileSync(new URL("../maxflix-publish/assets/app.js", import.meta.url), "utf8");
const css = readFileSync(new URL("../maxflix-publish/assets/style.css", import.meta.url), "utf8");
const sw = readFileSync(new URL("../maxflix-publish/sw.js", import.meta.url), "utf8");
const player = readFileSync(new URL("../apk-build-native/app/src/main/java/br/com/maxflix/tv/PlayerActivity.java", import.meta.url), "utf8");
const main = readFileSync(new URL("../apk-build-native/app/src/main/java/br/com/maxflix/tv/MainActivity.java", import.meta.url), "utf8");
const manifest = readFileSync(new URL("../apk-build-native/app/src/main/AndroidManifest.xml", import.meta.url), "utf8");

test("site manda lista (sem url) + info do canal pro player nativo", () => {
  assert.match(app, /function nativeChannelWindow/);
  assert.match(app, /channels: chans/);
  assert.match(app, /info: \{/);
  assert.match(app, /program: epgNow\?\.title/);
  assert.match(app, /nativeChannels: \(id\) =>/);
  // lista nao carrega fonte/url: so id/nome/numero/categoria
  assert.doesNotMatch(app, /nativeChannels:[\s\S]{0,600}url:/);
});
test("troca de canal direto: player nao fecha nem volta pra guia", () => {
  // Player pede o canal novo sem finish(); site busca a fonte atras
  // do player e devolve pela ponte; player troca por dentro.
  assert.match(player, /MainActivity\.requestChannel\(ch\.id\)/);
  assert.match(player, /void applyChannelPayload/);
  assert.match(player, /void onChannelError/);
  assert.doesNotMatch(player, /putExtra\("channel_id"/);
  assert.match(main, /deliverChannel/);
  assert.match(main, /MaxFlixNativeChannelRequest/);
  assert.match(main, /if \(web != null && !playerOpen\) web\.onPause\(\)/);
  assert.match(app, /window\.MaxFlixNativeChannelRequest/);
  assert.match(app, /deliverChannel\?\.?\(JSON\.stringify\(payload\)\)/);
  assert.match(app, /syncCurrent/);
});
test("sem setas no player: marcador, anterior/proximo e dica", () => {
  assert.doesNotMatch(player, /\\u25b6/);
  assert.doesNotMatch(player, /\\u25c0/);
  assert.match(player, /setShowNextButton\(false\)/);
  assert.match(player, /setShowPreviousButton\(false\)/);
});
test("aba esquerda no player: abre junto, busca, CH+/CH-, voltar fecha a aba", () => {
  assert.match(player, /buildChannelPanel/);
  assert.match(player, /setPanelVisible\(true\)/);
  assert.match(player, /Buscar canal/);
  assert.match(player, /KEYCODE_CHANNEL_UP/);
  assert.match(player, /KEYCODE_DPAD_LEFT/);
  assert.match(player, /pickChannel/);
});
test("sem overlay transparente do canal sobre o video (22:40)", () => {
  // Pedido dele: sumir a faixa enorme com logo/numero/nome/programa
  // e o selo de qualidade/AO VIVO; fica so o video (titulo pequeno
  // no topo por alguns segundos + lista de canais quando chamada).
  assert.doesNotMatch(player, /buildInfoBox/);
  assert.doesNotMatch(player, /showInfoTemporarily/);
  assert.doesNotMatch(player, /AO VIVO/);
  assert.doesNotMatch(player, /Sem programa/);
  assert.match(player, /buildChannelPanel/);
  assert.match(player, /buildLoadingBox/);
});
test("logo no meio brilhando enquanto carrega (nativo + web)", () => {
  assert.match(player, /buildLoadingBox/);
  assert.match(player, /RADIAL_GRADIENT/);
  assert.match(player, /setLoadingVisible\(true\)/);
  assert.match(player, /setLoadingVisible\(false\)/);
  assert.match(app, /tv-loading-logo/);
  assert.match(css, /@keyframes logoGlow/);
});
test("versao/cache novos", () => {
  assert.match(manifest, /versionName="1\.2\.6"/);
  assert.match(manifest, /versionCode="11"/);
  assert.match(sw, /maxflix-v(81-extensao-chrome|82-admin-canais-timeout|83-admin-canais-timeout|84-logo-filme-nomes)|82-admin-canais-timeout|83-admin-canais-timeout|84-logo-filme-nomes|85-senha-adultos|86-senha-servidor|87-logo-apk|88-player-sobre-info|89-player-universal|90-volume-player|91-busca-apk|92-botao-diminuir|93-vitalicia|94-otimizacao|95-setinhas-trilhas|96-busca-site|97-generos-filmes|98-qualidade-audio|99-sincronizando-canais|100-plataformas-demo|101-logo-pc|102-sem-globoplay|103-player-rapido|104-plataformas-centradas|105-player-pc|106-embed-player|107-overlay-apk|108-fontes-rapidas|109-tv-rapido|110-player-desktop|111-extensao-auto|112-auto-site|113-history-pc|114-windows-libvlc|115-tela-preta|116-layout-sem-rolagem|117-desktop-inicio|118-versoes-atuais|119-interface-moderna/);
});
