import { createClient } from "jsr:@supabase/supabase-js@2";
import { cors, json } from "../_shared/plans.ts";
import { streamType } from "../_shared/catalog.ts";
import { signedAddonProxyUrl, signedProxyUrl, validAddonStreamUrl } from "../_shared/stream-proxy.ts";

// URL só sai aqui, um item por vez, para quem can_access_material libera:
// admin, canal grátis, permissão individual ou assinatura paga ativa
// com plano compatível (liberação automática após pagamento confirmado).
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

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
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
    console.error("entregar-material getUser falhou", userError?.code, userError?.message);
    return json({ error: "unauthorized" }, 401);
  }
  const body = await req.json().catch(() => ({}));
  const admin = createClient(Deno.env.get("SUPABASE_URL")!, serviceKey(),
    { auth: { persistSession: false, autoRefreshToken: false } });
  // Filme/serie de addon no PC: rota reserva pelo proxy assinado
  // (CORS/hotlink/HTTP barram no navegador, no APK toca direto).
  // So admin/assinante ativo recebe a URL assinada, igual ao play.
  if (body.addon_url) {
    const target = validAddonStreamUrl(String(body.addon_url));
    if (!target) return json({ error: "invalid_stream_url" }, 400);
    const [{ data: active }, { data: profile }] = await Promise.all([
      admin.rpc("has_active_subscription", { p_user: user.id }),
      admin.from("profiles").select("role").eq("id", user.id).maybeSingle(),
    ]);
    if (!active && profile?.role !== "admin")
      return json({ error: "subscription_required" }, 403);
    const referer = String(body.referer ?? "").slice(0, 500);
    const userAgent = String(body.user_agent ?? "").slice(0, 300);
    return json({ proxy_url: await signedAddonProxyUrl(
      target.href, referer, userAgent) });
  }
  const material_id = body.material_id;
  if (!material_id) return json({ error: "invalid_material" }, 400);
  const { data: allowed, error: rpcError } = await admin.rpc("can_access_material",
    { p_material: material_id, p_user: user.id });
  if (rpcError) { // banco ainda sem a migração: regra antiga (assinante ativo/admin)
    const [{ data: active }, { data: profile }] = await Promise.all([
      admin.rpc("has_active_subscription", { p_user: user.id }),
      admin.from("profiles").select("role").eq("id", user.id).single(),
    ]);
    if (!active && profile?.role !== "admin")
      return json({ error: "subscription_required" }, 403);
  } else if (allowed !== true) {
    return json({ error: "subscription_required" }, 403);
  }
  const { data: mat, error: matError } = await admin.from("materials")
    .select("name,url,kind,category,group_name,availability,import_status,rights_verified_at").eq("id", material_id).eq("enabled", true).maybeSingle()
    .then((r) => r.error
      ? admin.from("materials").select("name,url,kind,category,group_name").eq("id", material_id).eq("enabled", true).maybeSingle()
      : r);
  if (matError) { // ex.: 42501 sem GRANT p/ service_role — nunca virar 404 silencioso
    console.error("entregar-material materials falhou", matError.code, matError.message);
    return json({ error: "material_lookup_failed", code: matError.code ?? null }, 500);
  }
  if (!mat) return json({ error: "not_found" }, 404);
  // Pendente de autorização: URL nunca sai, nem p/ admin por esta rota.
  if ((mat as Record<string, unknown>).import_status === "pending_authorization" &&
      !(mat as Record<string, unknown>).rights_verified_at)
    return json({ error: "pending_authorization" }, 403);
  // Canal adulto (Adultos/XXX +18/OnlyFans/Privacy) so sai com a
  // sessao +18 desbloqueada pelo PIN pessoal (area-adulta). Vale para
  // assinante E admin: sem senha, URL nenhuma (423 adult_locked).
  const matRec = mat as Record<string, unknown>;
  const isAdultChannel = matRec.kind === "channel" &&
    /(adultos?|xxx|\+18|onlyfans|privacy)/i.test(
      `${matRec.category ?? ""} ${matRec.group_name ?? ""}`);
  if (isAdultChannel) {
    const token = String(body.adult_session_token ?? "");
    if (!token) return json({ error: "adult_locked" }, 423);
    const digest = await crypto.subtle.digest("SHA-256",
      new TextEncoder().encode(token));
    const tokenHash = [...new Uint8Array(digest)]
      .map((b) => b.toString(16).padStart(2, "0")).join("");
    const { data: session } = await admin.from("adult_sessions")
      .select("id,expires_at").eq("token_hash", tokenHash)
      .eq("user_id", user.id).maybeSingle();
    if (!session || new Date(session.expires_at) <= new Date()) {
      if (session) await admin.from("adult_sessions").delete().eq("id", session.id);
      return json({ error: "adult_locked" }, 423);
    }
    // Uso renova a janela curta de inatividade (5 min), igual area +18.
    await admin.from("adult_sessions").update({
      last_seen_at: new Date().toISOString(),
      expires_at: new Date(Date.now() + 5 * 60000).toISOString(),
    }).eq("id", session.id);
  }
  // HTTP não toca em site HTTPS (mixed content): sai pelo proxy assinado.
  // .ts vira HLS (proxy tenta a variante .m3u8 do fornecedor).
  const viaProxy = /^http:\/\//i.test(mat.url);
  const proxyUrl = await signedProxyUrl(String(material_id));
  const url = viaProxy ? proxyUrl : mat.url;
  // .ts (HTTP ou HTTPS) e canal sem extensao tocam como HLS: o proxy
  // entrega a variante .m3u8 e o player usa Hls.js. Antes, .ts HTTPS
  // ia como "stream" para o player nativo, que nao toca, e a fonte
  // viva era declarada indisponivel.
  const type = /\.ts($|\?)/i.test(mat.url) ||
      ((mat as Record<string, unknown>).kind === "channel" &&
        streamType(mat.url) === "stream")
    ? "hls" : streamType(mat.url);
  // proxy_url vai sempre: HTTPS direto costuma falhar por CORS no
  // navegador; o player tenta direto e cai para o proxy se der erro.
  return json({ name: mat.name, url, proxy_url: proxyUrl, type,
    // Player nativo (APK) toca direto do aparelho, inclusive HTTP:
    // precisa da URL original. Na web ela nao e usada (mixed content).
    original_url: mat.url,
    proxied: viaProxy,
    availability: (mat as Record<string, unknown>).availability ?? "unknown" });
});
