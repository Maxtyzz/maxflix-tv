"use strict";
const cfg = window.MAXFLIX_CONFIG || {};
const supa = window.supabase.createClient(cfg.supabaseUrl, cfg.supabaseAnonKey);
const $ = (s, el = document) => el.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) =>
  ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const money = (c) => (c / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
let user = null, profile = null, subscription = null, catalog = [], hls = null;

function toast(msg) { const t = $("#toast"); t.textContent = msg; t.classList.add("show");
  setTimeout(() => t.classList.remove("show"), 3500); }
async function fn(name, body = {}) {
  const { data, error } = await supa.functions.invoke(name, { body });
  if (error) throw new Error(error.message || name);
  return data;
}
const FALLBACK_PLANS = [
  { id: "mensal", name: "Mensal", price_cents: 999, duration_months: 1 },
  { id: "trimestral", name: "Trimestral", price_cents: 2690, duration_months: 3 },
  { id: "semestral", name: "Semestral", price_cents: 4990, duration_months: 6 },
  { id: "anual", name: "Anual", price_cents: 8990, duration_months: 12 },
];
function renderPlans(plans) {
  const grid = $("#plan-grid"); if (!grid) return;
  grid.innerHTML = plans.map((p) => `
    <article class="plan plan-clickable ${p.duration_months===12?"featured":""}" data-plan-card="${esc(p.id)}" role="button" tabindex="0" aria-label="Assinar plano ${esc(p.name)}">${p.duration_months===12?'<span class="ribbon">★ Melhor economia</span>':p.duration_months>1?'<span class="ribbon soft">Economize</span>':""}<h3>${esc(p.name)}</h3>
    <div class="price">${money(p.price_cents)}</div>
    <p>${p.duration_months} ${p.duration_months > 1 ? "meses" : "mês"} de acesso</p>
    <button class="btn" data-plan="${esc(p.id)}">QUERO ASSINAR</button></article>`).join("");
  grid.querySelectorAll("[data-plan]").forEach((b) =>
    b.onclick = (e) => { e.stopPropagation(); checkout(b.dataset.plan); });
  grid.querySelectorAll("[data-plan-card]").forEach((card) => {
    card.onclick = () => checkout(card.dataset.planCard);
    card.onkeydown = (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); checkout(card.dataset.planCard); } };
  });
  const loading = $("#plans-loading"); if (loading) loading.remove();
}
async function loadPlans() {
  renderPlans(FALLBACK_PLANS); // aparece sempre, mesmo sem Supabase
  try {
    const query = supa.from("plans").select("*").eq("enabled", true).order("duration_months");
    const { data, error } = await Promise.race([query,
      new Promise((_, reject) => setTimeout(() => reject(new Error("timeout")), 4000))]);
    if (!error && Array.isArray(data) && data.length) renderPlans(data);
  } catch { /* mantém fallback local; checkout continua com ids travados */ }
}
async function checkout(planId) {
  if (!user) { openAccount("signup"); toast("Crie sua conta para assinar este plano."); return; }
  try { const { checkout_url } = await fn("criar-checkout", { plan_id: planId, ref_code: localStorage.getItem("maxflix_ref") || "" });
    location.href = checkout_url; }
  catch { toast("Não foi possível abrir o pagamento agora."); }
}
async function loadMe() {
  const { data: { user: u } } = await supa.auth.getUser(); user = u;
  profile = subscription = null;
  if (user) {
    profile = (await supa.from("profiles").select("*").eq("id", user.id).single()).data;
    subscription = (await supa.from("subscriptions").select("*").eq("user_id", user.id).single()).data;
  }
}
const activeSub = () => subscription?.status === "active"
  && new Date(subscription.expires_at) > new Date();
