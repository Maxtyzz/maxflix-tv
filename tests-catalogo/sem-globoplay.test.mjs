// Sem Globoplay (30/12 22:26): pedido dele no print da secao
// "Plataformas de streaming" — remover o card do Globoplay. Sai da
// lista PLATFORMS: some o card da grade e a rota #/plataforma?id=
// globoplay cai em "Plataforma nao encontrada". As outras 7 ficam.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const app = readFileSync(new URL("../maxflix-publish/assets/app.js", import.meta.url), "utf8");
const sw = readFileSync(new URL("../maxflix-publish/sw.js", import.meta.url), "utf8");
const plats = app.slice(app.indexOf("const PLATFORMS = ["),
  app.indexOf("const platformById"));

test("Globoplay fora das plataformas; as outras 7 continuam", () => {
  assert.doesNotMatch(plats, /globoplay/i);
  const ids = [...plats.matchAll(/\{ id: "([^"]+)"/g)].map(m => m[1]);
  assert.deepEqual(ids, ["netflix", "hbo-max", "disney-plus", "prime-video",
    "apple-tv-plus", "paramount-plus", "crunchyroll"]);
});

test("cache v102 sem globoplay", () => {
  assert.match(sw, /maxflix-v102-sem-globoplay|103-player-rapido|104-plataformas-centradas|105-player-pc|106-embed-player|107-overlay-apk|108-fontes-rapidas|109-tv-rapido|110-player-desktop|111-extensao-auto|112-auto-site|113-history-pc|114-windows-libvlc|115-tela-preta|116-layout-sem-rolagem|117-desktop-inicio|118-versoes-atuais|119-interface-moderna/);
});
