// HTTP importa e toca via proxy HTTPS: playlist reescrita p/ o proxy.
// Rodar: node --test tests-catalogo/stream-proxy.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { parseM3uReport, summarize }
  from "../supabase/functions/_shared/catalog.ts";
import { rewritePlaylist, isPlaylist, signSegment, validSegment }
  from "../supabase/functions/_shared/stream-proxy.ts";
import { readFileSync } from "node:fs";

test("lista só HTTP: nada incompatível", () => {
  const m3u = "#EXTM3U\n" + Array.from({ length: 2861 }, (_, i) =>
    `#EXTINF:-1 group-title="G",Canal ${i}\nhttp://host${i % 7}.exemplo.com:8080/live/u/p/${i}.ts`
  ).join("\n");
  const items = parseM3uReport(m3u, true, new Set());
  // teto de 10000 por lista: os 2861 entram inteiros, sem corte silencioso
  assert.equal(items.length, 2861);
  assert.equal(summarize(items).incompatible, 0);
  assert.equal(summarize(items).added, 2861);
});

test("playlist: segmentos/variantes/chave viram URL do proxy", async () => {
  const pl = [
    "#EXTM3U", "#EXT-X-VERSION:3",
    '#EXT-X-KEY:METHOD=AES-128,URI="key.bin"',
    "#EXT-X-STREAM-INF:BANDWIDTH=800000", "low/index.m3u8",
    "#EXTINF:6.0,", "seg1.ts",
    "#EXTINF:6.0,", "http://cdn.exemplo.com/abs/seg2.ts?tok=1",
  ].join("\n");
  const out = await rewritePlaylist(pl, "http://host.exemplo.com/live/ch.m3u8",
    async (a) => "https://proxy.test/?u=" + encodeURIComponent(a));
  assert.match(out, /URI="https:\/\/proxy\.test\/\?u=http%3A%2F%2Fhost\.exemplo\.com%2Flive%2Fkey\.bin"/);
  assert.match(out, /u=http%3A%2F%2Fhost\.exemplo\.com%2Flive%2Flow%2Findex\.m3u8/);
  assert.match(out, /u=http%3A%2F%2Fhost\.exemplo\.com%2Flive%2Fseg1\.ts/);
  assert.match(out, /abs%2Fseg2\.ts%3Ftok%3D1/);
  assert.doesNotMatch(out, /^http:\/\//m);
  assert.equal(isPlaylist("http://x/ch.m3u8", ""), true);
  assert.equal(isPlaylist("http://x/ch.ts", "video/mp2t"), false);
});

test("segmento de CDN: só toca com assinatura do próprio proxy", async () => {
  const u = "http://cdn.outro-host.com/seg1.ts?tok=1";
  const sig = await signSegment("segredo", "mat1", "9999999999", u);
  assert.equal(await validSegment("segredo", "mat1", "9999999999", u, sig), true);
  // URL trocada ou assinatura de outro canal não passa (sem proxy aberto)
  assert.equal(await validSegment("segredo", "mat1", "9999999999",
    "http://cdn.outro-host.com/seg2.ts", sig), false);
  assert.equal(await validSegment("segredo", "mat2", "9999999999", u, sig), false);
  assert.equal(await validSegment("segredo", "mat1", "9999999999", u, ""), false);
});

test("entregar-material manda proxy_url de fallback e player usa", () => {
  const entregar = readFileSync(new URL(
    "../supabase/functions/entregar-material/index.ts", import.meta.url), "utf8");
  assert.match(entregar, /proxy_url: proxyUrl/);
  const app = readFileSync(new URL(
    "../maxflix-publish/assets/app.js", import.meta.url), "utf8");
  assert.match(app, /attachPlayer\(video, firstUrl, d\.type, fallbackQueue/);
  assert.match(app, /recoverMediaError/);
  assert.match(app, /fallbackQueue/);
});
