// Remover adultos invalidos (30/12 17:56): 568 canais adultos na lista,
// todos unknown. Admin testa 2x via verificar-canais e so apaga quem
// falhar nas duas; parcial/sem resultado nunca apaga.
// Rodar: node --test tests-catalogo/adultos-invalidos.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const app = readFileSync(new URL(
  "../maxflix-publish/assets/app.js", import.meta.url), "utf8");
const sw = readFileSync(new URL(
  "../maxflix-publish/sw.js", import.meta.url), "utf8");

test("adultos identificados por grupo/categoria, so canais", () => {
  assert.match(app, /const adultChannels = adminChannels\.filter\(i => i\.kind === "channel"/);
  assert.match(app, /\(adultos\?\|xxx\|\\\+18\|onlyfans\|privacy\)\/i/);
  assert.match(app, /id="remove-invalid-adult"/);
});

test("testa duas vezes e so apaga offline nas duas", () => {
  assert.match(app, /fn\("verificar-canais"/);
  assert.match(app, /const failedOnce = ids\.filter\(id => first\.get\(id\) === "offline"\)/);
  assert.match(app, /const invalid = failedOnce\.filter\(id => second\.get\(id\) === "offline"\)/);
  // parcial: quem nao voltou resultado e tentado de novo, nao apagado
  assert.match(app, /const missing = \[\]/);
  assert.match(app, /queue = missing/);
});

test("exclusao em lotes: import_items antes de materials", () => {
  const i1 = app.indexOf('supa.from("import_items")\n          .delete().in("material_id", batch)');
  const i2 = app.indexOf('supa.from("materials")\n          .delete().in("id", batch).select("id")');
  assert.ok(i1 > 0 && i2 > i1);
});

test("cache novo p/ admin atualizar", () => {
  assert.match(sw, /maxflix-v(69-transmissao-entrega|70-player-nativo|71-horizontal-pc|72-deitado-sem-espremer|73-cartao-escondido|74-apk-download|75-celular-tv-topo|76-player-lista-info-logo|77-troca-canal-direto|79-imagens-nomes|80-inicio-site|81-extensao-chrome|82-admin-canais-timeout|83-admin-canais-timeout|84-logo-filme-nomes|85-senha-adultos|86-senha-servidor|87-logo-apk|88-player-sobre-info|89-player-universal|90-volume-player|91-busca-apk|92-botao-diminuir|93-vitalicia|94-otimizacao|95-setinhas-trilhas|96-busca-site|97-generos-filmes|98-qualidade-audio|99-sincronizando-canais|100-plataformas-demo|101-logo-pc|102-sem-globoplay|103-player-rapido|104-plataformas-centradas|105-player-pc|106-embed-player|107-overlay-apk|108-fontes-rapidas|109-tv-rapido|110-player-desktop|111-extensao-auto|112-auto-site|113-history-pc|114-windows-libvlc|115-tela-preta|116-layout-sem-rolagem|117-desktop-inicio|118-versoes-atuais|119-interface-moderna)/);
});
