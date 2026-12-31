import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const app = readFileSync(new URL("../maxflix-publish/assets/app.js", import.meta.url), "utf8");
const sw = readFileSync(new URL("../maxflix-publish/sw.js", import.meta.url), "utf8");
const xaml = readFileSync(new URL("../windows-app/MaxFlixTV.Windows/MainWindow.xaml", import.meta.url), "utf8");
const cs = readFileSync(new URL("../windows-app/MaxFlixTV.Windows/MainWindow.xaml.cs", import.meta.url), "utf8");

test("cache v115 tela preta", () => assert.match(sw, /maxflix-v115-tela-preta|maxflix-v116-layout-sem-rolagem|maxflix-v117-desktop-inicio/));

// Print dele 30/12 23:47: guia + player preto pausado, Fonte 1/8, sem
// erro. Causa 1 (app Windows): WebView2 e HWND (airspace) e renderiza
// por cima do PlayerLayer WPF -- o LibVLC abria escondido atras do
// site. Correcao: esconder o site ao abrir o player, voltar ao fechar.
test("windows: site escondido enquanto o player nativo esta aberto", () => {
  assert.match(cs, /Web\.Visibility = Visibility\.Collapsed;\s*\n\s*PlayerLayer\.Visibility = Visibility\.Visible;/);
  assert.match(cs, /PlayerLayer\.Visibility = Visibility\.Collapsed;\s*\n\s*Web\.Visibility = Visibility\.Visible;/);
});

// Causa 2 (mesma familia): controles/loading irmaos do VideoView
// tambem renderizam atras do HWND do LibVLC. Tem que ir no
// Foreground do VideoView, camada feita p/ overlay.
test("windows: controles no Foreground do VideoView", () => {
  assert.match(xaml, /<vlc:VideoView\.Foreground>/);
  const fg = xaml.indexOf("<vlc:VideoView.Foreground>");
  for (const name of ["LoadingBox", "TopTitle", "ChannelPanel", "ErrorBox", "ControlsBar"])
    assert.ok(xaml.indexOf(`x:Name="${name}"`) > fg, name + " dentro do Foreground");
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