function openModal(html) { $("#modal-body").innerHTML = html; $("#modal").showModal(); }
function openAccount(mode = "login") {
  if (user) return openArea();
  openModal(`<h2>${mode === "login" ? "Entrar" : "Criar conta"}</h2>
    <form id="auth-form">
    ${mode === "signup" ? '<label class="formfield">Nome<input placeholder="Seu nome" name="name" required maxlength="80"></label>' : ""}
    <label class="formfield">E-mail<input placeholder="voce@email.com" name="email" type="email" required></label>
    <label class="formfield">Senha<input placeholder="Mínimo 10 caracteres" name="password" type="password" required minlength="10"></label>
    ${mode === "signup" ? '<label class="check"><input type="checkbox" required> Aceito a política de privacidade</label>' : ""}
    <button class="btn auth-submit">${mode === "login" ? "Entrar" : "Cadastrar"}</button></form>
    <button class="text-btn" id="auth-toggle">${mode === "login" ? "Criar conta" : "Já tenho conta"}</button>
    ${mode === "login" ? '<button class="text-btn" id="auth-reset">Esqueci a senha</button>' : ""}`);
  $("#auth-toggle").onclick = () => openAccount(mode === "login" ? "signup" : "login");
  const reset = $("#auth-reset");
  if (reset) reset.onclick = async () => {
    const email = prompt("Seu e-mail:"); if (!email) return;
    await supa.auth.resetPasswordForEmail(email, { redirectTo: location.href });
    toast("Se o e-mail existir, enviamos o link de recuperação."); };
  $("#auth-form").onsubmit = async (e) => {
    e.preventDefault(); const f = new FormData(e.target);
    const email = f.get("email"), password = f.get("password");
    const res = mode === "login"
      ? await supa.auth.signInWithPassword({ email, password })
      : await supa.auth.signUp({ email, password,
          options: { data: { name: f.get("name") } } });
    if (res.error) return toast(res.error.message);
    await loadMe(); toast(mode === "login" ? "Bem-vindo!" : "Conta criada. Confirme o e-mail se pedido.");
    openArea();
  };
}
async function openArea() {
  await loadMe();
  const exp = subscription?.expires_at
    ? new Date(subscription.expires_at).toLocaleDateString("pt-BR") : "—";
  openModal(`<h2>Minha conta</h2>
    <p>${esc(profile?.name || user.email)}</p>
    <p>Assinatura: <b>${activeSub() ? "ativa até " + exp : "inativa/vencida"}</b></p>
    ${activeSub() || profile?.role === "admin" ? `
      <div class="player-box"><video id="player" controls playsinline></video></div>
      <label>Buscar<input id="catalog-search" placeholder="Filme, canal, grupo..."></label>
      <div id="catalog-grid" class="catalog-grid">Carregando lista...</div>`
    : '<p>Assine um plano para liberar a lista.</p><a class="btn" href="#planos" onclick="document.querySelector(\'#modal\').close()">Ver planos</a>'}
    ${profile?.role === "admin" ? `
      <h3>Admin — subir lista autorizada</h3>
      <form id="upload-form">
      <label>Arquivo .m3u ou .json<input type="file" name="file" accept=".m3u,.json" required></label>
      <label>Nota de licença<input name="license_note" required maxlength="500"
        placeholder="Ex.: conteúdo próprio / licença nº ..."></label>
      <label class="check"><input type="checkbox" name="rights" required>
        Confirmo que tenho autorização comercial para distribuir esta lista</label>
      <label class="check"><input type="checkbox" name="replace"> Substituir lista atual</label>
      <button class="btn">Enviar lista</button></form>` : ""}
    <button class="outline" id="logout">Sair</button>`);
  $("#logout").onclick = async () => { await supa.auth.signOut(); user = null; $("#modal").close(); };
  if (activeSub() || profile?.role === "admin") loadCatalog();
  const up = $("#upload-form");
  if (up) up.onsubmit = async (e) => {
    e.preventDefault(); const f = new FormData(up); const file = f.get("file");
    try { const r = await fn("subir-lista", { filename: file.name,
        content: await file.text(), rights_confirmed: true,
        license_note: f.get("license_note"), replace: f.get("replace") === "on" });
      toast(`Lista enviada: ${r.inserted} itens.`); loadCatalog(); }
    catch (err) { toast("Falha no envio: " + err.message); } };
}
async function loadCatalog() {
  try { catalog = (await fn("catalogo")).items || []; }
  catch { $("#catalog-grid").textContent = "Lista indisponível para sua assinatura."; return; }
  renderCatalog("");
  $("#catalog-search").oninput = (e) => renderCatalog(e.target.value.toLowerCase());
}
function renderCatalog(q) {
  const items = catalog.filter((i) =>
    (i.name + " " + i.group_name).toLowerCase().includes(q)).slice(0, 300);
  $("#catalog-grid").innerHTML = items.map((i) => `
    <button class="catalog-item" data-id="${esc(i.id)}">
    ${i.logo_url ? `<img src="${esc(i.logo_url)}" alt="" loading="lazy">` : ""}
    <span>${esc(i.name)}</span><small>${esc(i.group_name)}</small></button>`).join("")
    || "<p>Nada encontrado.</p>";
  $("#catalog-grid").querySelectorAll("[data-id]").forEach((b) =>
    b.onclick = () => play(b.dataset.id));
}
async function play(id) {
  try {
    const { url, type } = await fn("entregar-material", { material_id: id });
    const video = $("#player");
    if (hls) { hls.destroy(); hls = null; }
    if (type === "hls" && window.Hls?.isSupported()) {
      hls = new window.Hls(); hls.loadSource(url); hls.attachMedia(video);
    } else video.src = url; // HLS nativo (Safari/iOS) ou MP4/WebM
    video.play().catch(() => {});
  } catch { toast("Não foi possível liberar este item."); }
}
document.querySelectorAll("[data-open]").forEach((b) =>
  b.onclick = () => openAccount("login"));
