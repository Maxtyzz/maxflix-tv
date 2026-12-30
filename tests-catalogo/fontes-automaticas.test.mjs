// Fontes automáticas: mesmo canal de várias listas = 1 canal com fontes
// vinculadas; fonte que não pega troca sozinha para a que funciona.
// Rodar: node --test tests-catalogo/fontes-automaticas.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const app = readFileSync(new URL(
  "../maxflix-publish/assets/app.js", import.meta.url), "utf8");
const slice = (a, b) => app.slice(app.indexOf(a), app.indexOf(b));
const ctx = {
  console,
  localStorage: { _m: {}, getItem(k) { return this._m[k] ?? null; },
    setItem(k, v) { this._m[k] = v; } },
  safeSetLocal(k, v) { ctx.localStorage.setItem(k, v); },
  deliveryCache: new Map(),
  deliverMaterial: async (id) => ({ url: id, type: "hls", proxy_url: null, name: id }),
  attachPlayer: async (video, url, type, proxy, opts) => {
    ctx.lastOpts = opts;
    if (url === "bad") throw new Error("morta");
  },
};
vm.createContext(ctx);
vm.runInContext(
  slice("function channelDedupeKey", "async function ensureCatalog") +
  slice("// SEM sondagem/corrida", "function bindCatalog"), ctx);

const ch = (id, name, extra = {}) => ({ id, name, availability: "unknown",
  accessible: true, logo_url: "l.png", tvg_id: "animal.br", epg: [], ...extra });

test("várias listas: 1 canal só, fontes vinculadas melhor primeiro", () => {
  const out = ctx.dedupeChannels([
    ch("a", "Animal Planet 4K [H265]"),
    ch("b", "Animal Planet FHD", { availability: "online" }),
    ch("c", "Outro Canal", { tvg_id: "outro.br" }),
  ]);
  assert.equal(out.length, 2);
  const animal = out.find((i) => i.source_count === 2);
  assert.equal(animal.id, "b"); // online + liso entra primeiro
  assert.equal(animal.sources.map((x) => x.id).join(","), "b,a");
});

test("fonte que não pega troca sozinha para a que funciona", async () => {
  const item = { id: "bad", name: "Canal", tvg_id: "c.br",
    sources: [ch("bad", "Canal FHD"), ch("good", "Canal HD")] };
  const attempts = [];
  const r = await ctx.playSources({}, item,
    { onAttempt: (i, n) => attempts.push(`${i + 1}/${n}`) });
  assert.equal(r.source.id, "good");
  assert.equal(attempts.join(","), "1/2,2/2");
  // última fonte que funcionou vira preferência do aparelho
  assert.match(ctx.localStorage.getItem("maxflix_source_pref"), /good/);
});

test("caiu tocando: onFatal pede troca para a próxima fonte", async () => {
  const item = { id: "good", name: "Canal2", tvg_id: "c2.br",
    sources: [ch("good", "Canal2 FHD"), ch("good2", "Canal2 HD")] };
  let switchedFrom = null;
  await ctx.playSources({}, item, { onSwitch: (id) => { switchedFrom = id; } });
  ctx.lastOpts.onFatal();
  assert.equal(switchedFrom, "good");
});

test("guia tem botão de fonte e failover ligado", () => {
  assert.match(app, /id="tv-source"/);
  assert.match(app, /playEntry\(e, \{ startAfterId: failedId \}\)/);
  assert.match(app, /fontes/);
});
