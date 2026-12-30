import { createClient } from "jsr:@supabase/supabase-js@2";
import { cors, json } from "../_shared/plans.ts";
import { normalizeTrialConfig, trialState, TRIAL_MINUTES_OPTIONS } from "../_shared/trial.ts";

// Teste grátis 1h (configurável): sessão no servidor, 1 por conta/e-mail,
// contador a partir da primeira reprodução. Separado da demo de 60s.
// Só canais demonstrativos autorizados são exibidos no cliente do teste.
Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "method" }, 405);
  const auth = req.headers.get("Authorization") ?? "";
  const supa = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!,
    { global: { headers: { Authorization: auth } } });
  const { data: { user } } = await supa.auth.getUser();
  if (!user) return json({ error: "unauthorized" }, 401);
  const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
  const body = await req.json().catch(() => ({}));
  const action = String(body.action ?? "status");
  const { data: prof } = await admin.from("profiles").select("name,role")
    .eq("id", user.id).maybeSingle();
  const isAdmin = prof?.role === "admin";
  const { data: cfgRow } = await admin.from("settings").select("value")
    .eq("key", "trial_config").maybeSingle();
  const config = normalizeTrialConfig(cfgRow?.value);

  if (action === "config" || action === "metrics") {
    if (!isAdmin) return json({ error: "forbidden" }, 403);
    if (action === "config") {
      const minutes = Number(body.minutes);
      if (!TRIAL_MINUTES_OPTIONS.includes(minutes))
        return json({ error: "invalid_minutes" }, 400);
      const next = { minutes, enabled: body.enabled !== false };
      await admin.from("settings").upsert(
        { key: "trial_config", value: JSON.stringify(next) }, { onConflict: "key" });
      return json({ ok: true, config: next });
    }
    const { data: trials } = await admin.from("free_trials").select("*")
      .order("created_at", { ascending: false }).limit(500);
    const list = trials ?? [];
    const now = new Date();
    const stateOf = (t: never) => trialState(t, now).status;
    const converted = list.filter((t) => t.status === "converted").length;
    return json({ config, metrics: {
      total: list.length,
      pending: list.filter((t) => stateOf(t as never) === "pending").length,
      active: list.filter((t) => stateOf(t as never) === "active").length,
      expired: list.filter((t) => stateOf(t as never) === "expired").length,
      converted,
      conversion_percent: list.length ? Math.round(converted / list.length * 100) : 0,
      by_reseller: list.filter((t) => t.ref_code).length,
    }, trials: list.slice(0, 100) });
  }

  const email = String(user.email ?? "").toLowerCase();
  let { data: trial } = await admin.from("free_trials").select("*")
    .eq("user_id", user.id).maybeSingle();

  if (action === "start") {
    if (isAdmin) return json({ error: "admin_unlimited" }, 400);
    const { data: sub } = await admin.from("subscriptions").select("status,expires_at")
      .eq("user_id", user.id).maybeSingle();
    if (sub?.status === "active" && sub.expires_at && new Date(sub.expires_at) > new Date())
      return json({ error: "already_subscriber" }, 400);
    if (!config.enabled && !trial) return json({ error: "trial_disabled" }, 403);
    if (!trial) {
      const code = String(body.ref_code ?? "").toLowerCase().trim();
      let resellerId = null, ref = null;
      if (/^[a-z0-9-]{3,30}$/.test(code)) {
        const { data: r } = await admin.from("resellers").select("id,user_id")
          .eq("code", code).eq("status", "approved").maybeSingle();
        if (r && r.user_id !== user.id) { resellerId = r.id; ref = code; }
      }
      const { data, error } = await admin.from("free_trials").insert({
        user_id: user.id, email, name: String(body.name ?? prof?.name ?? "").slice(0, 80),
        ref_code: ref, reseller_id: resellerId,
        duration_minutes: config.minutes,
        fingerprint_hash: String(body.fingerprint ?? "").slice(0, 128) || null,
      }).select().single();
      if (error) return json({ error: "trial_already_used" }, 409); // 1/conta e 1/e-mail
      trial = data;
    }
  }
  if (!trial) return json({ status: "none", config, eligible: config.enabled && !isAdmin });

  if (action === "begin") {
    // Primeira reprodução: grava início/fim no servidor uma única vez.
    if (!trial.first_play_at) {
      const now = new Date();
      const expires = new Date(now.getTime() + trial.duration_minutes * 60 * 1000);
      const { data } = await admin.from("free_trials").update({
        status: "active", first_play_at: now.toISOString(),
        expires_at: expires.toISOString(),
      }).eq("id", trial.id).is("first_play_at", null).select().maybeSingle();
      if (data) trial = data;
      else ({ data: trial } = await admin.from("free_trials").select("*")
        .eq("id", trial.id).single());
    }
  }
  const state = trialState(trial);
  if (state.status === "expired" && trial.status === "active")
    await admin.from("free_trials").update({ status: "expired" }).eq("id", trial.id);
  return json({ status: state.status, remaining_seconds: state.remaining_seconds,
    duration_minutes: trial.duration_minutes, expires_at: trial.expires_at,
    first_play_at: trial.first_play_at, ref_code: trial.ref_code, config });
});
