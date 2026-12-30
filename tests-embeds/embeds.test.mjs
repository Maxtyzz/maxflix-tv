import { test } from "node:test";
import assert from "node:assert";
// Fonte real (auditoria _shared 30/12/2026: sem espelho copiado).
import { validEmbedUrl, planAllowed, canonicalEmbedUrl, parseEmbedList,
  dedupeEmbedItems } from "../supabase/functions/_shared/embed.ts";

test("embed oficial HTTPS entra", () => {
  assert.ok(validEmbedUrl("https://www.youtube-nocookie.com/embed/abc123"));
  assert.ok(validEmbedUrl("https://player.vimeo.com/video/12345"));
  assert.ok(validEmbedUrl("https://fornecedor.example/embed/filme-1"));
});
test("stream/arquivo/http/página comum não entra", () => {
  assert.equal(validEmbedUrl("https://cdn.example/video.m3u8"), null);
  assert.equal(validEmbedUrl("https://cdn.example/embed/filme.mp4"), null);
  assert.equal(validEmbedUrl("http://www.youtube.com/embed/abc"), null);
  assert.equal(validEmbedUrl("https://github.com/naughty-doge/stremio-porn"), null);
  assert.equal(validEmbedUrl("https://127.0.0.1/embed/x"), null);
  assert.equal(validEmbedUrl("javascript:alert(1)"), null);
  assert.equal(validEmbedUrl(""), null);
});
test("plano permitido / admin sempre", () => {
  assert.equal(planAllowed([], "mensal", false), true);
  assert.equal(planAllowed(["anual"], "mensal", false), false);
  assert.equal(planAllowed(["anual"], "anual", false), true);
  assert.equal(planAllowed(["anual"], null, true), true);
});
test("canônica: watch/youtu.be/vimeo viram embed oficial, tracking sai", () => {
  assert.equal(canonicalEmbedUrl("https://www.youtube.com/watch?v=abc123XYZ&utm_source=x"),
    "https://www.youtube-nocookie.com/embed/abc123XYZ");
  assert.equal(canonicalEmbedUrl("https://youtu.be/abc123XYZ?si=zzz"),
    "https://www.youtube-nocookie.com/embed/abc123XYZ");
  assert.equal(canonicalEmbedUrl("https://vimeo.com/12345"),
    "https://player.vimeo.com/video/12345");
  assert.equal(canonicalEmbedUrl("https://fornecedor.example/embed/1?utm_campaign=a&rel=0"),
    "https://fornecedor.example/embed/1?rel=0");
});
test("lista lote +18: título|categoria, dedupe", () => {
  const items = parseEmbedList(
    "Filme A | https://fornecedor.example/embed/1 | Filmes +18\nhttps://fornecedor.example/embed/2\n# comentário\nsem url",
    { adult: true, category: "Padrão" });
  assert.equal(items.length, 3);
  assert.equal(items[0].category, "Filmes +18"); assert.equal(items[0].adult, true);
  assert.equal(items[1].category, "Padrão");
  const { unique, duplicates } = dedupeEmbedItems(
    [{embed_url:"a"},{embed_url:"a"},{embed_url:"b"}]);
  assert.equal(unique.length, 2); assert.equal(duplicates.length, 1);
});
