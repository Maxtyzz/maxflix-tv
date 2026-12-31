// Barra na tela cheia (foto 30/12 17:44 "ainda sem barra na tela cheia"):
// fullscreen nativo poe so o <video> e a barra irma fica fora. Player de
// filme/serie/catalogo sem fullscreen nativo, duplo clique e troca de
// fullscreen vao para o conteiner, e o CSS fixa a barra no fullscreen.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const app = readFileSync(new URL("../maxflix-publish/assets/app.js", import.meta.url), "utf8");
const css = readFileSync(new URL("../maxflix-publish/assets/style.css", import.meta.url), "utf8");
const sw = readFileSync(new URL("../maxflix-publish/sw.js", import.meta.url), "utf8");
test("sem fullscreen nativo so do video", () => {
  assert.match(app, /setAttribute\("controlsList", "nodownload nofullscreen"\)/);
});
test("duplo clique e video sozinho em fullscreen vao pro conteiner", () => {
  assert.match(app, /video\.addEventListener\("dblclick"/);
  assert.match(app, /document\.fullscreenElement === video/);
  assert.match(app, /closest\("\.stream-player-box"\)/);
});
test("CSS fixa barra visivel no fullscreen, ao vivo escondida", () => {
  assert.match(css, /\.stream-player-box:fullscreen \.seekbar:not\(\[hidden\]\)/);
  assert.match(css, /\.player-wrap:fullscreen \.seekbar:not\(\[hidden\]\)\{position:fixed/);
  assert.match(sw, /maxflix-v(?:6[4-9]|7[0-9]|8[0-9]|9[0-9]|10[0-9]|11[0-9])-/);
});
