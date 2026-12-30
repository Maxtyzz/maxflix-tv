// Planos travados no servidor. Nunca confiar em preço vindo do navegador.
// price_cents = preço base (dono, venda direta). reseller_price_cents =
// preço de venda pelo link do revendedor aprovado; a diferença é o lucro
// do revendedor, registrado como comissão pendente e repassado pelo dono
// no Pix cadastrado (admin marca "repasse pago" após pagar).
export const PLANS: Record<string, { name: string; price_cents: number;
  reseller_price_cents: number; duration_months: number }> = {
  mensal: { name: "Mensal", price_cents: 999, reseller_price_cents: 1899, duration_months: 1 },
  trimestral: { name: "Trimestral", price_cents: 2690, reseller_price_cents: 4999, duration_months: 3 },
  semestral: { name: "Semestral", price_cents: 4990, reseller_price_cents: 8999, duration_months: 6 },
  anual: { name: "Anual", price_cents: 8990, reseller_price_cents: 15999, duration_months: 12 },
};
// Valor cobrado: direto = base do dono; via revendedor = preço de revenda.
export function chargeCents(plan: { price_cents: number; reseller_price_cents: number },
  viaReseller: boolean): number {
  return viaReseller ? plan.reseller_price_cents : plan.price_cents;
}
// Lucro do revendedor por venda (repasse): revenda - base.
export function resellerProfitCents(plan: { price_cents: number;
  reseller_price_cents: number }): number {
  return plan.reseller_price_cents - plan.price_cents;
}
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
