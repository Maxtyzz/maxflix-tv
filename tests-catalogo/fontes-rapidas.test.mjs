import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const app = readFileSync(new URL("../maxflix-publish/assets/app.js", import.meta.url), "utf8");
const sw = readFileSync(new URL("../maxflix-publish/sw.js", import.meta.url), "utf8");

// Extrai firstUsableStreams do app.js e executa de verdade, com
// streamCandidates simplificado (tocavel = tem url).
const src = app.match(/function firstUsableStreams[\s\S]*?\n}\n/)[0];
const firstUsableStreams = new Function(
  "streamCandidates", src + "; return firstUsableStreams;")(
  (s) => (s || []).filter((x) => x && x.url));
const demora = (ms, valor) => new Promise((r) => setTimeout(() => r(valor), ms));

test("primeiro addon com fonte tocavel libera sem esperar o lento", async () => {
  const t0 = Date.now();
  const streams = await firstUsableStreams([
    demora(10, [{ url: "https://a/x.m3u8" }]),
    demora(600, [{ url: "https://b/y.m3u8" }]),
  ], 50);
  assert.ok(Date.now() - t0 < 400, "nao esperou o addon lento");
  assert.deepEqual(streams.map((s) => s.url), ["https://a/x.m3u8"]);
});

test("fonte intocavel nao libera: espera quem tem fonte de verdade", async () => {
  const streams = await firstUsableStreams([
    demora(10, [{ infoHash: "abc" }]),
    demora(120, [{ url: "https://b/y.m3u8" }]),
  ], 30);
  assert.equal(streams.length, 2); // intocavel + tocavel, play usa a tocavel
  assert.ok(streams.some((s) => s.url));
});

test("ninguem tem fonte: devolve vazio depois de todos responderem", async () => {
  const streams = await firstUsableStreams([
    demora(10, []), demora(60, []),
    Promise.reject(new Error("addon fora")),
  ], 30);
  assert.deepEqual(streams, []);
});

test("fetchStreams: prazo 5s, play pelo primeiro, resto como reserva", () => {
  assert.match(app, /firstUsableStreams\(jobs\)/);
  assert.match(app, /null, 5000\)/);
  assert.match(app, /streams\.more = todas/);
  assert.match(app, /moreStreams: streams\.more \|\| null/);
  assert.match(app, /morePending/); // reserva lenta entra na fila
  assert.doesNotMatch(app, /Promise\.all\(liberados\.map/);
});

test("catalogos do addon e ficha em paralelo", () => {
  assert.match(app, /Promise\.all\(cats\.map\(async \(c, ci\)/);
  assert.match(app, /Promise\.any\(metaFontes\.map/);
  assert.match(app, /firstEp/); // 1o episodio pre-buscado sem hover
});

test("cache v108", () =>
  assert.match(sw, /maxflix-v108-fontes-rapidas|109-tv-rapido|110-player-desktop|111-extensao-auto|112-auto-site|113-history-pc|114-windows-libvlc|115-tela-preta|116-layout-sem-rolagem|117-desktop-inicio|118-versoes-atuais|119-interface-moderna/));
