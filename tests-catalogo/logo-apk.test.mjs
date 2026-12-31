import test from "node:test"; import assert from "node:assert"; import fs from "node:fs";
const read=(p)=>fs.readFileSync(new URL(p,import.meta.url),"utf8");
test("APK 1.2.6 com a logo oficial (TV com antena), nao play estilo YouTube",()=>{
  const manifest=read("../apk-build-native/app/src/main/AndroidManifest.xml");
  assert.match(manifest,/versionCode="11"/); assert.match(manifest,/versionName="1\.2\.6"/);
  assert.match(manifest,/android:icon="@mipmap\/ic_launcher"/);
  const adaptive=read("../apk-build-native/app/src/main/res/mipmap-anydpi-v26/ic_launcher.xml");
  assert.match(adaptive,/adaptive-icon/); assert.match(adaptive,/ic_launcher_foreground/);
  const fg=read("../apk-build-native/app/src/main/res/drawable/ic_launcher_foreground.xml");
  assert.match(fg,/M42,30 L54,42 L66,30/); // antena da logo
  assert.match(fg,/M49,50 L49,64 L62,57/); // play dentro da TV
  for(const [dir,size] of [["mdpi",48],["hdpi",72],["xhdpi",96],["xxhdpi",144],["xxxhdpi",192]]){
    const png=fs.readFileSync(new URL(`../apk-build-native/app/src/main/res/mipmap-${dir}/ic_launcher.png`,import.meta.url));
    assert.equal(png.readUInt32BE(16),size,dir); assert.equal(png.readUInt32BE(20),size,dir);
  }
  const app=read("../maxflix-publish/assets/app.js");
  assert.match(app,/MaxFlix-TV-1\.2\.6\.apk/);
  assert.match(read("../maxflix-publish/sw.js"),/maxflix-v87-logo-apk|88-player-sobre-info|89-player-universal|90-volume-player|91-busca-apk|92-botao-diminuir|93-vitalicia|94-otimizacao|95-setinhas-trilhas|96-busca-site|97-generos-filmes|98-qualidade-audio|99-sincronizando-canais|100-plataformas-demo|101-logo-pc|102-sem-globoplay|103-player-rapido|104-plataformas-centradas|105-player-pc|106-embed-player|107-overlay-apk|108-fontes-rapidas|109-tv-rapido|110-player-desktop|111-extensao-auto|112-auto-site|113-history-pc|114-windows-libvlc|115-tela-preta|116-layout-sem-rolagem|117-desktop-inicio|118-versoes-atuais|119-interface-moderna/);
});
