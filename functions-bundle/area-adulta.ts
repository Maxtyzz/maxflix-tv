// MAXFLIX TV — Edge Function `area-adulta` em arquivo único auto-contido.
// Gerado de supabase/functions/area-adulta/index.ts + _shared embutido (sem imports relativos).
// Não editar à mão: regenerar a partir das fontes. Ver README.md (Verify JWT/secrets).

import { createClient } from "jsr:@supabase/supabase-js@2";

// ---- embutido: _shared/plans.ts ----
// Planos travados no servidor. Nunca confiar em preço vindo do navegador.
// price_cents = preço base (venda direta). Revendedor aprovado define o
// próprio preço de venda por plano (acima da base; reseller_price_cents é
// só o preço sugerido/padrão). Divisão de cada venda pelo link dele:
// 40% revendedor (comissão pendente, repasse Pix último dia do mês) e
// 60% dono. Preço do revendedor vem do banco, nunca do navegador do cliente.
const PLANS: Record<string, { name: string; price_cents: number;
  reseller_price_cents: number; duration_months: number }> = {
  mensal: { name: "Mensal", price_cents: 999, reseller_price_cents: 1899, duration_months: 1 },
  trimestral: { name: "Trimestral", price_cents: 2690, reseller_price_cents: 4999, duration_months: 3 },
  semestral: { name: "Semestral", price_cents: 4990, reseller_price_cents: 8999, duration_months: 6 },
  anual: { name: "Anual", price_cents: 8990, reseller_price_cents: 15999, duration_months: 12 },
};
const RESELLER_PERCENT = 40;
const OWNER_PERCENT = 60;
const MAX_RESELLER_PRICE_CENTS = 99900; // teto anti-abuso: R$ 999,00
// Preço livre do revendedor: inteiro, acima da base do plano, até o teto.
function validResellerPrice(plan: { price_cents: number },
  cents: unknown): boolean {
  const c = Number(cents);
  return Number.isInteger(c) && c > plan.price_cents &&
    c <= MAX_RESELLER_PRICE_CENTS;
}
// Valor cobrado: direto = base; via revendedor = preço que ELE definiu
// (salvo no banco); sem preço próprio válido, usa o sugerido da tabela.
function chargeCents(plan: { price_cents: number; reseller_price_cents: number },
  viaReseller: boolean, customCents?: unknown): number {
  if (!viaReseller) return plan.price_cents;
  return validResellerPrice(plan, customCents)
    ? Number(customCents) : plan.reseller_price_cents;
}
// Divisão 40/60 do valor da venda pelo link do revendedor.
function splitResellerSale(amountCents: number):
  { commission_cents: number; owner_cents: number } {
  const commission_cents = Math.round(amountCents * RESELLER_PERCENT / 100);
  return { commission_cents, owner_cents: amountCents - commission_cents };
}
// Lucro do revendedor por venda (repasse): 40% do preço de venda dele.
function resellerProfitCents(plan: { price_cents: number;
  reseller_price_cents: number }, customCents?: unknown): number {
  return splitResellerSale(chargeCents(plan, true, customCents)).commission_cents;
}
const cors = {
  "Access-Control-Allow-Origin": (((globalThis as any).Deno?.env.get("PUBLIC_URL") ?? "*").replace(/\/$/,"").replace(/(https?:\/\/[^/]+).*/,"$1")),
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });
function addMonths(date: Date, months: number): Date {
  const d = new Date(date); const day = d.getUTCDate();
  d.setUTCDate(1); d.setUTCMonth(d.getUTCMonth() + months);
  const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(day, last)); return d;
}
// ---- embutido: _shared/adult.ts ----
// Regras puras da área +18 (testáveis): PIN, bloqueio e sessão.
const ADULT_IDLE_MINUTES = 5;
const ADULT_MAX_ATTEMPTS = 5;
const ADULT_LOCK_MINUTES = 15;
const validPin = (p: unknown) => /^\d{4}$/.test(String(p ?? ""));
const pinLocked = (lockedUntil: string | null, now = new Date()) =>
  !!lockedUntil && new Date(lockedUntil) > now;
