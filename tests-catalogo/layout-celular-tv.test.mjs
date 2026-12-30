import test from "node:test"; import assert from "node:assert/strict"; import fs from "node:fs";
const html=fs.readFileSync(new URL("../maxflix-publish/index.html",import.meta.url),"utf8");
const app=fs.readFileSync(new URL("../maxflix-publish/assets/app.js",import.meta.url),"utf8");
const css=fs.readFileSync(new URL("../maxflix-publish/assets/style.css",import.meta.url),"utf8");
const main=fs.readFileSync(new URL("../apk-build-native/app/src/main/java/br/com/maxflix/tv/MainActivity.java",import.meta.url),"utf8");
const manifest=fs.readFileSync(new URL("../apk-build-native/app/src/main/AndroidManifest.xml",import.meta.url),"utf8");
test("menu principal TV Filmes Series Download Favoritos Configuracoes",()=>{
 for(const label of ["TV","Filmes","Séries","Download","Favoritos","Configurações"]) assert.match(html,new RegExp(label));
 assert.match(html,/class="mobile-nav"/); assert.match(html,/class="top-nav"/);
 assert.match(css,/\.mobile-nav\{grid-template-columns:repeat\(6,1fr\)\}/);
});
test("celular 9:16 em pe, Smart TV 16:9 menu no topo, player deitado",()=>{
 assert.match(css,/@media\(orientation:portrait\) and \(max-width:900px\)/);
 assert.match(css,/@media\(min-width:1024px\)\{[\s\S]*\.top-nav\{display:flex/);
 assert.match(main,/SCREEN_ORIENTATION_SENSOR_PORTRAIT/);
 assert.match(main,/isTelevision\(\)[\s\S]*SCREEN_ORIENTATION_SENSOR_LANDSCAPE/);
 assert.match(manifest,/PlayerActivity[\s\S]*screenOrientation="sensorLandscape"/);
});
test("rotas novas e configuracoes com pagamento",()=>{
 for(const r of ['"tv"','"download"','"favoritos"','"configuracoes"']) assert.ok(app.includes(r),r);
 assert.match(app,/pendingTvGuide = "Favoritos"/);
 assert.match(app,/Configurações e pagamento/);
});

test("sem tela inicial: abre direto na TV",()=>{
 assert.doesNotMatch(html,/#\/inicio|data-route="inicio"/);
 assert.doesNotMatch(app,/function pageInicio|mountHome/);
 assert.match(app,/history\.replaceState\(null, "", "#\/tv"\)/);
 assert.match(app,/return ROUTES\.includes\(h\) \? h : "tv"/);
});

test("APK celular: TV abre so com a lista, sem preview e sem seta",()=>{
 assert.match(app,/document\.documentElement\.classList\.add\("native-app"\)/);
 assert.match(css,/@media\(orientation:portrait\) and \(max-width:900px\)\{[\s\S]*\.native-app \.tv-stage\{display:none!important\}[\s\S]*\.native-app \.tv-guide-arrow\{display:none!important\}/);
 // Demonstracao e canal bloqueado continuam funcionando sem o preview.
 assert.match(app,/max_seconds: demoUnlimited\(\) \? 0 : DEMO_SECONDS/);
 assert.match(app,/nativeListOnly\(\)[\s\S]*openModal/);
});

test("imagens e nomes: logo legivel, nome limpo, subtitulo curto",()=>{
 assert.match(app,/function cleanDisplayName/);
 assert.match(app,/display_name: cleanDisplayName\(i\.name\)/);
 assert.match(app,/cleanLogoUrl = \(url\)[\s\S]*replace\(\/\^http:/);
 assert.match(app,/\$\{esc\(e\.display_name \|\| e\.name\)\}/);
 assert.match(app,/"Demo liberada"/);
 assert.doesNotMatch(app,/e\.category \+ \(e\.provider/);
 assert.match(css,/\.tv-row-logo img\{[^}]*radial-gradient[^}]*drop-shadow/);
 assert.match(app,/filtered\.length === entries\.length \? ""/);
});
