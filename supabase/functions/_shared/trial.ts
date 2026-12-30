// Lógica pura do teste grátis (separado da demonstração de 60s).
export const TRIAL_MINUTES_OPTIONS = [30, 60, 120, 360];
export const TRIAL_DEFAULT_MINUTES = 60;

export function normalizeTrialConfig(raw: unknown): { minutes: number; enabled: boolean } {
  let cfg: Record<string, unknown> = {};
  try { cfg = typeof raw === "string" ? JSON.parse(raw) : (raw as Record<string, unknown>) ?? {}; }
  catch { cfg = {}; }
  const minutes = TRIAL_MINUTES_OPTIONS.includes(Number(cfg.minutes))
    ? Number(cfg.minutes) : TRIAL_DEFAULT_MINUTES;
  return { minutes, enabled: cfg.enabled !== false };
}

export type TrialStatus = "pending" | "active" | "expired" | "converted";
export interface TrialLike {
  status: string; first_play_at?: string | null; expires_at?: string | null;
  duration_minutes: number;
}
// Contador só começa na primeira reprodução: pending sem expires_at.
export function trialState(trial: TrialLike | null, now = new Date()) {
  if (!trial) return { status: "none" as const, remaining_seconds: 0 };
  if (trial.status === "converted")
    return { status: "converted" as const, remaining_seconds: 0 };
  if (!trial.first_play_at || !trial.expires_at)
    return { status: "pending" as const,
      remaining_seconds: trial.duration_minutes * 60 };
  const remaining = Math.max(0,
    Math.floor((new Date(trial.expires_at).getTime() - now.getTime()) / 1000));
  return { status: remaining > 0 ? "active" as const : "expired" as const,
    remaining_seconds: remaining };
}
export function formatCountdown(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
  const mm = String(m).padStart(2, "0"), ss = String(sec).padStart(2, "0");
  return h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}
// Avisos em 10min e 2min (uma vez cada, controle no cliente).
export function trialWarning(remainingSeconds: number): "10min" | "2min" | null {
  if (remainingSeconds <= 120 && remainingSeconds > 0) return "2min";
  if (remainingSeconds <= 600 && remainingSeconds > 120) return "10min";
  return null;
}
