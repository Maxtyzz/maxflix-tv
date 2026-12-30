// subir-lista: dedupe na lista + existente vira update (upsert), nunca
// insert puro contra materials_url_unique.
// Rodar: node --test tests-catalogo/subir-lista.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parseM3uReport, parseJsonReport, summarize, mergeReports }
  from "../supabase/functions/_shared/catalog.ts";

const fn = readFileSync(new URL(
  "../supabase/functions/subir-lista/index.ts", import.meta.url), "utf8");
const bundle = readFileSync(new URL(
  "../functions-bundle/subir-lista.ts", import.meta.url), "utf8");
const app = readFileSync(new URL(
  "../maxflix-publish/assets/app.js", import.meta.url), "utf8");

const M3U = `#EXTM3U
#EXTINF:-1 tvg-id="a" group-title="Geral",Canal Novo
https://cdn.exemplo.com/novo.m3u8
#EXTINF:-1 tvg-id="b" group-title="Geral",Canal Existente
https://cdn.exemplo.com/existente.m3u8
#EXTINF:-1 group-title="Geral",Repetido na lista
https://cdn.exemplo.com/novo.m3u8
#EXTINF:-1 group-title="Geral",Inseguro
http://cdn.exemplo.com/http.m3u8
`;

test("novo adiciona, existente atualiza, repetido na lista ignora", () => {
  const items = parseM3uReport(M3U, true,
    new Set(["https://cdn.exemplo.com/existente.m3u8"]));
  // HTTP importa (entrega via proxy HTTPS); não é mais incompatível
  assert.deepEqual(items.map((i) => i.status),
    ["imported", "updated", "duplicate", "imported"]);
  assert.match(items[3].reason, /proxy HTTPS/);
  const s = summarize(items);
  assert.equal(s.added, 2); assert.equal(s.updated, 1);
  assert.equal(s.ignored, 1); assert.equal(s.imported, 3);
  assert.equal(s.excluded, 1); assert.equal(s.found, 4);
  assert.equal(s.incompatible, 0);
});

test("URL existente sem normalização no banco ainda casa (update)", () => {
  const items = parseM3uReport(M3U, true,
    new Set(["  https://CDN.exemplo.com:443/existente.m3u8 "]));
  assert.equal(items[1].status, "updated");
});

test("sem direitos: cadastra pendente invisível, sem publicar nem rebaixar", () => {
  const items = parseM3uReport(M3U, false,
    new Set(["https://cdn.exemplo.com/existente.m3u8"]));
  assert.equal(items[1].status, "pending_authorization");
  assert.match(items[1].reason, /invisível ao cliente/);
  assert.match(items[1].reason, /já estava autorizado, segue publicado/);
  assert.equal(summarize(items).updated, 0);
  assert.equal(summarize(items).imported, 0);
});

test("JSON: mesmo comportamento", () => {
  const items = parseJsonReport(JSON.stringify([
    { name: "A", url: "https://x.com/a.m3u8" },
    { name: "A2", url: "https://x.com/a.m3u8" },
    { name: "B", url: "https://x.com/b.m3u8" },
  ]), true, new Set(["https://x.com/b.m3u8"]));
  assert.deepEqual(items.map((i) => i.status),
    ["imported", "duplicate", "updated"]);
});

