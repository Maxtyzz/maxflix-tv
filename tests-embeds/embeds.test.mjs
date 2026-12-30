import { test } from "node:test";
import assert from "node:assert";
// Mesmas regras puras de _shared/embed.ts (espelhadas p/ rodar em node;
// conferir junto ao alterar a fonte).
const EMBED_HOSTS = new Set(["www.youtube.com","youtube.com","www.youtube-nocookie.com","youtube-nocookie.com","player.vimeo.com","www.dailymotion.com","player.twitch.tv","open.spotify.com","geo.dailymotion.com"]);
const STREAM_EXT = /\.(m3u8|mpd|mp4|mkv|webm|mov|avi|ts)($|\?)/i;
function validEmbedUrl(raw){let u;try{u=new URL(String(raw??"").trim())}catch{return null}
  if(u.protocol!=="https:"||u.username||u.password)return null;
  const host=u.hostname.toLowerCase();
  if(!host.includes(".")||host==="localhost"||host.endsWith(".local"))return null;
  if(/^\d+\.\d+\.\d+\.\d+$/.test(host))return null;
  if(STREAM_EXT.test(u.pathname+u.search))return null;
  return /\/(embed|player|video|videos|watch)(\/|$|\?)/i.test(u.pathname)||EMBED_HOSTS.has(host)?u.toString():null;}
const planAllowed=(plans,planId,isAdmin)=>isAdmin||!plans?.length||(!!planId&&plans.includes(planId));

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
// Espelho de canonicalEmbedUrl/parseEmbedList/dedupeEmbedItems/oembedEndpoint
function canonicalEmbedUrl(raw){let u;try{u=new URL(String(raw??"").trim())}catch{return null}
  const host=u.hostname.toLowerCase().replace(/^www\./,"");
  const yt=host==="youtube.com"||host==="youtube-nocookie.com"?(u.pathname.match(/^\/(?:embed|shorts|live)\/([\w-]{6,})/)?.[1]||u.searchParams.get("v")):host==="youtu.be"?u.pathname.slice(1).split("/")[0]:null;
  if(yt&&/^[\w-]{6,}$/.test(yt))return `https://www.youtube-nocookie.com/embed/${yt}`;
  if(host==="vimeo.com"){const id=u.pathname.match(/^\/(\d+)/)?.[1];if(id)return `https://player.vimeo.com/video/${id}`;}
  const valid=validEmbedUrl(u.toString());if(!valid)return null;
  const c=new URL(valid);for(const k of [...c.searchParams.keys()])if(/^(utm_|si$|feature$|ref$|fbclid$|gclid$)/i.test(k))c.searchParams.delete(k);
  c.hash="";return c.toString();}
function parseEmbedList(text,defaults={}){const items=[];
  for(const line of String(text??"").split(/\r?\n/)){const t=line.trim();if(!t||t.startsWith("#"))continue;
    const parts=t.split(/\s*[|;\t]\s*/).filter(Boolean);
    const urlPart=parts.find(p=>/^https:\/\//i.test(p));
    if(!urlPart){items.push({title:t,embed_url:""});continue;}
    const others=parts.filter(p=>p!==urlPart);
    items.push({title:others[0]??"",embed_url:urlPart,category:others[1]??defaults.category??"Vídeos",adult:defaults.adult===true});}
  return items;}
function dedupeEmbedItems(items){const seen=new Set(),unique=[],duplicates=[];
  for(const it of items){if(seen.has(it.embed_url))duplicates.push(it);else{seen.add(it.embed_url);unique.push(it);}}
  return{unique,duplicates};}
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
