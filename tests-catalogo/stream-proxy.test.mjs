// HTTP importa e toca via proxy HTTPS: playlist reescrita p/ o proxy.
// Rodar: node --test tests-catalogo/stream-proxy.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { parseM3uReport, summarize }
  from "../supabase/functions/_shared/catalog.ts";
import { rewritePlaylist, isPlaylist }
  from "../supabase/functions/_shared/stream-proxy.ts";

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

test("playlist: segmentos/variantes/chave viram URL do proxy", () => {
  const pl = [
    "#EXTM3U", "#EXT-X-VERSION:3",
    '#EXT-X-KEY:METHOD=AES-128,URI="key.bin"',
    "#EXT-X-STREAM-INF:BANDWIDTH=800000", "low/index.m3u8",
    "#EXTINF:6.0,", "seg1.ts",
    "#EXTINF:6.0,", "http://cdn.exemplo.com/abs/seg2.ts?tok=1",
  ].join("\n");
  const out = rewritePlaylist(pl, "http://host.exemplo.com/live/ch.m3u8",
    (a) => "https://proxy.test/?u=" + encodeURIComponent(a));
  assert.match(out, /URI="https:\/\/proxy\.test\/\?u=http%3A%2F%2Fhost\.exemplo\.com%2Flive%2Fkey\.bin"/);
  assert.match(out, /u=http%3A%2F%2Fhost\.exemplo\.com%2Flive%2Flow%2Findex\.m3u8/);
  assert.match(out, /u=http%3A%2F%2Fhost\.exemplo\.com%2Flive%2Fseg1\.ts/);
  assert.match(out, /abs%2Fseg2\.ts%3Ftok%3D1/);
  assert.doesNotMatch(out, /^http:\/\//m);
  assert.equal(isPlaylist("http://x/ch.m3u8", ""), true);
  assert.equal(isPlaylist("http://x/ch.ts", "video/mp2t"), false);
});
