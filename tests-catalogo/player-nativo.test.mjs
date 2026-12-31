// Player nativo do APK (30/12 18:23, "nosso apk vai ter player nativo?"):
// dentro do app quem toca e o ExoPlayer via ponte MaxFlixNative.play,
// direto do aparelho; no navegador comum nada muda.
// Rodar: node --test tests-catalogo/player-nativo.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const app = readFileSync(new URL("../maxflix-publish/assets/app.js", import.meta.url), "utf8");
const sw = readFileSync(new URL("../maxflix-publish/sw.js", import.meta.url), "utf8");
const entregar = readFileSync(new URL("../supabase/functions/entregar-material/index.ts", import.meta.url), "utf8");
const entregarBundle = readFileSync(new URL("../functions-bundle/entregar-material.ts", import.meta.url), "utf8");
const player = readFileSync(new URL("../apk-build-native/app/src/main/java/br/com/maxflix/tv/PlayerActivity.java", import.meta.url), "utf8");
const main = readFileSync(new URL("../apk-build-native/app/src/main/java/br/com/maxflix/tv/MainActivity.java", import.meta.url), "utf8");
const manifest = readFileSync(new URL("../apk-build-native/app/src/main/AndroidManifest.xml", import.meta.url), "utf8");

test("ponte detectada sem quebrar navegador comum", () => {
  assert.match(app, /window\.MaxFlixNative\?\.isNative\?\.\(\)/);
  assert.match(app, /if \(nativePlayer\(\) && order\.length\) \{\s*\n\s*try \{ return await playNativeSources\(item, sources, order\); \}/);
});
test("fontes vinculadas vao juntas pro nativo, com original_url", () => {
  assert.match(app, /original_url: d\.original_url/);
  assert.match(app, /live: item\?\.kind === "channel"/);
  for (const src of [entregar, entregarBundle])
    assert.match(src, /original_url: mat\.url/);
});
test("filme/serie de addon tambem toca no nativo", () => {
  assert.match(app, /Tocando no player do app/);
  assert.match(app, /referer: c\.behaviorHints/);
});
test("APK expoe a ponte e toca com ExoPlayer", () => {
  assert.match(main, /addJavascriptInterface\(new NativeBridge\(\), "MaxFlixNative"\)/);
  assert.match(player, /new ExoPlayer\.Builder/);
  assert.match(player, /DefaultHttpDataSource\.Factory/);
  assert.match(player, /onRouteFailed/);
});
test("celular 9:16 em pe, TV/player 16:9 deitados; cliente escolhe (1.2.6)", () => {
  assert.equal((manifest.match(/screenOrientation="sensorLandscape"/g) || []).length, 1);
  // 1.2.6: a orientacao vem da escolha salva (Celular/TV), nao so da deteccao.
  assert.match(main, /MODE_TV\.equals\(deviceMode\)[\s\S]*SCREEN_ORIENTATION_SENSOR_LANDSCAPE[\s\S]*SCREEN_ORIENTATION_SENSOR_PORTRAIT/);
  assert.match(player, /SCREEN_ORIENTATION_SENSOR_LANDSCAPE/);
  assert.match(manifest, /versionName="1\.2\.6"/);
});
test("cache novo", () => {
  assert.match(sw, /maxflix-v72-deitado-sem-espremer|73-cartao-escondido|74-apk-download|75-celular-tv-topo|76-player-lista-info-logo|77-troca-canal-direto|79-imagens-nomes|80-inicio-site|81-extensao-chrome|82-admin-canais-timeout|83-admin-canais-timeout|84-logo-filme-nomes|85-senha-adultos|86-senha-servidor|87-logo-apk|88-player-sobre-info|89-player-universal|90-volume-player|91-busca-apk|92-botao-diminuir|93-vitalicia|94-otimizacao|95-setinhas-trilhas|96-busca-site|97-generos-filmes|98-qualidade-audio|99-sincronizando-canais|100-plataformas-demo|101-logo-pc|102-sem-globoplay|103-player-rapido|104-plataformas-centradas|105-player-pc|106-embed-player|107-overlay-apk|108-fontes-rapidas|109-tv-rapido|110-player-desktop|111-extensao-auto|112-auto-site|113-history-pc|114-windows-libvlc|115-tela-preta|116-layout-sem-rolagem|117-desktop-inicio|118-versoes-atuais|119-interface-moderna/);
});
