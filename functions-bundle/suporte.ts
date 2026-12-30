// MAXFLIX TV — suporte: Muse (atendente virtual) responde na hora;
// o que ele não resolve fica salvo em support_tickets p/ o admin.
// Arquivo único de propósito (deploy pelo painel sem import remoto/local).
import { createClient } from "jsr:@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": ((Deno.env.get("PUBLIC_URL") ?? "*").replace(/\/$/, "").replace(/(https?:\/\/[^/]+).*/, "$1")),
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

const norm = (s: string) => s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
type Rule = { topic: string; keys: string[]; answer: string };
export const SUPPORT_RULES: Rule[] = [
  { topic: "planos", keys: ["preco", "valor", "plano", "quanto custa", "mensalidade", "assinatura custa"],
    answer: "Os planos são: Mensal R$ 9,99 · Trimestral R$ 26,90 · Semestral R$ 49,90 · Anual R$ 89,90. Sem cobrança automática escondida: a renovação é manual, você confirma. Quer assinar? Toque em Planos aqui no site e escolha o seu." },
  { topic: "pix", keys: ["pix", "qr code", "copia e cola"],
    answer: "No Pix é assim: escolha o plano, crie sua conta e toque em pagar com Pix. Aparece o QR Code e o código copia-e-cola, válidos por 30 minutos. Pagou, o acesso libera sozinho na tela, sem mandar comprovante. Se o QR vencer, gere outro no mesmo plano." },
  { topic: "cartao", keys: ["cartao", "credito", "debito", "parcel"],
    answer: "Aceitamos cartão pelo Mercado Pago, direto na tela de pagamento do site (seus dados do cartão não ficam com a gente). Escolha o plano, selecione cartão e preencha. Aprovou, o acesso libera na hora." },
  { topic: "pagou_nao_liberou", keys: ["paguei", "pagamento aprovado", "nao liberou", "nao ativou", "ja paguei", "comprovante"],
    answer: "Se você já pagou, a liberação é automática assim que o Mercado Pago confirma — normalmente em segundos no Pix. Feche e abra a Área do cliente para atualizar. Se passou de 10 minutos e não liberou, me diga o e-mail da conta e o horário do pagamento que eu deixo registrado para conferência manual. Não pague de novo antes disso." },
  { topic: "teste", keys: ["teste gratis", "gratis", "demonstracao", "demo", "experimentar"],
    answer: "Tem demonstração grátis nos canais demonstrativos, sem cadastro, e teste grátis de 1 hora com cadastro (1 por conta). Toque em Canais para a demonstração ou crie a conta para o teste completo." },
  { topic: "login", keys: ["senha", "login", "entrar", "esqueci", "nao consigo acessar", "cadastro", "criar conta"],
    answer: "Para entrar: Área do cliente, com o e-mail e a senha do cadastro. Esqueceu a senha? Na tela de entrar tem a opção de recuperar pelo e-mail. Confira se está usando o mesmo e-mail da assinatura — conta com outro e-mail não mostra o plano." },
  { topic: "canal_nao_toca", keys: ["nao toca", "travando", "travou", "canal nao abre", "tela preta", "sem som", "nao carrega", "buffer"],
    answer: "Vamos por partes: 1) teste outro canal — se só um falha, ele pode estar fora do ar e a gente substitui pelo que funciona; 2) feche e abra o app/site; 3) troque de rede (Wi-Fi/dados) para descartar a internet; 4) se travar em todos, me diga o nome do canal e o aparelho que eu registro para verificação." },
  { topic: "instalar", keys: ["instalar", "aplicativo", "app", "android", "iphone", "smart tv", "tv box", "computador"],
    answer: "O app é o próprio site instalado: no Android (Chrome), menu ⋮ → Instalar aplicativo. No iPhone (Safari), Compartilhar → Adicionar à Tela de Início. No computador e em TV com navegador, é só entrar no site com sua conta. Mesma assinatura em tudo." },
  { topic: "renovacao", keys: ["renovar", "venceu", "vencimento", "cancelar", "cobranca automatica"],
    answer: "Não há cobrança automática: quando vence, o acesso pausa e você renova quando quiser em Planos, pagando de novo pelo Pix ou cartão. O tempo novo soma a partir da confirmação. Nada é cobrado sem você confirmar." },
  { topic: "revendedor", keys: ["revender", "revendedor", "comissao", "vender"],
    answer: "Dá para revender: guia do vendedor na aba Revendedores — você define seu preço de venda acima da base (mensal a partir de R$ 9,99) no seu painel e fica com 40% de cada venda pelo seu link (60% é da MaxFlix), repassado no Pix cadastrado todo último dia do mês. Quem compra vira cliente MaxFlix. Cadastro com aprovação do admin e painel separado em #/revendedor." },
  { topic: "adulto", keys: ["adulto", "+18", "18", "pin"],
    answer: "A área +18 é separada e pede PIN, para não misturar com o restante do catálogo. Se você é assinante e não tem o PIN, me diga o e-mail da conta que eu registro o pedido." },
  { topic: "reembolso", keys: ["reembolso", "estorno", "devolver", "dinheiro de volta"],
    answer: "Pedido de reembolso eu não resolvo sozinho: me diga o e-mail da conta, o plano e o motivo, que eu deixo registrado para o responsável avaliar e responder. Não prometa prazo por mim — quem decide é ele." },
  { topic: "humano", keys: ["humano", "atendente", "pessoa", "whatsapp", "telefone", "falar com alguem"],
    answer: "Eu sou o Muse, atendente virtual da MAXFLIX TV, e resolvo a maioria das dúvidas aqui mesmo. Se precisar de uma pessoa, descreva o problema e deixe seu e-mail que eu registro para o responsável responder." },
  { topic: "saudacao", keys: ["ola", "oi", "bom dia", "boa tarde", "boa noite"],
    answer: "Olá! Sou o Muse, do suporte da MAXFLIX TV. Posso ajudar com planos, Pix, cartão, teste grátis, login e canal que não toca. Qual é a sua dúvida?" },
  { topic: "agradecimento", keys: ["obrigado", "obrigada", "valeu", "resolveu"],
    answer: "Por nada! Se travar em qualquer coisa, volta aqui que eu respondo. Bom filme!" },
];
export function answerSupport(raw: string): { topic: string; answer: string; resolved: boolean } {
  const q = " " + norm(raw).replace(/[^a-z0-9+ ]/g, " ") + " ";
  let best: Rule | null = null, bestScore = 0;
  for (const r of SUPPORT_RULES) {
    let score = 0;
    for (const k of r.keys) if (q.includes(k)) score += k.length;
    if (score > bestScore) { bestScore = score; best = r; }
  }
  if (best && bestScore >= 2) return { topic: best.topic, answer: best.answer, resolved: true };
  return { topic: "outro", resolved: false,
    answer: "Essa eu não consegui resolver sozinho, mas já deixei sua dúvida registrada para o responsável responder. Se puder, complemente com o e-mail da sua conta e mais detalhes do problema." };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "method" }, 405);
  const body = await req.json().catch(() => ({}));
  const action = String(body.action ?? "ask");
  const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
  const auth = req.headers.get("Authorization") ?? "";
  const anon = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!,
    { global: { headers: { Authorization: auth } } });
  const { data: { user } } = await anon.auth.getUser().catch(() => ({ data: { user: null } }));

  if (action.startsWith("admin_")) {
    if (!user) return json({ error: "unauthorized" }, 401);
    const { data: prof } = await admin.from("profiles").select("role").eq("id", user.id).maybeSingle();
    if (prof?.role !== "admin") return json({ error: "forbidden" }, 403);
    if (action === "admin_list") {
      const { data, error } = await admin.from("support_tickets").select("*")
        .order("created_at", { ascending: false }).limit(100);
      if (error) return json({ error: "list_failed" }, 500);
      return json({ tickets: data ?? [] });
    }
    if (action === "admin_reply") {
      const id = String(body.id ?? ""), reply = String(body.reply ?? "").slice(0, 2000).trim();
      if (!id || !reply) return json({ error: "invalid" }, 400);
      const { error } = await admin.from("support_tickets")
        .update({ admin_reply: reply, status: "answered", answered_at: new Date().toISOString() }).eq("id", id);
      if (error) return json({ error: "save_failed" }, 500);
      return json({ ok: true });
    }
    if (action === "admin_close") {
      const { error } = await admin.from("support_tickets")
        .update({ status: "closed" }).eq("id", String(body.id ?? ""));
      if (error) return json({ error: "save_failed" }, 500);
      return json({ ok: true });
    }
    return json({ error: "unknown_action" }, 400);
  }

  // ask: visitante ou logado. Honeypot + limites simples anti-spam.
  if (String(body.website ?? "")) return json({ error: "spam" }, 400);
  const question = String(body.question ?? "").slice(0, 1000).trim();
  if (question.length < 2) return json({ error: "empty_question" }, 400);
  const email = String(body.email ?? user?.email ?? "").slice(0, 160).trim().toLowerCase();
  const r = answerSupport(question);
  // Registra tudo: resolvido vira histórico; não resolvido vira chamado aberto.
  const { data: ticket, error } = await admin.from("support_tickets").insert({
    user_id: user?.id ?? null, email: email || null,
    name: String(body.name ?? "").slice(0, 80),
    question, auto_answer: r.answer, topic: r.topic,
    status: r.resolved ? "auto_answered" : "open",
  }).select("id").single();
  if (error) return json({ ...r, saved: false }); // responde mesmo sem salvar
  return json({ ...r, saved: true, ticket_id: ticket.id });
});
