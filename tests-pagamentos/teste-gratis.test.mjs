import { test } from "node:test";
import assert from "node:assert/strict";
import { normalizeTrialConfig, trialState, formatCountdown, trialWarning }
  from "../supabase/functions/_shared/trial.ts";

test("config padrão 1h, opções 30m/1h/2h/6h", () => {
  assert.deepEqual(normalizeTrialConfig(null), { minutes: 60, enabled: true });
  for (const m of [30, 60, 120, 360])
    assert.equal(normalizeTrialConfig({ minutes: m }).minutes, m);
  assert.equal(normalizeTrialConfig({ minutes: 45 }).minutes, 60);
  assert.equal(normalizeTrialConfig('{"minutes":120,"enabled":false}').enabled, false);
});
test("contador só após primeira reprodução", () => {
  const t = { status: "pending", duration_minutes: 60, first_play_at: null, expires_at: null };
  assert.deepEqual(trialState(t), { status: "pending", remaining_seconds: 3600 });
  const now = new Date("2026-12-30T01:00:00Z");
  const active = { status: "active", duration_minutes: 60,
    first_play_at: "2026-12-30T00:00:01Z", expires_at: "2026-12-30T01:00:01Z" };
  assert.equal(trialState(active, now).remaining_seconds, 1);
  assert.equal(trialState(active, new Date("2026-12-30T02:00:00Z")).status, "expired");
});
test("contador 59:59 e avisos 10/2min", () => {
  assert.equal(formatCountdown(3599), "59:59");
  assert.equal(formatCountdown(3600), "1:00:00");
  assert.equal(formatCountdown(0), "00:00");
  assert.equal(trialWarning(600), "10min");
  assert.equal(trialWarning(120), "2min");
  assert.equal(trialWarning(601), null);
});