function nextFailure(attempts: number, now = new Date()) {
  const failed = attempts + 1;
  return { failed_attempts: failed,
    locked_until: failed >= ADULT_MAX_ATTEMPTS
      ? new Date(now.getTime() + ADULT_LOCK_MINUTES * 60000).toISOString() : null };
}
const sessionExpired = (expiresAt: string, now = new Date()) =>
  new Date(expiresAt) <= now;
const sessionExpiry = (now = new Date()) =>
  new Date(now.getTime() + ADULT_IDLE_MINUTES * 60000).toISOString();
// ---- area-adulta/index.ts ----
// Área +18 isolada: assinatura ativa (ou admin vitalício) + maioridade
// confirmada + PIN de 4 dígitos com hash PBKDF2 no backend. Catálogo e
// reprodução só com sessão curta validada aqui; nada +18 vai ao navegador
// antes do desbloqueio. Só addon autorizado pelo admin, sem DRM/torrent.

// Chaves novas do Supabase (sb_publishable_/sb_secret_): projetos novos podem
// não injetar SUPABASE_ANON_KEY/SUPABASE_SERVICE_ROLE_KEY legados; nesse caso
// as chaves vêm em SUPABASE_PUBLISHABLE_KEYS/SUPABASE_SECRET_KEYS (JSON).
function envKey(legacy: string, jsonName: string): string {
  const direct = Deno.env.get(legacy);
  if (direct) return direct;
  try {
    const dict = JSON.parse(Deno.env.get(jsonName) ?? "{}");
    return String(dict.default ?? Object.values(dict)[0] ?? "");
  } catch { return ""; }
}
const anonKey = () => envKey("SUPABASE_ANON_KEY", "SUPABASE_PUBLISHABLE_KEYS");
const serviceKey = () => envKey("SUPABASE_SERVICE_ROLE_KEY", "SUPABASE_SECRET_KEYS");

