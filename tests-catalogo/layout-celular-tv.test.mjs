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
 // 1.2.6: quem manda na orientacao e a escolha do cliente (Celular
 // vertical / TV horizontal); isTelevision so escolhe o foco inicial.
 assert.match(main,/MODE_TV\.equals\(deviceMode\)[\s\S]*SCREEN_ORIENTATION_SENSOR_LANDSCAPE/);
 assert.match(main,/\(isTelevision\(\) \? tv : celular\)\.requestFocus\(\)/);
 assert.match(manifest,/PlayerActivity[\s\S]*screenOrientation="sensorLandscape"/);
});
test("rotas novas e configuracoes com pagamento",()=>{
 for(const r of ['"tv"','"download"','"favoritos"','"configuracoes"']) assert.ok(app.includes(r),r);
 assert.match(app,/pendingTvGuide = "Favoritos"/);
 assert.match(app,/Configurações e pagamento/);
});

test("pagina inicial so no site; APK abre direto na TV",()=>{
 // Site (navegador): home de volta, bonita e visivel, com download
 // do APK e planos/pagamento em destaque logo abaixo do hero.
 assert.match(html,/#\/inicio/); assert.match(html,/data-route="inicio"/);
 assert.match(app,/function pageInicio/); assert.match(app,/function mountHome/);
 assert.match(app,/home-quick/); assert.match(app,/Baixar o APK v1\.2\.6/);
 assert.match(app,/Ver planos e pagar/); assert.match(app,/Planos e pagamento/);
 assert.match(css,/\.home-quick\{display:grid/);
 // APK (ponte nativa): sem home -- rota inicio cai na TV, menu
 // Inicio escondido e logo aponta pra TV.
 assert.match(app,/if \(nativePlayer\(\)\) return \(ROUTES\.includes\(h\) && h !== "inicio"\) \? h : "tv"/);
 assert.match(app,/nativePlayer\(\) \? "#\/tv" : "#\/inicio"/);
 assert.match(css,/\.native-app \[data-route="inicio"\]\{display:none!important\}/);
 assert.match(app,/data-home-link/);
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
 assert.match(app,/"Liberado para conhecer"/);
 assert.doesNotMatch(app,/e\.category \+ \(e\.provider/);
 assert.match(css,/\.tv-row-logo img\{[^}]*radial-gradient[^}]*drop-shadow/);
 assert.match(app,/filtered\.length === base\.length \? ""/);
});
