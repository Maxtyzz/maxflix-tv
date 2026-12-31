import test from "node:test"; import assert from "node:assert"; import fs from "node:fs"; import crypto from "node:crypto";
const read = (p) => fs.readFileSync(new URL(p, import.meta.url), "utf8");
const app = read("../maxflix-publish/assets/app.js");
const appHtml = read("../maxflix-publish/app.html");
const sw = read("../maxflix-publish/sw.js");
const manifest = JSON.parse(read("../extensao-chrome/manifest.json"));
const background = read("../extensao-chrome/background.js");
const content = read("../extensao-chrome/content.js");
const zip = fs.readFileSync(new URL("../extensao-chrome/MaxFlix-Extensao-Chrome-1.0.0.zip", import.meta.url));
const b64 = read("../maxflix-publish/downloads/MaxFlix-Extensao-Chrome-1.0.0.zip.b64");

test("extensão Chrome MV3 só conversa com o site oficial", () => {
  assert.equal(manifest.manifest_version, 3);
  assert.equal(manifest.version, "1.0.0");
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
  assert.match(app, /fallbackUrl = d\.proxy_url/);
  assert.match(app, /maxflixHeaders/);
  assert.match(sw, /maxflix-v(81-extensao-chrome|82-admin-canais-timeout|83-admin-canais-timeout|84-logo-filme-nomes)|82-admin-canais-timeout|83-admin-canais-timeout|84-logo-filme-nomes|85-senha-adultos|86-senha-servidor|87-logo-apk|88-player-sobre-info|89-player-universal|90-volume-player|91-busca-apk|92-botao-diminuir|93-vitalicia|94-otimizacao|95-setinhas-trilhas|96-busca-site|97-generos-filmes|98-qualidade-audio|99-sincronizando-canais|100-plataformas-demo|101-logo-pc|102-sem-globoplay|103-player-rapido|104-plataformas-centradas|105-player-pc|106-embed-player|107-overlay-apk|108-fontes-rapidas|109-tv-rapido|110-player-desktop/);
});

test("download da extensão vinculado no site e hash confere", () => {
  assert.match(app, /id="ext-btn"/);
  assert.match(app, /downloads\/" \+ EXT_FILE \+ "\.b64/);
  assert.match(appHtml, /id="ext"/);
  assert.match(appHtml, /chrome:\/\/extensions/);
  const bytes = Buffer.from(b64.replace(/\s+/g, ""), "base64");
  assert.equal(bytes.subarray(0, 2).toString(), "PK"); // ZIP
  assert.ok(bytes.equals(zip));
  assert.equal(crypto.createHash("sha256").update(bytes).digest("hex"),
    "6f9564e165bae83b42e41a7936ed33e04f6e1754dae9d3ec4fd21190d6a01919");
  assert.match(app, /6f9564e165bae83b42e41a7936ed33e04f6e1754dae9d3ec4fd21190d6a01919/);
});
