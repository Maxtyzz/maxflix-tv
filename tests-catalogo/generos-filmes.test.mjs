// Generos de Filmes/Series (print dele 30/12 21:56): clicou em
// Animacao em Filmes e a pagina nao trocou — populares dos addons
// seguiram iguais; so Animes (Series) funcionava. Causa: o chip so
// recarregava os catalogos dos addons quando era Animes; os outros
// generos so filtravam a vitrine fora da tela. Correcao: todo chip
// recarrega os addons filtrados pelo genero (extra "genre" do addon,
// pt-BR -> ingles) e o destaque sai da frente na pagina do genero.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const app = readFileSync(new URL("../maxflix-publish/assets/app.js", import.meta.url), "utf8");
const sw = readFileSync(new URL("../maxflix-publish/sw.js", import.meta.url), "utf8");

// Extrai e executa de verdade normTitle + mapa de generos do app.js.
const slice = (a, b) => app.slice(app.indexOf(a), app.indexOf(b, app.indexOf(a)));
const { genreNames, metaHasGenre } = new Function(
  slice("const normTitle", "/* Item autorizado") +
  slice("const GENRE_EN", "const CINEMETA_SEARCH") +
  "return { genreNames, metaHasGenre };")();

test("chip de genero sempre recarrega catalogos dos addons", () => {
  const bind = slice("const bindChips", "// Ordenar vale");
  assert.match(bind, /anime = genre === "Animes";/);
  assert.match(bind, /mountAddonCatalog\(type === "movie" \? "movie" : "series", query, sort, anime, genre\)/);
  assert.doesNotMatch(bind, /wasAnime/);
});

test("pagina do genero: destaque sai e titulo mostra o genero", () => {
  assert.match(app, /heroEl\.style\.display = \(query \|\| genre !== "Todos"\) \? "none" : "";/);
  assert.match(app, /anime \? "Animes" : genre !== "Todos" \? genre : kind/);
});

test("mountAddonCatalog filtra pelo genero (modo genero)", () => {
  assert.match(app, /async function mountAddonCatalog\(type, query = "", sort = "pop", anime = false, genre = "Todos"\)/);
  assert.match(app, /const genreMode = !searching && \(anime \|\| \(genre && genre !== "Todos"\)\);/);
  // cabecalho do genero antes de carregar addons (reacao imediata)
  const mount = app.slice(app.indexOf("async function mountAddonCatalog"));
  assert.ok(mount.indexOf("Carregando ${esc(genreLabel)}") <
    mount.indexOf("await loadAddons()"));
  // extra genre exato do manifest + filtro nas metas sem extra
  assert.match(app, /const genreExtra = genreMode && !\(anime && isAnimeCat\(c\)\) \? genreOption\(c\) : "";/);
  assert.match(app, /metas = metas\.filter\(m => metaHasGenre\(m, wanted\)\);/);
  // Cinemeta entra no genero (catalogo com extra genre)
  assert.match(app, /if \(\(searching \|\| genreMode\) && !addons\.some/);
});

test("mapa pt-BR -> ingles dos addons (Animacao = Animation)", () => {
  assert.deepEqual(genreNames("Animação"), ["Animação", "Animation"]);
  assert.ok(genreNames("Ficção científica").includes("Sci-Fi"));
  assert.ok(genreNames("Ação e Aventura").includes("Action"));
  assert.ok(genreNames("Reality").includes("Reality-TV"));
  assert.equal(metaHasGenre({ genres: ["Animation", "Family"] }, genreNames("Animação")), true);
  assert.equal(metaHasGenre({ genres: ["Action"] }, genreNames("Animação")), false);
  assert.equal(metaHasGenre({}, genreNames("Animação")), false);
});

test("cache v97 generos filmes", () => {
  assert.match(sw, /maxflix-v97-generos-filmes|maxflix-v98-qualidade-audio/);
});