test("gravação é upsert na URL em todos os caminhos (sem insert puro)", () => {
  for (const src of [fn, bundle]) {
    assert.match(src, /\.upsert\(batch, \{ onConflict: "url" \}\)/);
    assert.match(src, /\.upsert\(batch\.map\(legacyOf\), \{ onConflict: "url" \}\)/);
    // insert em lote proibido; o linha-a-linha tem fallback conflito->update
    assert.doesNotMatch(src, /\.insert\(legacy\)/);
    assert.match(src, /res\.error && !prev/);
    // existentes paginados, sem o teto escondido do limit(5000)
    assert.match(src, /\.range\(from, from \+ 999\)/);
    assert.doesNotMatch(src, /\.limit\(5000\)/);
  }
  // frontend NÃO grava direto em materials (authenticated sem SELECT em
  // url => "permission denied for table materials"); só via Edge Function
  assert.doesNotMatch(app, /from\("materials"\)\.delete\(\)\.neq/);
  assert.doesNotMatch(app, /upsert\(legacy/);
  assert.match(app, /permission denied for table materials/);
});

test("bundle sem import relativo/remoto e com a lógica nova", () => {
  assert.doesNotMatch(bundle, /from\s+["']\.\.?\//);
  assert.doesNotMatch(bundle, /raw\.githubusercontent/);
  assert.match(bundle, /status: "updated"/);
});

const LISTA2 = `#EXTM3U
#EXTINF:-1 tvg-id="c" tvg-logo="https://x.com/c.png" group-title="Geral",Canal Novo
https://cdn.exemplo.com/novo.m3u8
#EXTINF:-1 tvg-id="d" group-title="Geral",Outro Canal
https://cdn.exemplo.com/outro.m3u8
#EXTINF:-1 tvg-id="b" group-title="Geral",Canal Existente reserva
https://cdn.exemplo.com/existente-reserva.m3u8
`;

test("várias listas ao mesmo tempo somam, sem duplicar URL entre listas", () => {
  const existing = new Set(["https://cdn.exemplo.com/existente.m3u8"]);
  const items = mergeReports([
    parseM3uReport(M3U, true, existing),
    parseM3uReport(LISTA2, true, existing),
  ]);
  const s = summarize(items);
  // lista1: novo+existente+repetido+http; lista2: mesmo novo (dup entre
  // listas, fica a ocorrência com logo), outro novo, reserva do existente
  assert.equal(s.found, 7);
  assert.equal(s.added, 4);      // novo, http, outro, reserva
  assert.equal(s.updated, 1);    // existente
  assert.equal(s.duplicates, 2); // repetido na lista1 + URL repetida entre listas
  assert.equal(s.incompatible, 0);
  const novo = items.find((i) => i.url.endsWith("/novo.m3u8") && i.status === "imported");
  assert.equal(novo.logo_url, "https://x.com/c.png"); // melhor ocorrência
});

test("repetido na mesma lista: fica a melhor ocorrência, outra é duplicada", () => {
  const lista = `#EXTM3U
#EXTINF:-1 group-title="Geral",Canal
http://cdn.exemplo.com/canal.m3u8
#EXTINF:-1 tvg-id="canal.br" tvg-logo="https://x.com/canal.png" group-title="Geral",Canal HD
http://cdn.exemplo.com/canal.m3u8
`;
  const items = mergeReports([parseM3uReport(lista, false, new Set())]);
  const s = summarize(items);
  assert.equal(s.found, 2);
  assert.equal(s.pending_authorization, 1); // cadastrado invisível, não ignorado
  assert.equal(s.duplicates, 1);
  assert.equal(s.ignored, 1);
  const kept = items.find((i) => i.status === "pending_authorization");
  assert.equal(kept.name, "Canal HD");
  assert.equal(kept.logo_url, "https://x.com/canal.png");
  assert.equal(kept.tvg_id, "canal.br");
});

test("relatório antigo HTTP não confunde: aviso + pendente fora dos ignorados", () => {
  assert.match(app, /outdatedHttpBanner/);
  assert.match(app, /Relatório antigo:/);
  assert.match(app, /Reimporte a mesma lista \(uma por vez\)/);
  assert.match(app, /pendentes de autorização \(cadastrados, invisíveis ao cliente\)/);
  assert.match(app, /summary\.ignored = summary\.found - summary\.imported/);
});

test("backend aceita lists[] e frontend manda várias de uma vez", () => {
  for (const src of [fn, bundle]) {
    assert.match(src, /body\.lists/);
    assert.match(src, /mergeReports\(lists\.map/);
    assert.match(src, /lists: lists\.length/);
  }
  assert.match(app, /name="list_urls"/);
  assert.match(app, /multiple/);
  assert.match(app, /Promise\.allSettled/);
  // várias listas: uma por vez por dentro, somando o relatório
  // lista grande vai em lotes de 400, sem duplicar content no payload
  assert.match(app, /chunkList/);
  assert.match(app, /blocks\.length <= 400/);
  assert.match(app, /lists: \[\{ filename: job\.filename, content: job\.content \}\]/);
  assert.doesNotMatch(app, /content: lists\[li\]\.content/);
  // erro da Edge Function mostra motivo real, nunca só "non-2xx"
  assert.match(app, /j\.detail/);
  assert.match(app, /respondeu HTTP/);
  for (const src of [fn, bundle]) {
    assert.match(src, /handleImport/);
    assert.match(src, /error: "import_failed"/);
  }
  // substituir seguro: backend não apaga antes de gravar os novos
  for (const src of [fn, bundle]) {
    assert.doesNotMatch(src, /delete\(\)\.neq\("id"/);
    assert.match(src, /replaced_removed/);
    assert.match(src, /replace === true && rights && rows\.length/);
  }
});

test("pendentes: cadastrado invisível, licença por fornecedor em lote", () => {
  const items = parseM3uReport(M3U, false, new Set());
  const s = summarize(items);
  assert.equal(s.pending_authorization, 3); // novo + existente + http
  assert.equal(s.imported, 0);              // nada publicado
  assert.equal(s.ignored, 1);               // só o duplicado; pendente não é ignorado
  assert.match(items[0].reason, /cadastrado tecnicamente.*invisível ao cliente/);
  for (const src of [fn, bundle]) {
    // pendente grava em materials desativado, sem direitos verificados
    assert.match(src, /"pending_authorization"\]\s*\n?\s*\.includes\(i\.status\)/);
    assert.match(src, /enabled: !pending/);
    assert.match(src, /rights_verified_at: pending \? null : now/);
    assert.match(src, /import_status: pending \? "pending_authorization" : "imported"/);
    // já autorizado nunca rebaixado; substituir só em importação autorizada
    assert.match(src, /não rebaixou nem alterou os direitos/);
    assert.match(src, /replace === true && rights && rows\.length/);
  }
  // grade/entrega/verificação respeitam o pendente sem travar o técnico
  const catalogo = readFileSync(new URL(
    "../supabase/functions/catalogo/index.ts", import.meta.url), "utf8");
  assert.match(catalogo, /!\(i\.import_status === "pending_authorization" && !i\.rights_verified_at\)/);
  const entregar = readFileSync(new URL(
    "../supabase/functions/entregar-material/index.ts", import.meta.url), "utf8");
  assert.match(entregar, /error: "pending_authorization" \}, 403/);
  const verificar = readFileSync(new URL(
    "../supabase/functions/verificar-canais/index.ts", import.meta.url), "utf8");
  assert.match(verificar, /enabled\.eq\.true,import_status\.eq\.pending_authorization/);
  assert.match(verificar, /Nunca apagar o pendente/);
  // painel: aprovar licença do fornecedor libera todos; individual é update
  assert.match(app, /admin_approve_pending/);
  assert.match(app, /Aprovar licença e publicar pendentes do fornecedor/);
  assert.match(app, /imp-license-reuse/);
  assert.match(app, /from\("materials"\)\.update\(patch\)\.eq\("id", matId\)/);
  assert.match(app, /!\(i\.import_status === "pending_authorization" && !i\.rights_verified_at\)/);
  const mig = readFileSync(new URL(
    "../supabase/migrations/20261230_pendentes_autorizacao.sql", import.meta.url), "utf8");
  assert.match(mig, /admin_approve_pending/);
  assert.match(mig, /import_status <> 'pending_authorization'/);
  assert.match(mig, /license_note_required/);
});

test("licença simplificada: uma autorização por fornecedor, nota opcional", () => {
  const fn = readFileSync(new URL(
    "../supabase/functions/subir-lista/index.ts", import.meta.url), "utf8");
  const app = readFileSync(new URL(
    "../maxflix-publish/assets/app.js", import.meta.url), "utf8");
  const mig = readFileSync(new URL(
    "../supabase/migrations/20261230_licenca_fornecedor.sql", import.meta.url), "utf8");
  // nota não é mais obrigatória em nenhum caminho
  assert.doesNotMatch(fn, /license_note_required/);
  assert.doesNotMatch(app, /preencha a nota de licença/);
  // autorização única por fornecedor, associada automaticamente
  assert.match(fn, /from\("provider_licenses"\)/);
  assert.match(fn, /providerAuthorized/);
  assert.match(mig, /create table if not exists public\.provider_licenses/);
  assert.match(mig, /admin_set_provider_license/);
  assert.match(mig, /p_license_note text default ''/);
  // autorizado não some por status antigo; publica se compatível
  assert.match(mig, /rights_verified_at is not null\n   and import_status = 'pending_authorization'/);
  assert.match(app, /!\(i\.import_status === "pending_authorization" && !i\.rights_verified_at\)/);
  // admin vê todos, sem dedupe nem corte
  assert.match(app, /adminChannels = \(data \|\| \[\]\)\.map\(normalizeChannel\)/);
  assert.doesNotMatch(app, /provider \|\| ""\)\)\.toLowerCase\(\)\.includes\(q\)\)\s*\.slice/);
});

