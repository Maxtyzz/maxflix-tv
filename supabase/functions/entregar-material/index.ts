import { createClient } from "jsr:@supabase/supabase-js@2";
import { cors, json } from "../_shared/plans.ts";
import { streamType } from "../_shared/catalog.ts";
import { signedProxyUrl } from "../_shared/stream-proxy.ts";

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
  const { material_id } = await req.json().catch(() => ({}));
  if (!material_id) return json({ error: "invalid_material" }, 400);
  const admin = createClient(Deno.env.get("SUPABASE_URL")!, serviceKey(),
    { auth: { persistSession: false, autoRefreshToken: false } });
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
    .select("name,url,kind,availability,import_status,rights_verified_at").eq("id", material_id).eq("enabled", true).maybeSingle()
    .then((r) => r.error
      ? admin.from("materials").select("name,url,kind").eq("id", material_id).eq("enabled", true).maybeSingle()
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
