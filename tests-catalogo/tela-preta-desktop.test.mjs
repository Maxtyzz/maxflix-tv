import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const app = readFileSync(new URL("../maxflix-publish/assets/app.js", import.meta.url), "utf8");
const sw = readFileSync(new URL("../maxflix-publish/sw.js", import.meta.url), "utf8");
const xaml = readFileSync(new URL("../windows-app/MaxFlixTV.Windows/MainWindow.xaml", import.meta.url), "utf8");
const cs = readFileSync(new URL("../windows-app/MaxFlixTV.Windows/MainWindow.xaml.cs", import.meta.url), "utf8");

test("cache v115 tela preta", () => assert.match(sw, /maxflix-v115-tela-preta|maxflix-v116-layout-sem-rolagem|maxflix-v117-desktop-inicio|118-versoes-atuais|119-interface-moderna/));

// Print dele 30/12 23:47: guia + player preto pausado, Fonte 1/8, sem
// erro. Causa 1 (app Windows): WebView2 e HWND (airspace) e renderiza
// por cima do PlayerLayer WPF -- o LibVLC abria escondido atras do
// site. Correcao: esconder o site ao abrir o player, voltar ao fechar.
test("windows: site escondido enquanto o player nativo esta aberto", () => {
  assert.match(cs, /Web\.Visibility = Visibility\.Collapsed;\s*\n\s*PlayerLayer\.Visibility = Visibility\.Visible;/);
  assert.match(cs, /PlayerLayer\.Visibility = Visibility\.Collapsed;[\s\S]{0,120}?Web\.Visibility = Visibility\.Visible;/); // 1.0.4: setinha some junto
});

// Causa 2 (mesma familia): controles/loading irmaos do VideoView
// tambem renderizam atras do HWND do LibVLC. Tem que ir no Content
// do VideoView (overlay). Foreground NAO: e Brush de texto herdado
// de Control e atribuir Grid a ele lanca excecao (erro real dele
// em 31/12/2026 na v1.0.2, corrigido na v1.0.3).
test("windows: controles no Content do VideoView, nunca Foreground", () => {
  assert.doesNotMatch(xaml, /<vlc:VideoView\.Foreground>/);
  const vv = xaml.indexOf("<vlc:VideoView");
  const fim = xaml.indexOf("</vlc:VideoView>");
  assert.ok(vv >= 0 && fim > vv, "VideoView com Content");
  for (const name of ["LoadingBox", "TopTitle", "ChannelPanel", "ErrorBox", "ControlsBar"]) {
    const i = xaml.indexOf(`x:Name="${name}"`);
    assert.ok(i > vv && i < fim, name + " dentro do Content do VideoView");
  }
});

// Causa 3 (navegador desktop): canplay/play resolvido com video
// pausado ou sem imagem (videoWidth 0) era dado como sucesso e
// ficava o preto sem trocar de fonte.
test("site: sucesso so com imagem andando, preto troca de motor/fonte", () => {
  assert.match(app, /if \(!video\.paused && video\.videoWidth > 0\)/);
  assert.match(app, /new Error\("tela-preta"\)/);
  assert.match(app, /currentNextEngine = nextEngine;/);
  assert.match(app, /blackMutedTried/);
});
