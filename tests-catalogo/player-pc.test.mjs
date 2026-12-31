// Player PC (30/12 22:32: filme roda no cel/APK, nao no navegador):
// fonte de addon ganha rota reserva pelo proxy assinado (CORS/hotlink/
// HTTP), igual ao player nativo. Rodar: node --test tests-catalogo/player-pc.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { isPrivateStreamHost, rewriteMpd, templateMatches,
  validAddonStreamUrl } from "../supabase/functions/_shared/stream-proxy.ts";

const app = readFileSync(new URL("../maxflix-publish/assets/app.js",
  import.meta.url), "utf8");
const sw = readFileSync(new URL("../maxflix-publish/sw.js",
  import.meta.url), "utf8");
const entregar = readFileSync(new URL(
  "../supabase/functions/entregar-material/index.ts", import.meta.url), "utf8");
const proxy = readFileSync(new URL(
  "../supabase/functions/stream-proxy/index.ts", import.meta.url), "utf8");
const bundleEntregar = readFileSync(new URL(
  "../functions-bundle/entregar-material.ts", import.meta.url), "utf8");
const bundleProxy = readFileSync(new URL(
  "../functions-bundle/stream-proxy.ts", import.meta.url), "utf8");

test("URL de addon: http/https publica entra, privada/credencial nao", () => {
  assert.ok(validAddonStreamUrl("https://cdn.exemplo.com/filme.m3u8"));
  assert.ok(validAddonStreamUrl("http://cdn.exemplo.com:8080/filme.mp4"));
  assert.equal(validAddonStreamUrl("http://127.0.0.1/admin"), null);
  assert.equal(validAddonStreamUrl("http://192.168.0.1/x.m3u8"), null);
  assert.equal(validAddonStreamUrl("http://169.254.169.254/latest"), null);
  assert.equal(validAddonStreamUrl("https://user:pass@cdn.exemplo.com/x"), null);
  assert.equal(validAddonStreamUrl("file:///etc/passwd"), null);
  assert.equal(isPrivateStreamHost("fcdn.exemplo.com"), false);
});

test("MPD reescrito p/ proxy e template $Number$ confere", async () => {
  const mpd = `<MPD><BaseURL>https://cdn.exemplo.com/v/</BaseURL>` +
    `<SegmentTemplate media="seg-$Number$.m4s" initialization="init.m4s"/>` +
    `<SegmentURL media="https://outro.exemplo.com/a.m4s"/></MPD>`;
  const out = await rewriteMpd(mpd, "https://cdn.exemplo.com/v/filme.mpd",
    async (a) => "https://proxy.test/?u=" + encodeURIComponent(a)
      .replace(/%24/g, "$"));
  assert.doesNotMatch(out, /BaseURL/);
  assert.match(out, /media="https:\/\/proxy\.test\/\?u=https%3A%2F%2Fcdn\.exemplo\.com%2Fv%2Fseg-\$Number\$\.m4s"/);
  assert.match(out, /initialization="https:\/\/proxy\.test\//);
  assert.match(out, /outro\.exemplo\.com%2Fa\.m4s/);
  assert.equal(templateMatches("https://cdn.exemplo.com/v/seg-$Number$.m4s",
    "https://cdn.exemplo.com/v/seg-42.m4s"), true);
  assert.equal(templateMatches("https://cdn.exemplo.com/v/seg-$Number$.m4s",
    "https://evil.exemplo.com/seg-42.m4s"), false);
});

test("site: proxy assinado de reserva, HTTP entra, headers vao primeiro", () => {
  assert.match(app, /function addonProxyUrl\(stream\)/);
  assert.match(app, /fn\("entregar-material", \{\s*\n?\s*addon_url: stream\.url/);
  assert.match(app, /needsProxyFirst/);
  assert.match(app, /startAttach\(stream\.url, \[proxyPromise,[\s\S]{0,160}useExt\)/);
  assert.match(app, /\.filter\(st => \/\^https\?:\\\/\\\//);
  assert.match(sw, /maxflix-v105-player-pc|106-embed-player|107-overlay-apk|108-fontes-rapidas|109-tv-rapido|110-player-desktop|111-extensao-auto|112-auto-site|113-history-pc|114-windows-libvlc|115-tela-preta|116-layout-sem-rolagem|117-desktop-inicio|118-versoes-atuais|119-interface-moderna/);
});

test("servidor: so admin/assinante recebe proxy; token amarra a fonte", () => {
  assert.match(entregar, /body\.addon_url/);
  assert.match(entregar, /has_active_subscription/);
  assert.match(entregar, /signedAddonProxyUrl/);
  assert.match(proxy, /validAddonProxyToken\(exp, sig, u,/);
  assert.match(proxy, /refererParam \|\| \"origin\"/);
  assert.match(proxy, /rewriteMpd\(text, base, makeUrl\)/);
  for (const b of [bundleEntregar, bundleProxy]) {
    assert.match(b, /signedAddonProxyUrl/);
    assert.match(b, /validAddonProxyToken/);
    assert.doesNotMatch(b, /from "\.\.\/_shared/);
    assert.equal((b.match(/Deno\.serve/g) || []).length, 1);
  }
});
