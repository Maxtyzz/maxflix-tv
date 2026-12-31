import test from "node:test"; import assert from "node:assert/strict"; import fs from "node:fs";
const main=fs.readFileSync(new URL("../apk-build-native/app/src/main/java/br/com/maxflix/tv/MainActivity.java",import.meta.url),"utf8");
const manifest=fs.readFileSync(new URL("../apk-build-native/app/src/main/AndroidManifest.xml",import.meta.url),"utf8");
const build=fs.readFileSync(new URL("../apk-build-native/build-manual.sh",import.meta.url),"utf8");

test("APK 1.2.6: primeira abertura pede Celular Android ou TV",()=>{
 // Tela de escolha com os dois cartoes e o que cada um faz.
 assert.match(main,/Como você vai assistir\?/);
 assert.match(main,/Selecione se você está no celular Android ou na TV/);
 assert.match(main,/"Celular Android"[\s\S]*Vertical · em pé \(9:16\)/);
 assert.match(main,/"TV \/ TV Box"[\s\S]*Horizontal · deitado \(16:9\)/);
 // Sem escolha salva, abre a tela de escolha; com escolha, entra direto.
 assert.match(main,/getString\(PREF_MODE, null\)[\s\S]*if \(deviceMode == null\) \{\s*\/\/[^\n]*\n\s*\/\/[^\n]*\n\s*showChooser\(\)/);
});

test("escolha fica salva e manda na orientacao",()=>{
 assert.match(main,/putString\(PREF_MODE, mode\)\.apply\(\)/);
 assert.match(main,/MODE_TV\.equals\(deviceMode\)\s*\n?\s*\? ActivityInfo\.SCREEN_ORIENTATION_SENSOR_LANDSCAPE\s*\n?\s*: ActivityInfo\.SCREEN_ORIENTATION_SENSOR_PORTRAIT/);
 // Foco inicial na opcao provavel (TV detectada ou celular) p/ controle remoto.
 assert.match(main,/\(isTelevision\(\) \? tv : celular\)\.requestFocus\(\)/);
 assert.match(main,/card\.setFocusable\(true\)/);
});

test("trocar depois: segurar Voltar ou ponte do site",()=>{
 assert.match(main,/onKeyLongPress[\s\S]*KEYCODE_BACK[\s\S]*showChooser\(\)/);
 assert.match(main,/Para trocar depois, segure o botão Voltar/);
 assert.match(main,/public String deviceMode\(\)/);
 assert.match(main,/public void setDeviceMode\(String mode\)/);
 // Toque curto no Voltar continua voltando normal.
 assert.match(main,/onKeyUp[\s\S]*web\.canGoBack\(\)/);
});

test("versao 1.2.6 no manifest, ponte e build (instala por cima)",()=>{
 assert.match(manifest,/android:versionCode="11"/);
 assert.match(manifest,/android:versionName="1\.2\.6"/);
 assert.match(main,/public String version\(\) \{ return "1\.2\.6"; \}/);
 assert.match(main,/MaxFlixTV\/1\.2\.6/);
 assert.match(build,/MaxFlix-TV-1\.2\.6\.apk/);
 // Player continua sempre deitado.
 assert.match(manifest,/PlayerActivity[\s\S]*screenOrientation="sensorLandscape"/);
});