$(".close").onclick = () => $("#modal").close();
$("#year").textContent = new Date().getFullYear();
loadPlans(); loadMe().catch(()=>{});

// ---- ref de revendedor, PWA, clientes e revendedores ----
const refParam = new URLSearchParams(location.search).get("ref");
if (refParam && /^[a-z0-9-]{3,30}$/i.test(refParam))
  localStorage.setItem("maxflix_ref", refParam.toLowerCase());
if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(() => {});
const dateBR = (d) => d ? new Date(d).toLocaleDateString("pt-BR") : "—";
function csvDownload(rows, name) {
  const csv = rows.map(r => r.map(v => '"' + String(v ?? "").replaceAll('"','""') + '"').join(";")).join("\n");
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob(["\ufeff" + csv], { type: "text/csv" }));
  a.download = name; a.click(); URL.revokeObjectURL(a.href);
}
async function openReseller() {
  if (!user) { openAccount("signup"); toast("Crie sua conta e depois cadastre-se como revendedor."); return; }
  const { data: r } = await supa.from("resellers").select("*").eq("user_id", user.id).single();
  if (!r) {
    openModal(`<h2>Ser revendedor</h2><p>Escolha seu código. Seu link fica assim: <b>site/?ref=seucodigo</b>. A comissão padrão é definida pelo admin; o restante fica com a MaxFlix.</p>
    <form id="reseller-form"><label>Seu código<input name="code" required pattern="[a-z0-9-]{3,30}" placeholder="ex.: joao-vendas"></label>
    <label>Chave Pix para repasse<input name="pix_key" required maxlength="120"></label>
    <button class="btn">Pedir cadastro</button></form>`);
    $("#reseller-form").onsubmit = async (e) => { e.preventDefault(); const f = new FormData(e.target);
      const { error } = await supa.from("resellers").insert({ user_id: user.id,
        code: String(f.get("code")).toLowerCase(), pix_key: f.get("pix_key") });
      toast(error ? "Código já usado ou inválido." : "Pedido enviado. Aguarde aprovação do admin.");
      if (!error) openReseller(); };
    return;
  }
  const { data: sales } = await supa.from("purchases").select("*").eq("reseller_id", r.id)
    .order("paid_at", { ascending: false });
  const pending = (sales || []).filter(x => x.commission_status === "pending")
    .reduce((a, x) => a + x.commission_cents, 0);
  const link = location.origin + location.pathname + "?ref=" + r.code;
  openModal(`<h2>Painel do revendedor</h2><p>Status: <b>${esc(r.status)}</b></p>
    <p>Seu link:<br><b>${esc(link)}</b></p>
    <button class="outline" id="copy-link">Copiar link</button>
    <p>Saldo a receber: <b>${money(pending)}</b> · Vendas: ${(sales || []).length}</p>
    ${(sales || []).map(x => `<p>${dateBR(x.paid_at)} · ${esc(x.plan_id)} · venda ${money(x.amount_cents)} · sua comissão ${money(x.commission_cents)} (${x.reseller_percent}%) · ${esc(x.commission_status)}</p>`).join("") || "<p>Nenhuma venda ainda.</p>"}`);
  $("#copy-link").onclick = () => { navigator.clipboard.writeText(link); toast("Link copiado."); };
}
async function openAdminClients() {
  const [{ data: purchases }, { data: subs }, { data: resellers }, { data: cfg }] = await Promise.all([
    supa.from("purchases").select("*").order("paid_at", { ascending: false }),
    supa.from("subscriptions").select("*"),
    supa.from("resellers").select("*").order("created_at", { ascending: false }),
    supa.from("settings").select("*").eq("key", "reseller_percent").single()]);
  const subBy = Object.fromEntries((subs || []).map(x => [x.user_id, x]));
  openModal(`<h2>Admin — clientes que compraram</h2>
    <button class="btn" id="export-csv">Exportar CSV</button>
    ${(purchases || []).map(x => `<p><b>${esc(x.customer_name || "—")}</b> ${esc(x.customer_email)} · ${esc(x.plan_id)} · ${money(x.amount_cents)} · ${esc(x.status)} · vence ${dateBR(subBy[x.user_id]?.expires_at)}${x.ref_code ? " · revendedor " + esc(x.ref_code) + " comissão " + money(x.commission_cents) + " (" + esc(x.commission_status) + ")" : ""}
    ${x.commission_status === "pending" ? `<button class="outline small" data-pay="${x.id}">Marcar repasse pago</button>` : ""}</p>`).join("") || "<p>Nenhuma compra ainda.</p>"}
    <h3>Revendedores</h3>
    <form id="percent-form"><label>Comissão padrão do revendedor (%)<input name="percent" type="number" min="0" max="90" value="${esc(cfg?.value ?? 30)}"></label><button class="outline">Salvar %</button></form>
    ${(resellers || []).map(r => `<p><b>${esc(r.code)}</b> · ${esc(r.status)} · Pix ${esc(r.pix_key)}
      ${r.status !== "approved" ? `<button class="outline small" data-approve="${r.id}">Aprovar</button>` : ""}
      ${r.status === "approved" ? `<button class="outline small" data-suspend="${r.id}">Suspender</button>` : ""}</p>`).join("") || "<p>Nenhum revendedor.</p>"}`);
  $("#export-csv").onclick = () => csvDownload(
    [["nome","email","plano","valor","status","vencimento","revendedor","comissao","repasse","data"],
     ...(purchases || []).map(x => [x.customer_name, x.customer_email, x.plan_id,
       (x.amount_cents/100).toFixed(2), x.status, subBy[x.user_id]?.expires_at || "",
       x.ref_code || "", (x.commission_cents/100).toFixed(2), x.commission_status, x.paid_at])],
    "maxflix-clientes.csv");
  document.querySelectorAll("[data-pay]").forEach(b => b.onclick = async () => {
    await supa.from("purchases").update({ commission_status: "paid",
      commission_paid_at: new Date().toISOString() }).eq("id", b.dataset.pay); openAdminClients(); });
  document.querySelectorAll("[data-approve]").forEach(b => b.onclick = async () => {
    await supa.from("resellers").update({ status: "approved" }).eq("id", b.dataset.approve); openAdminClients(); });
  document.querySelectorAll("[data-suspend]").forEach(b => b.onclick = async () => {
    await supa.from("resellers").update({ status: "suspended" }).eq("id", b.dataset.suspend); openAdminClients(); });
  $("#percent-form").onsubmit = async (e) => { e.preventDefault();
    const v = Math.min(90, Math.max(0, Number(new FormData(e.target).get("percent"))));
    await supa.from("settings").update({ value: String(v) }).eq("key", "reseller_percent");
    await supa.from("settings").update({ value: String(100 - v) }).eq("key", "owner_percent");
    toast("Comissão salva: revendedor " + v + "%, MaxFlix " + (100 - v) + "%."); };
}
document.querySelectorAll("[data-open-reseller]").forEach(b => b.onclick = openReseller);
// botões extras na área do cliente/admin
const _openArea = openArea;
openArea = async function() { await _openArea();
  const body = $("#modal-body");
  const extra = document.createElement("div");
  extra.innerHTML = `<button class="outline" id="btn-reseller">Revendedor</button>
    ${profile?.role === "admin" ? '<button class="outline" id="btn-clients">Clientes e revendedores</button>' : ""}`;
  body.appendChild(extra);
  $("#btn-reseller").onclick = openReseller;
  const bc = $("#btn-clients"); if (bc) bc.onclick = openAdminClients;
};
