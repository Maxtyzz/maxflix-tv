import test from "node:test"; import assert from "node:assert"; import fs from "node:fs"; import crypto from "node:crypto";
const read = (p) => fs.readFileSync(new URL(p, import.meta.url), "utf8");
const app = read("../maxflix-publish/assets/app.js");
const appHtml = read("../maxflix-publish/app.html");
const sw = read("../maxflix-publish/sw.js");
const manifest = JSON.parse(read("../extensao-chrome/manifest.json"));
const background = read("../extensao-chrome/background.js");
const content = read("../extensao-chrome/content.js");
const zip = fs.readFileSync(new URL("../extensao-chrome/MaxFlix-Extensao-Chrome-1.1.0.zip", import.meta.url));
const b64 = read("../maxflix-publish/downloads/MaxFlix-Extensao-Chrome-1.1.0.zip.b64");

test("extensão Chrome MV3 só conversa com o site oficial", () => {
  assert.equal(manifest.manifest_version, 3);
  assert.equal(manifest.version, "1.1.0");
  assert.match(manifest.content_scripts[0].matches[0], /maxtyzz\.github\.io\/maxflix-tv/);
  assert.equal(manifest.background.service_worker, "background.js");
  assert.match(content, /dataset\.maxflixExtension/);
  assert.match(background, /SITE_ORIGINS/);
  assert.match(background, /credentials: "omit"/);
  assert.match(background, /declarativeNetRequest/);
});

test("site usa a extensão primeiro e mantém o proxy de reserva", () => {
  assert.match(app, /class ExtensionLoader/);
  assert.match(app, /loader: ExtensionLoader/);
  assert.match(app, /extensionPlayer\(\) && d\.type !== "file"/);
  assert.match(app, /d\.original_url \|\| d\.url/);
  assert.match(app, /fallbackQueue = \[d\.proxy_url/);
  assert.match(app, /maxflixHeaders/);
  assert.match(sw, /maxflix-v(81-extensao-chrome|82-admin-canais-timeout|83-admin-canais-timeout|84-logo-filme-nomes)|82-admin-canais-timeout|83-admin-canais-timeout|84-logo-filme-nomes|85-senha-adultos|86-senha-servidor|87-logo-apk|88-player-sobre-info|89-player-universal|90-volume-player|91-busca-apk|92-botao-diminuir|93-vitalicia|94-otimizacao|95-setinhas-trilhas|96-busca-site|97-generos-filmes|98-qualidade-audio|99-sincronizando-canais|100-plataformas-demo|101-logo-pc|102-sem-globoplay|103-player-rapido|104-plataformas-centradas|105-player-pc|106-embed-player|107-overlay-apk|108-fontes-rapidas|109-tv-rapido|110-player-desktop|111-extensao-auto|112-auto-site|113-history-pc|114-windows-libvlc|115-tela-preta|116-layout-sem-rolagem|117-desktop-inicio|118-versoes-atuais|119-interface-moderna/);
});

test("card da extensão saiu do download (31/12 00:04) e hash do zip confere", () => {
  assert.doesNotMatch(app, /id="ext-btn"/);
  assert.doesNotMatch(appHtml, /id="ext"/);
  assert.match(app, /downloads\/" \+ EXT_FILE \+ "\.b64/);
  const bytes = Buffer.from(b64.replace(/\s+/g, ""), "base64");
  assert.equal(bytes.subarray(0, 2).toString(), "PK"); // ZIP
  assert.ok(bytes.equals(zip));
  assert.equal(crypto.createHash("sha256").update(bytes).digest("hex"),
    "00a5fa0bfa84bfb9fde892115724f502f5ac1f28ddb093543c8dd744f40252e4");
  assert.match(app, /00a5fa0bfa84bfb9fde892115724f502f5ac1f28ddb093543c8dd744f40252e4/);
});

test("auto-extensao v111: site detecta sozinho e DASH/TS/MP4 vao direto do PC", () => {
  assert.match(app, /function pingExtension/);
  assert.match(app, /maxflix-extension/);
  assert.match(app, /function extArm/);
  assert.match(app, /viaExtension && format !== "hls"/);
  assert.match(app, /promise\.abort/);
  assert.match(background, /kind === "arm"/);
  assert.match(background, /access-control-allow-origin/);
  assert.match(background, /initiatorDomains/);
  assert.match(content, /msg\.kind === "arm"/);
  assert.match(sw, /maxflix-v112-auto-site|maxflix-v113-history-pc|maxflix-v114-windows-libvlc|115-tela-preta|maxflix-v115-tela-preta|maxflix-v116-layout-sem-rolagem|maxflix-v117-desktop-inicio|118-versoes-atuais|119-interface-moderna/);
});
