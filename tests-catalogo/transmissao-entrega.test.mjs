// Transmissao nao entregue (foto 30/12 18:11, Cartoon Network 720p
// "indisponivel" com o fornecedor no ar): proxy sempre primeiro
// matava canal HTTPS que tocaria direto, prazo do player menor que
// a espera do proxy, .ts HTTPS no player nativo e timeout do proxy
// cortando o corpo do stream.
// Rodar: node --test tests-catalogo/transmissao-entrega.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const app = readFileSync(new URL("../maxflix-publish/assets/app.js", import.meta.url), "utf8");
const sw = readFileSync(new URL("../maxflix-publish/sw.js", import.meta.url), "utf8");
const entregar = readFileSync(new URL("../supabase/functions/entregar-material/index.ts", import.meta.url), "utf8");
const entregarBundle = readFileSync(new URL("../functions-bundle/entregar-material.ts", import.meta.url), "utf8");
const proxy = readFileSync(new URL("../supabase/functions/stream-proxy/index.ts", import.meta.url), "utf8");
const proxyBundle = readFileSync(new URL("../functions-bundle/stream-proxy.ts", import.meta.url), "utf8");

test("sem sondagem: uma conexao por vez, proxy primeiro, direto reserva", () => {
  // Corrida/sondagem queimava a unica conexao do provedor (History
  // tocava no APK e nao no PC, 30/12 18:52).
  assert.doesNotMatch(app, /probeManifest|raceRoute/);
  assert.match(app, /return \[d\.proxy_url, d\.url\];\n\}/);
  assert.match(app, /if \(!\/\^https:\/i\.test\(d\.url \|\| ""\)\) return \[d\.proxy_url, null\]/);
  assert.match(app, /let \[firstUrl, fallbackUrl\] = await routeOrder\(d, src\.id\)/);
});
test("prazo estourado troca de rota em vez de declarar morto", () => {
  assert.match(app, /armDeadline = \(ms, onExpire\)/);
  assert.match(app, /routeIndex < fallbackQueue\.length[\s\S]{0,600}loadRoute\(fb\)/);
  assert.match(app, /deliveryCache\.delete\(String\(src\.id\)\)/);
});
test("proxy pede .m3u8 antes de abrir o .ts", () => {
  for (const src of [proxy, bundleProxy()])
    assert.match(src, /prefetchedPlaylist/);
  function bundleProxy() { return proxyBundle; }
});
test("prazo do player cabe a entrega do proxy", () => {
  assert.match(app, /manifestLoadingTimeOut: opts\.live \? 9000 : 8000/);
  assert.match(app, /sources\.length > 1 \? 12000 : 16000[\s\S]{0,80}sources\.length > 1 \? 20000 : 30000/);
});
test(".ts e canal sem extensao tocam como HLS, nao no nativo", () => {
  for (const src of [entregar, entregarBundle]) {
    assert.match(src, /kind === "channel"/);
    assert.match(src, /\? "hls" : streamType\(mat\.url\)/);
  }
  // player universal: .ts direto vai de MPEGTS.js, sem extensao tenta
  // HLS -> MPEGTS -> Shaka -> nativo; proxy continua entregando playlist
  assert.match(app, /case "mpegts": return mseEngines\(\["mpegts", "hls", "native"\]\)/);
  assert.match(app, /default: return mseEngines\(\["hls", "mpegts", "shaka", "native"\]\)/);
});
test("erro do player nativo ainda tenta a outra rota", () => {
  assert.match(app, /video\.onerror = \(\) => \{[\s\S]*?if \(!settled\) nextEngine\(err\)/);
});
test("proxy pede como navegador/player e nao corta o corpo", () => {
  for (const src of [proxy, proxyBundle]) {
    assert.match(src, /Chrome\/131/);
    assert.match(src, /VLC\/3\.0\.20/);
    assert.match(src, /headers\.Referer = new URL\(url\)\.origin/);
    assert.match(src, /clearTimeout\(timer\);/);
    assert.doesNotMatch(src, /AbortSignal\.timeout\(u \? 30000 : 8000\)/);
    assert.match(src, /fornecedor nao entregou a playlist/);
  }
});
test("cache novo p/ entrega atualizar", () => {
  assert.match(sw, /maxflix-v72-deitado-sem-espremer|73-cartao-escondido|74-apk-download|75-celular-tv-topo|76-player-lista-info-logo|77-troca-canal-direto|79-imagens-nomes|80-inicio-site|81-extensao-chrome|82-admin-canais-timeout|83-admin-canais-timeout|84-logo-filme-nomes|85-senha-adultos|86-senha-servidor|87-logo-apk|88-player-sobre-info|89-player-universal|90-volume-player|91-busca-apk|92-botao-diminuir|93-vitalicia|94-otimizacao|95-setinhas-trilhas|96-busca-site|97-generos-filmes|98-qualidade-audio|99-sincronizando-canais|100-plataformas-demo|101-logo-pc|102-sem-globoplay|103-player-rapido|104-plataformas-centradas|105-player-pc|106-embed-player|107-overlay-apk|108-fontes-rapidas|109-tv-rapido|110-player-desktop|111-extensao-auto|112-auto-site|113-history-pc|114-windows-libvlc|115-tela-preta|116-layout-sem-rolagem|117-desktop-inicio|118-versoes-atuais|119-interface-moderna/);
});
