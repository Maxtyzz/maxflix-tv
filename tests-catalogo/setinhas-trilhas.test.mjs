// Setinhas nas trilhas (30/12 21:51: "setinha para ve os outros
// filmes e series", foto da trilha de addons cortada na direita).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const app = readFileSync(new URL("../maxflix-publish/assets/app.js", import.meta.url), "utf8");
const css = readFileSync(new URL("../maxflix-publish/assets/style.css", import.meta.url), "utf8");
const sw = readFileSync(new URL("../maxflix-publish/sw.js", import.meta.url), "utf8");
test("toda trilha ganha setinhas laterais", () => {
  assert.match(app, /function enhanceRail\(rail\)/);
  assert.match(app, /rail-arrow " \+ \(dir < 0 \? "rail-prev" : "rail-next"\)/);
  assert.match(app, /aria-label", label/);
  assert.match(app, /enhanceRails\(n\)/); // trilha que nasce depois (addons async)
  assert.match(app, /MutationObserver/);
});
test("clique rola quase uma tela e some no comeco/fim", () => {
  assert.match(app, /rail\.scrollBy\(\{ left: dir \* Math\.max\(320, rail\.clientWidth \* 0\.85\)/);
  assert.match(app, /prev\.disabled = max <= 8 \|\| rail\.scrollLeft <= 4/);
  assert.match(app, /next\.disabled = max <= 8 \|\| rail\.scrollLeft >= max - 4/);
  assert.match(css, /\.rail-wrap\.has-overflow \.rail-arrow\{opacity:\.92/);
  assert.match(css, /\.rail-arrow:disabled\{opacity:0!important/);
});
test("cache v95 setinhas", () => {
  assert.match(sw, /maxflix-(?:v9[5-9]|v10[0-9]|v11[0-9])-/);
});