const enc = new TextEncoder();
const hex = (b: ArrayBuffer) => [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, "0")).join("");
async function hashPin(pin: string, saltHex: string) {
  const salt = Uint8Array.from(saltHex.match(/../g)!.map(h => parseInt(h, 16)));
  const key = await crypto.subtle.importKey("raw", enc.encode(pin), "PBKDF2", false, ["deriveBits"]);
  return hex(await crypto.subtle.deriveBits(
    { name: "PBKDF2", hash: "SHA-256", salt, iterations: 120000 }, key, 256));
}
const sha256 = async (s: string) => hex(await crypto.subtle.digest("SHA-256", enc.encode(s)));
const randHex = (n: number) => hex(crypto.getRandomValues(new Uint8Array(n)).buffer);
function safeEq(a: string, b: string) {
  if (a.length !== b.length) return false;
  let d = 0; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", {
    headers: { ...cors, "x-maxflix-version": "area-adulta-20261230-2" } });
  if (req.method !== "POST") return json({ error: "method" }, 405);
  const auth = req.headers.get("Authorization") ?? "";
  const jwt = auth.replace(/^Bearer\s+/i, "").trim();
  const supa = createClient(Deno.env.get("SUPABASE_URL")!, anonKey(),
    { global: { headers: { Authorization: auth } },
      auth: { persistSession: false, autoRefreshToken: false } });
  // getUser() sem argumento depende de sessão local (inexistente na Edge
  // Function); o JWT do usuário precisa ir explícito.
  const { data: { user }, error: userError } = await supa.auth.getUser(jwt);
  if (!user) {
    console.error("area-adulta getUser falhou", userError?.code, userError?.message);
    return json({ error: "unauthorized" }, 401);
  }
  const admin = createClient(Deno.env.get("SUPABASE_URL")!, serviceKey(),
    { auth: { persistSession: false, autoRefreshToken: false } });
  const body = await req.json().catch(() => ({}));
  const action = String(body.action ?? "status");
  // Perfil: service_role primeiro; se a consulta falhar (ex.: tabela sem
  // GRANT para service_role em projeto novo, erro 42501) ou não achar,
  // tenta pelo cliente do próprio usuário (policy profiles_own_read).
  // Erro de consulta NUNCA vira "não é admin" silencioso.
  let { data: prof, error: profError } = await admin.from("profiles")
    .select("name,role").eq("id", user.id).maybeSingle();
  if (profError || !prof) {
    if (profError) console.error("area-adulta profiles via service_role falhou",
      profError.code, profError.message);
    const own = await supa.from("profiles").select("name,role")
      .eq("id", user.id).maybeSingle();
    if (own.data) { prof = own.data; profError = null; }
    else if (own.error) {
      console.error("area-adulta profiles via usuário falhou",
        own.error.code, own.error.message);
      profError = profError ?? own.error;
    }
  }
  if (!prof && profError)
    return json({ error: "profile_lookup_failed", code: profError.code ?? null }, 500);
  const isAdmin = prof?.role === "admin";
  const { data: sub } = await admin.from("subscriptions").select("status,expires_at,plan_id")
    .eq("user_id", user.id).maybeSingle();
  const activeSub = sub?.status === "active" && sub.expires_at && new Date(sub.expires_at) > new Date();
  const entitled = isAdmin || activeSub;
  const { data: pinRow } = await admin.from("adult_pins").select("*").eq("user_id", user.id).maybeSingle();

  // ---- painel admin: addons +18 autorizados ----
  if (action.startsWith("admin_")) {
    if (!isAdmin) return json({ error: "forbidden",
      reason: prof ? "role_not_admin" : "profile_missing" }, 403);
    if (action === "admin_list") {
      const { data } = await admin.from("adult_addons").select("*").order("created_at");
      return json({ addons: data ?? [] });
    }
    if (action === "admin_add") {
      const manifestUrl = String(body.manifest_url ?? "").trim();
      if (!/^https:\/\/.+\/manifest\.json/.test(manifestUrl)) return json({ error: "invalid_manifest" }, 400);
      let name = String(body.name ?? "").trim().slice(0, 80), version = "", availability = "unknown";
      try { const m = await (await fetch(manifestUrl)).json();
        name = name || String(m.name || m.id || "Addon +18").slice(0, 80);
        version = String(m.version || ""); availability = "online"; } catch { /* registra mesmo assim */ }
      const { data, error } = await admin.from("adult_addons").upsert({
        name: name || "Addon +18", manifest_url: manifestUrl, version, availability,
        rights_confirmed: body.rights_confirmed === true,
        license_note: String(body.license_note ?? "").slice(0, 500),
        enabled: body.enabled === true, last_checked_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      }, { onConflict: "manifest_url" }).select().single();
      if (error) {
        console.error("area-adulta admin_add upsert falhou", error.code, error.message);
        return json({ error: "save_failed", code: error.code ?? null }, 500);
      }
      return json({ ok: true, addon: data });
    }
    const id = String(body.id ?? "");
    if (!id) return json({ error: "missing_id" }, 400);
    if (action === "admin_remove") {
      await admin.from("adult_addons").delete().eq("id", id);
      return json({ ok: true });
    }
    if (action === "admin_save") {
      const plans = Array.isArray(body.plans) ? body.plans.filter((p: string) =>
        ["mensal","trimestral","semestral","anual"].includes(p)) : [];
      await admin.from("adult_addons").update({
        enabled: body.enabled === true, rights_confirmed: body.rights_confirmed === true,
        license_note: String(body.license_note ?? "").slice(0, 500),
        block_reason: String(body.block_reason ?? "").slice(0, 300), plans,
        updated_at: new Date().toISOString(),
      }).eq("id", id);
      return json({ ok: true });
    }
    if (action === "admin_revalidate") {
      const { data: a } = await admin.from("adult_addons").select("*").eq("id", id).maybeSingle();
      if (!a) return json({ error: "not_found" }, 404);
      let availability = "offline", version = a.version, name = a.name;
      try { const m = await (await fetch(a.manifest_url)).json();
        availability = "online"; version = String(m.version || version);
        name = String(m.name || name).slice(0, 80); } catch { /* offline */ }
      await admin.from("adult_addons").update({ availability, version, name,
        last_checked_at: new Date().toISOString(), updated_at: new Date().toISOString() }).eq("id", id);
      return json({ ok: true, availability, version, name });
    }
    return json({ error: "unknown_action" }, 400);
  }

  if (action === "status")
    return json({ entitled, is_admin: isAdmin, has_pin: !!pinRow,
      age_confirmed: !!pinRow?.age_confirmed_at,
      locked: pinLocked(pinRow?.locked_until ?? null) });
  if (!entitled) return json({ error: "subscription_required" }, 403);

  if (action === "setup") {
    if (pinRow) return json({ error: "pin_exists" }, 409);
    if (body.age_confirmed !== true) return json({ error: "age_required" }, 400);
    if (!validPin(body.pin) || body.pin !== body.pin_confirm)
      return json({ error: "pin_mismatch" }, 400);
    const salt = randHex(16);
    const { error } = await admin.from("adult_pins").insert({
      user_id: user.id, pin_salt: salt, pin_hash: await hashPin(String(body.pin), salt),
      age_confirmed_at: new Date().toISOString() });
    if (error) return json({ error: "save_failed" }, 500);
    return json({ ok: true, has_pin: true });
  }

  if (action === "recover") {
    // Recuperação só com reautenticação do titular (senha da conta).
    if (!validPin(body.pin) || body.pin !== body.pin_confirm)
      return json({ error: "pin_mismatch" }, 400);
    const check = createClient(Deno.env.get("SUPABASE_URL")!, anonKey());
    const { data: reauth, error } = await check.auth.signInWithPassword(
      { email: user.email ?? "", password: String(body.password ?? "") });
    if (error || reauth.user?.id !== user.id) return json({ error: "reauth_failed" }, 401);
    if (body.age_confirmed !== true && !pinRow) return json({ error: "age_required" }, 400);
    const salt = randHex(16);
    await admin.from("adult_pins").upsert({
      user_id: user.id, pin_salt: salt, pin_hash: await hashPin(String(body.pin), salt),
      age_confirmed_at: pinRow?.age_confirmed_at ?? new Date().toISOString(),
      failed_attempts: 0, locked_until: null, updated_at: new Date().toISOString(),
    }, { onConflict: "user_id" });
    await admin.from("adult_sessions").delete().eq("user_id", user.id);
    return json({ ok: true });
  }

  if (action === "unlock") {
    if (!pinRow) return json({ error: "pin_not_set" }, 409);
    if (pinLocked(pinRow.locked_until)) return json({ error: "pin_locked",
      locked_until: pinRow.locked_until }, 423);
    if (!validPin(body.pin)) return json({ error: "invalid_pin" }, 400);
    const hash = await hashPin(String(body.pin), pinRow.pin_salt);
    if (!safeEq(hash, pinRow.pin_hash)) {
      const next = nextFailure(pinRow.failed_attempts ?? 0);
      await admin.from("adult_pins").update({ ...next,
        updated_at: new Date().toISOString() }).eq("user_id", user.id);
      return json({ error: next.locked_until ? "pin_locked" : "wrong_pin",
        attempts_left: Math.max(0, 5 - next.failed_attempts),
        locked_until: next.locked_until }, 401);
    }
    await admin.from("adult_pins").update({ failed_attempts: 0, locked_until: null,
      updated_at: new Date().toISOString() }).eq("user_id", user.id);
    const token = randHex(32);
    await admin.from("adult_sessions").insert({ user_id: user.id,
      token_hash: await sha256(token), expires_at: sessionExpiry() });
    return json({ ok: true, session_token: token, idle_minutes: 5 });
  }

  // Daqui em diante exige sessão +18 válida (desbloqueio recente).
  const token = String(body.session_token ?? "");
  if (!token) return json({ error: "adult_locked" }, 423);
  const { data: session } = await admin.from("adult_sessions").select("*")
    .eq("token_hash", await sha256(token)).eq("user_id", user.id).maybeSingle();
  if (!session || sessionExpired(session.expires_at)) {
    if (session) await admin.from("adult_sessions").delete().eq("id", session.id);
    return json({ error: "adult_locked" }, 423);
  }
  if (action === "lock") {
    await admin.from("adult_sessions").delete().eq("id", session.id);
    return json({ ok: true, locked: true });
  }
  // Inatividade: cada uso renova a janela curta; parado, expira e bloqueia.
  await admin.from("adult_sessions").update({
    last_seen_at: new Date().toISOString(), expires_at: sessionExpiry(),
  }).eq("id", session.id);
  if (action === "heartbeat") return json({ ok: true });

  const { data: addons } = await admin.from("adult_addons").select("*")
    .eq("enabled", true).eq("rights_confirmed", true);
  const usable = (addons ?? []).filter(a =>
    isAdmin || !a.plans?.length || a.plans.includes(sub?.plan_id));
  const base = (a: { manifest_url: string }) => a.manifest_url.replace(/\/manifest\.json.*$/, "");

  if (action === "catalog") {
    const rails = [];
    for (const a of usable) {
      try {
        const manifest = await (await fetch(a.manifest_url)).json();
        for (const c of (manifest.catalogs || []).slice(0, 4)) {
          const data = await (await fetch(
            `${base(a)}/catalog/${c.type}/${encodeURIComponent(c.id)}.json`)).json();
          const metas = (data.metas || []).slice(0, 60).map((m: Record<string, unknown>) => ({
            id: m.id, name: m.name, poster: m.poster, year: m.releaseInfo || m.year,
            rating: m.imdbRating, genres: m.genres || [], description: m.description || "",
            type: c.type }));
          if (metas.length) rails.push({ addon_id: a.id, addon: a.name,
            category: c.name || c.id, type: c.type, metas });
        }
      } catch { /* addon fora do ar não quebra a área */ }
    }
    return json({ rails });
  }
  if (action === "stream") {
    const a = usable.find(x => x.id === String(body.addon_id ?? ""));
    if (!a) return json({ error: "addon_not_authorized" }, 403);
    const type = ["movie", "series"].includes(String(body.type)) ? String(body.type) : "movie";
    try {
      const data = await (await fetch(
        `${base(a)}/stream/${type}/${encodeURIComponent(String(body.meta_id ?? ""))}.json`)).json();
      // Devolve TODAS as fontes HTTPS diretas (sem DRM/torrent): o player
      // ordena e tenta uma a uma — a primeira pode estar fora do ar.
      const streams = (data.streams || [])
        .filter((st: Record<string, unknown>) =>
          /^https:\/\//.test(String(st.url ?? "")) && !st.drm && !st.infoHash)
        .slice(0, 20)
        .map((st: Record<string, unknown>) => ({ url: st.url,
          title: st.title || st.name || a.name, behaviorHints: st.behaviorHints ?? null }));
      if (!streams.length) return json({ error: "no_authorized_stream" }, 404);
      return json({ url: streams[0].url, title: streams[0].title, streams });
    } catch { return json({ error: "addon_unavailable" }, 502); }
  }
  return json({ error: "unknown_action" }, 400);
});
