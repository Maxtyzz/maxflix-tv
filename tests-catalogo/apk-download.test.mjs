import test from "node:test"; import assert from "node:assert"; import fs from "node:fs"; import crypto from "node:crypto";
const app=fs.readFileSync(new URL("../maxflix-publish/assets/app.js",import.meta.url),"utf8");
const appHtml=fs.readFileSync(new URL("../maxflix-publish/app.html",import.meta.url),"utf8");
const sw=fs.readFileSync(new URL("../maxflix-publish/sw.js",import.meta.url),"utf8");
const b64=Array.from({length:16},(_,i)=>fs.readFileSync(new URL(`../maxflix-publish/downloads/MaxFlix-TV-1.2.6.apk.b64.part${String(i+1).padStart(2,"0")}`,import.meta.url),"utf8")).join("");
test("download do APK vinculado no site",()=>{
 assert.match(app,/id="apk-btn"/);
 assert.match(app,/downloads\/" \+ APK_FILE \+ "\.b64\.part/);
 assert.match(app,/application\/vnd\.android\.package-archive/);
 assert.match(appHtml,/id="apk"/);
 assert.match(appHtml,/downloads\/MaxFlix-TV-1\.2\.6\.apk\.b64\.part/);
 assert.match(sw,/maxflix-v(81-extensao-chrome|82-admin-canais-timeout|83-admin-canais-timeout|84-logo-filme-nomes)|82-admin-canais-timeout|83-admin-canais-timeout|84-logo-filme-nomes|85-senha-adultos|86-senha-servidor|87-logo-apk|88-player-sobre-info|89-player-universal|90-volume-player|91-busca-apk|92-botao-diminuir|93-vitalicia|94-otimizacao|95-setinhas-trilhas|96-busca-site|97-generos-filmes|98-qualidade-audio|99-sincronizando-canais|100-plataformas-demo|101-logo-pc|102-sem-globoplay|103-player-rapido|104-plataformas-centradas|105-player-pc|106-embed-player|107-overlay-apk|108-fontes-rapidas|109-tv-rapido|110-player-desktop|111-extensao-auto|112-auto-site|113-history-pc|114-windows-libvlc|115-tela-preta|116-layout-sem-rolagem|117-desktop-inicio|118-versoes-atuais|119-interface-moderna/);
 assert.match(sw,/\/downloads\//);
 assert.doesNotMatch(app,/um APK assinado com chave própria entra aqui quando estiver pronto/);
});
test("APK publicado decodifica para o 1.2.6 assinado (hash confere)",()=>{
 const bytes=Buffer.from(b64.replace(/\s+/g,""),"base64");
 assert.equal(bytes.subarray(0,2).toString(),"PK"); // APK é zip
 assert.equal(crypto.createHash("sha256").update(bytes).digest("hex"),
  "28a69b7532df2d90bc94b5f839904aab70469c4e4ec1ede829303e4cf1d346ae");
});