test("admin: tirar do invisível e ativar todos/por fornecedor/canal", () => {
  const mig = readFileSync(new URL(
    "../supabase/migrations/20261230_admin_ativar_invisiveis.sql",
    import.meta.url), "utf8");
  // RPC admin-only, ativa todos os pendentes (ou só um fornecedor),
  // cadastra a autorização do fornecedor e registra em audit_log
  assert.match(mig, /admin_activate_all_pending/);
  assert.match(mig, /if not public\.is_admin\(\) then raise exception 'forbidden'/);
  assert.match(mig, /enabled = true, import_status = 'imported'/);
  assert.match(mig, /insert into public\.provider_licenses/);
  assert.match(mig, /insert into public\.audit_log/);
  assert.match(mig, /revoke all on function public\.admin_activate_all_pending\(text,text\) from public, anon/);
  // painel Canais premium: opção visível no topo, não só no relatório
  assert.match(app, /activate-pending-panel/);
  assert.match(app, /Tirar do invisível e ativar TODOS/);
  assert.match(app, /data-activate-provider/);
  assert.match(app, /data-activate-one/);
  assert.match(app, /supa\.rpc\("admin_activate_all_pending"/);
  // ativação exige o admin confirmar a autorização comercial
  assert.match(app, /você declara que tem autorização comercial/);
});
