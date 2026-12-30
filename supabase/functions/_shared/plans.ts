// Planos travados no servidor. Nunca confiar em preço vindo do navegador.
export const PLANS: Record<string, { name: string; price_cents: number; duration_months: number }> = {
  mensal: { name: "Mensal", price_cents: 999, duration_months: 1 },
  trimestral: { name: "Trimestral", price_cents: 2690, duration_months: 3 },
  semestral: { name: "Semestral", price_cents: 4990, duration_months: 6 },
  anual: { name: "Anual", price_cents: 8990, duration_months: 12 },
};
export const cors = {
  "Access-Control-Allow-Origin": (((globalThis as any).Deno?.env.get("PUBLIC_URL") ?? "*").replace(/\/$/,"").replace(/(https?:\/\/[^/]+).*/,"$1")),
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
export const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });
export function addMonths(date: Date, months: number): Date {
  const d = new Date(date); const day = d.getUTCDate();
  d.setUTCDate(1); d.setUTCMonth(d.getUTCMonth() + months);
  const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(day, last)); return d;
}
