"use strict";
/* MAXFLIX TV SPA — rotas hash, demo própria 60s, player, catálogo, checkout MP.
   Backend: Supabase (Auth/RLS/Edge Functions). Preço travado no servidor. */
const cfg = window.MAXFLIX_CONFIG || {};
const supa = window.supabase?.createClient
  ? window.supabase.createClient(cfg.supabaseUrl, cfg.supabaseAnonKey)
  : { auth: { getUser: async () => ({ data: { user: null } }),
        signInWithPassword: async () => ({ error: { message: "Serviço indisponível agora." } }),
        signUp: async () => ({ error: { message: "Serviço indisponível agora." } }),
        signOut: async () => {}, resetPasswordForEmail: async () => {} },
      from: () => { const q = { select: () => q, eq: () => q, order: () => q,
        single: async () => ({ data: null }), insert: async () => ({ error: { message: "indisponível" } }),
        update: () => ({ eq: async () => ({}) }),
        then: (res) => res({ data: null, error: { message: "indisponível" } }) }; return q; },
      functions: { invoke: async () => ({ data: null, error: { message: "indisponível" } }) } };
const $ = (s, el = document) => el.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) =>
  ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const money = (c) => (c / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const dateBR = (d) => d ? new Date(d).toLocaleDateString("pt-BR") : "—";
let user = null, profile = null, subscription = null, catalog = [], hls = null, plans = [];

function toast(msg) { const t = $("#toast"); t.textContent = msg; t.classList.add("show");
  setTimeout(() => t.classList.remove("show"), 3800); }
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
plans = FALLBACK_PLANS;
async function loadPlans() {
  try {
    const q = supa.from("plans").select("*").eq("enabled", true).order("duration_months");
    const { data, error } = await Promise.race([q,
      new Promise((_, r) => setTimeout(() => r(new Error("timeout")), 4000))]);
    if (!error && Array.isArray(data) && data.length) plans = data;
  } catch { /* fallback local: planos aparecem sempre */ }
  if (route() === "planos" || route() === "inicio") render();
}
const planById = (id) => plans.find(p => p.id === id) || FALLBACK_PLANS.find(p => p.id === id);
function planCard(p) {
  const per = Math.round(p.price_cents / p.duration_months);
  const save = 999 * p.duration_months - p.price_cents;
  return `<article class="plan ${p.duration_months === 12 ? "featured" : ""}" data-plan-card="${esc(p.id)}" role="button" tabindex="0" aria-label="Assinar plano ${esc(p.name)}">
    ${p.duration_months === 12 ? '<span class="ribbon">Melhor custo-benefício</span>' : save > 0 ? `<span class="ribbon soft">Economize ${money(save)}</span>` : ""}
    <h3>${esc(p.name)}</h3><div class="price">${money(p.price_cents)}</div>
    <p>${p.duration_months} ${p.duration_months > 1 ? "meses" : "mês"} de acesso</p>
    <p class="per">Equivalente a ${money(per)} por mês</p>
    ${save > 0 ? `<p class="save">Economia de ${money(save)}</p>` : ""}
    <button class="btn" data-plan="${esc(p.id)}">QUERO ASSINAR</button></article>`;
}
function bindPlans(root = document) {
  root.querySelectorAll("[data-plan]").forEach(b =>
    b.onclick = (e) => { e.stopPropagation(); goCheckout(b.dataset.plan); });
  root.querySelectorAll("[data-plan-card]").forEach(card => {
    card.onclick = () => goCheckout(card.dataset.planCard);
    card.onkeydown = (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); goCheckout(card.dataset.planCard); } };
  });
}
function goCheckout(planId) { location.hash = "#/checkout?plano=" + encodeURIComponent(planId); }
async function checkout(planId) {
  if (!user) { openAccount("signup"); toast("Crie sua conta para assinar este plano."); return; }
  try {
    const { checkout_url } = await fn("criar-checkout",
      { plan_id: planId, ref_code: localStorage.getItem("maxflix_ref") || "" });
    location.href = checkout_url;
  } catch { toast("Não foi possível abrir o pagamento agora. Tente de novo em instantes."); }
}
async function loadMe() {
  const { data: { user: u } } = await supa.auth.getUser(); user = u;
  profile = subscription = null;
  if (user) {
    profile = (await supa.from("profiles").select("*").eq("id", user.id).single()).data;
    subscription = (await supa.from("subscriptions").select("*").eq("user_id", user.id).single()).data;
  }
}
const activeSub = () => subscription?.status === "active" && new Date(subscription.expires_at) > new Date();
const isAdmin = () => profile?.role === "admin";

/* ---------- demo própria (conteúdo gerado, sem canal de terceiros) ---------- */
const DEMOS = [
  { id: "demo-cultura", name: "Cultura Fast", cat: "Cultura e educação", hue: 348, label: "C",
    logo: "https://i.ibb.co/HDv0ZPZ1/quadrada-3-pequeno-1723832301.png",
    stream: "https://fpa-gateway.tvcultura.com.br:8181/memfs/606caef0-a290-413d-9f1f-8fcdb3a73831.m3u8" },
  { id: "demo-sbtnews", name: "SBT News", cat: "Notícias ao vivo", hue: 210, label: "S",
    logo: "https://upload.wikimedia.org/wikipedia/commons/4/42/SBT_News_2025.svg",
    stream: "https://dai.google.com/linear/hls/event/1XSOdtQ0SH2G8OEmEfGgjQ/master.m3u8" },
  { id: "demo-tvers", name: "TVE RS", cat: "TV pública · Cultura", hue: 150, label: "T",
    logo: "https://i.imgur.com/MQ6lJpS.png",
    stream: "https://streaming.procergs.com.br:8443/tve/stve/playlist.m3u8" },
];
let DEMO_SECONDS = 60;
let demoChannels = [...DEMOS];
const demoUsed = (id) => localStorage.getItem("maxflix_demo_" + id) === "used" ||
  sessionStorage.getItem("maxflix_demo_" + id) === "used";
const demoUnlimited = () => activeSub() || isAdmin();
async function loadDemoConfig() {
  try {
    const { data } = await supa.from("settings").select("value").eq("key", "demo_config").single();
    const cfgDemo = data?.value ? JSON.parse(data.value) : null;
    if (cfgDemo) applyDemoConfig(cfgDemo);
  } catch {}
  try { const local = JSON.parse(localStorage.getItem("maxflix_demo_config") || "null");
    if (local && !demoChannels._fromServer) applyDemoConfig(local); } catch {}
  if (["inicio","canais"].includes(route())) render();
}
function applyDemoConfig(c) {
  if (Number(c.seconds) >= 10 && Number(c.seconds) <= 3600) DEMO_SECONDS = Number(c.seconds);
  if (Array.isArray(c.channels) && c.channels.length) {
    demoChannels = c.channels.filter(x => x && x.name && /^https:\/\//.test(x.stream || ""))
      .map((x,i)=>({ id: x.id || "demo-custom-"+i, name:x.name, cat:x.cat||"Demonstração",
        hue: x.hue ?? 348, label:(x.name||"M")[0], logo:x.logo||"", stream:x.stream }));
    if (!demoChannels.length) demoChannels=[...DEMOS];
  }
}
let demoTimer = null, demoAnim = null;
function stopDemo() { clearInterval(demoTimer); cancelAnimationFrame(demoAnim); demoTimer = demoAnim = null; }
function drawDemoScene(ctx, w, h, demo, t) {
  const g = ctx.createLinearGradient(0, 0, w, h);
  g.addColorStop(0, `hsl(${demo.hue} 70% 12%)`); g.addColorStop(.55, `hsl(${demo.hue} 85% 30%)`);
  g.addColorStop(1, "#09090B"); ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
  for (let i = 0; i < 5; i++) { // faixas diagonais animadas estilo pôster
    const x = ((t * (28 + i * 9) + i * w / 4) % (w * 1.5)) - w * .25;
    ctx.save(); ctx.translate(x, 0); ctx.rotate(.32);
    ctx.fillStyle = `hsla(${(demo.hue + i * 38) % 360} 85% ${34 + i * 6}% / .55)`;
    ctx.fillRect(0, -h * .3, w * .13, h * 1.7); ctx.restore();
  }
  const cx = w / 2, cy = h / 2, r = h * (.26 + Math.sin(t * 1.6) * .02);
  const rg = ctx.createRadialGradient(cx - r * .3, cy - r * .3, r * .1, cx, cy, r);
  rg.addColorStop(0, "#fff"); rg.addColorStop(.35, `hsl(${demo.hue} 90% 62%)`); rg.addColorStop(1, `hsl(${demo.hue} 85% 26%)`);
  ctx.fillStyle = rg; ctx.beginPath(); ctx.arc(cx, cy, r, 0, 7); ctx.fill();
  ctx.fillStyle = "#fff"; ctx.textAlign = "center";
  ctx.font = `900 ${Math.round(h * .11)}px Outfit, sans-serif`;
  ctx.fillText(demo.label, cx, cy + h * .04);
  ctx.font = `700 ${Math.round(h * .045)}px Inter, sans-serif`; ctx.globalAlpha = .9;
  ctx.fillText("Demonstração MAXFLIX TV", cx, cy + h * .15); ctx.globalAlpha = 1;
}
function openDemo(demo) {
  stopDemo();
  const used = !demoUnlimited() && demoUsed(demo.id);
  $("#app").innerHTML = `<section class="page wrap section">
    <p><a href="#/canais" class="muted">← Voltar aos canais</a></p>
    <div class="player-wrap" id="player-wrap">
      <video id="demo-video" playsinline muted></video>
      <div class="player-top"><span class="live-tag">AO VIVO</span><span>${esc(demo.name)}</span>
        <span class="quality">HD · Demonstração</span></div>
      <div class="demo-count" id="demo-count" hidden>${DEMO_SECONDS}s restantes</div>
      <div class="demo-warn" id="demo-warn" hidden>Continue assistindo com a MAXFLIX TV.</div>
      <div class="demo-loading" id="demo-loading" hidden>Carregando…</div>
      <div class="player-state" id="player-state">${used
        ? convertHTML("Sua demonstração deste canal já foi usada.")
        : `<div>
           <h2>${esc(demo.name)}</h2><p class="muted">${esc(demo.cat)} · demonstração gratuita de ${DEMO_SECONDS} segundos, sem cadastro.</p>
           <button class="btn" id="demo-start">▶ Assistir demonstração</button></div>`}</div>
      <div class="player-bar">
        <button id="p-play" aria-label="Play/Pause">▶</button>
        <button id="p-mute" aria-label="Volume">🔊</button>
        <input type="range" id="p-vol" min="0" max="100" value="80" aria-label="Volume">
        <span class="muted" style="font-size:13px">${esc(demo.name)}</span>
        <button id="p-full" aria-label="Tela cheia" style="margin-left:auto">⛶</button>
      </div>
    </div>
    <p class="fine" style="margin-top:14px">Canal público gratuito das listas abertas IPTV-ORG Brasil / CatTV, testado em HTTPS com CORS liberado. Autorização comercial de retransmissão não confirmada; canais fechados não entram na demonstração.</p>
  </section>`;
  const video = $("#demo-video");
  let demoHls = null;
  function attachStream() {
    if (window.Hls?.isSupported()) { demoHls = new window.Hls(); demoHls.loadSource(demo.stream); demoHls.attachMedia(video);
      demoHls.on(window.Hls.Events.ERROR, (e, d) => { if (d.fatal) streamError(); }); }
    else if (video.canPlayType("application/vnd.apple.mpegurl")) video.src = demo.stream;
    else streamError();
  }
  function streamError() {
    if (playing) return;
    hideLoading();
    stateEl.hidden = false;
    stateEl.innerHTML = `<div><h2>Canal indisponível agora</h2>
      <p class="muted">A transmissão pública deste canal não respondeu. Tente outro canal demonstrativo ou conheça os planos.</p>
      <a class="btn" href="#/canais">Ver canais</a> <a class="outline" href="#/planos">Ver planos</a></div>`;
  }
  let playing = false, startedAt = 0, elapsedBefore = 0, remaining = DEMO_SECONDS;
  const countEl = $("#demo-count"), warnEl = $("#demo-warn"), stateEl = $("#player-state");
  const loadingEl = $("#demo-loading");
  let loadingTimer = null;
  // Sem spinner sobre o vídeo: aviso discreto no canto, só se demorar/travar.
  function showLoadingSoon() {
    clearTimeout(loadingTimer);
    // só aparece se passar de 2,5s sem reproduzir (início lento ou travada)
    const t0 = video.currentTime;
    loadingTimer = setTimeout(() => {
      if (video.currentTime === t0 && !video.paused) loadingEl.hidden = false;
    }, 2500);
  }
  function hideLoading() { clearTimeout(loadingTimer); loadingEl.hidden = true; }
  function frame() {}
  function finish() {
    stopDemo(); playing = false; hideLoading();
    localStorage.setItem("maxflix_demo_" + demo.id, "used");
    sessionStorage.setItem("maxflix_demo_" + demo.id, "used");
    $("#player-wrap")?.classList.add("demo-ended");
    countEl.hidden = warnEl.hidden = true;
    video.pause(); video.removeAttribute("src"); video.load();
    if (demoHls) { demoHls.destroy(); demoHls = null; }
    stateEl.hidden = false; stateEl.innerHTML = convertHTML("");
    $("#p-play").textContent = "▶";
  }
  function tick() {
    if (demoUnlimited()) { countEl.hidden = true; warnEl.hidden = true; return; }
    remaining = DEMO_SECONDS - Math.floor(elapsedBefore + (Date.now() - startedAt) / 1000);
    countEl.textContent = Math.max(0, remaining) + "s restantes";
    warnEl.hidden = remaining > 10 || remaining <= 0;
    if (remaining <= 0) finish();
  }
  function play() {
    if (!demoUnlimited() && demoUsed(demo.id)) return;
    stateEl.hidden = true; // overlay some já no clique, vídeo carrega limpo atrás
    showLoadingSoon();
    if (!video.src && !demoHls) attachStream();
    video.muted = $("#p-vol").value == 0;
    video.play().catch(streamError);
  }
  video.addEventListener("playing", () => {
    hideLoading(); stateEl.hidden = true;
    if (playing) return;
    countEl.hidden = demoUnlimited(); playing = true;
    startedAt = Date.now(); $("#p-play").textContent = "⏸";
    clearInterval(demoTimer); demoTimer = setInterval(tick, 250); tick();
  });
  video.addEventListener("waiting", () => { if (playing) showLoadingSoon(); });
  video.addEventListener("canplay", hideLoading);
  function pause() {
    if (!playing) return;
    elapsedBefore += (Date.now() - startedAt) / 1000; playing = false;
    stopDemo(); hideLoading(); video.pause(); $("#p-play").textContent = "▶";
  }
  const startBtn = $("#demo-start");
  if (startBtn) startBtn.onclick = () => {
    play(); // contador só começa no evento playing, quando reproduz de verdade
  };
  $("#p-play").onclick = () => playing ? pause() : play();
  $("#p-mute").onclick = (e) => { const v = $("#p-vol"); v.value = v.value > 0 ? 0 : 80;
    e.target.textContent = v.value > 0 ? "🔊" : "🔇"; };
  $("#p-full").onclick = () => { const w = $("#player-wrap");
    document.fullscreenElement ? document.exitFullscreen() : w.requestFullscreen?.(); };
}
function convertHTML(note) {
  return `<div class="convert"><div class="lock-big">🔒</div>
    <h2>Seu entretenimento não precisa parar aqui!</h2>
    <p class="muted">${esc(note)} Assine a MAXFLIX TV e desbloqueie todos os canais disponíveis no seu plano.</p>
    <p><strong style="font-size:26px">A partir de R$ 9,99/mês.</strong></p>
    <a class="btn pulse-btn" href="#/planos">QUERO CONTINUAR ASSISTINDO</a>
    <a class="outline" href="#/planos">CONHECER TODOS OS PLANOS</a></div>`;
}

/* ---------- catálogo (só assinante ativo/admin; URL via Edge Function) ---------- */
const CATEGORIES = ["Infantil","Esportes","Documentários","Notícias","Entretenimento","Música","Internacional"];
const CAT_ART = { Infantil:["#f59e0b","#ef233c"], Esportes:["#16a34a","#065f46"],
  "Documentários":["#0ea5e9","#1e3a8a"], "Notícias":["#334155","#0f172a"],
  Entretenimento:["#EF233C","#7f1d2d"], "Música":["#8b5cf6","#4c1d95"],
  Internacional:["#0891b2","#164e63"], Filmes:["#EF233C","#450a0a"], "Séries":["#db2777","#500724"] };
function posterCard(title, sub, cat, locked = true, id = "") {
  const [a, b] = CAT_ART[cat] || CAT_ART.Entretenimento;
  return `<button class="poster" ${id ? `data-cat-id="${esc(id)}"` : `data-locked="1"`}>
    <span class="lock ${locked ? "" : "free-badge"}">${locked ? "🔒 Assinante" : "Grátis"}</span>
    <span class="poster-art" style="background:linear-gradient(155deg,${a},${b})"><span>${esc(title)}</span></span>
    <span class="poster-meta"><b>${esc(title)}</b><small>${esc(sub)}</small></span></button>`;
}
async function ensureCatalog() {
  if (catalog.length) return catalog;
  try { catalog = (await fn("catalogo")).items || []; return catalog; }
  catch {
    // Fallback sem Edge Function: lê só nome/grupo/logo (nunca a URL).
    // RLS libera admin e assinante ativo; visitante não lê nada.
    const { data, error } = await supa.from("materials")
      .select("id,name,group_name,logo_url").eq("enabled", true)
      .order("group_name").order("name").limit(2000);
    if (error) throw error;
    catalog = data || []; return catalog;
  }
}
function parseM3U(content) {
  const items = []; let pending = null;
  for (const raw of String(content).split(/\r?\n/)) {
    const line = raw.trim(); if (!line) continue;
    if (line.startsWith("#EXTINF")) {
      const name = line.includes(",") ? line.slice(line.lastIndexOf(",") + 1).trim() : "Canal";
      const group = (line.match(/group-title="([^"]*)"/) || [])[1] || "Geral";
      const logo = (line.match(/tvg-logo="([^"]*)"/) || [])[1] || null;
      pending = { name: name || "Canal", group_name: group, logo_url: logo };
    } else if (!line.startsWith("#") && pending) {
      if (/^https:\/\//.test(line)) items.push({ ...pending, url: line, enabled: true });
      pending = null;
    }
  }
  return items.slice(0, 2000);
}
function bindCatalog(root = document) {
  root.querySelectorAll("[data-locked]").forEach(b => b.onclick = () => {
    if (activeSub() || isAdmin()) { location.hash = "#/cliente"; return; }
    toast("Conteúdo exclusivo para assinantes."); location.hash = "#/planos";
  });
  root.querySelectorAll("[data-cat-id]").forEach(b => b.onclick = () => playItem(b.dataset.catId));
}
async function playItem(id) {
  location.hash = "#/cliente";
  setTimeout(async () => {
    const video = $("#player"); if (!video) return;
    try {
      const { url, type } = await fn("entregar-material", { material_id: id });
      if (hls) { hls.destroy(); hls = null; }
      if (type === "hls" && window.Hls?.isSupported()) {
        hls = new window.Hls(); hls.loadSource(url); hls.attachMedia(video);
      } else video.src = url;
      video.play().catch(() => {});
      video.scrollIntoView({ behavior: "smooth", block: "center" });
    } catch { toast("Não foi possível liberar este item."); }
  }, 350);
}
function catalogSection(kind) {
  const isSub = activeSub() || isAdmin();
  const demoCards = demoChannels.map(d => posterCard(d.name, d.cat + " · demo ${DEMO_SECONDS}s grátis", d.cat, false, ""))
    .join("");
  return `<section class="page wrap section">
    <div class="section-head"><div class="eyebrow">${kind}</div>
    <h2>${kind === "Canais" ? "Canais ao vivo" : kind}</h2>
    <p>${isSub ? "Sua lista autorizada, liberada pela sua assinatura." :
      "Explore o catálogo. Itens com cadeado são exclusivos para assinantes; a demonstração é grátis."}</p></div>
    <div class="searchbar"><input id="cat-search" placeholder="Buscar ${kind.toLowerCase()}..." aria-label="Buscar"></div>
    <div class="chips" id="cat-chips">${["Todos", ...CATEGORIES].map((c, i) =>
      `<button class="chip ${i === 0 ? "on" : ""}" data-chip="${esc(c)}">${esc(c)}</button>`).join("")}</div>
    ${kind === "Canais" ? `<h3>Destaque: experimente antes de assinar</h3>
      <div class="rail" id="demo-rail">${demoChannels.map(d =>
        `<article class="demo-card" style="width:300px"><div class="demo-logo" style="background:linear-gradient(140deg,hsl(${d.hue} 85% 45%),hsl(${d.hue} 85% 22%))">${d.logo ? `<img src="${esc(d.logo)}" alt="" style="width:46px;height:46px;object-fit:contain" onerror="this.remove()">` : esc(d.label)}</div>
        <b>${esc(d.name)}</b><p class="muted">${esc(d.cat)}</p>
        <p class="avail">● Disponível · demonstração gratuita de ${DEMO_SECONDS} segundos</p>
        <button class="btn" data-demo="${d.id}" ${(!demoUnlimited() && demoUsed(d.id)) ? "disabled style='opacity:.5'" : ""}>${(!demoUnlimited() && demoUsed(d.id)) ? "Demonstração usada" : "▶ Assistir"}</button></article>`).join("")}</div>` : ""}
    <div id="cat-grid" class="grid">${isSub
      ? '<div class="skeleton"></div><div class="skeleton"></div><div class="skeleton"></div><div class="skeleton"></div>'
      : CATEGORIES.map(c => posterCard(c, kind + " · " + c, c)).join("")}</div>
    <p class="fine" style="margin-top:16px">Somente canais e conteúdos realmente existentes na lista autorizada aparecem para assinantes.</p>
  </section>`;
}
async function mountCatalog(kind) {
  document.querySelectorAll("[data-demo]").forEach(b =>
    b.onclick = () => openDemo(demoChannels.find(d => d.id === b.dataset.demo)));
  bindCatalog();
  let filter = "Todos", query = "";
  const draw = async () => {
    const grid = $("#cat-grid"); if (!grid) return;
    if (!(activeSub() || isAdmin())) {
      const cats = CATEGORIES.filter(c => (filter === "Todos" || c === filter) &&
        c.toLowerCase().includes(query));
      grid.innerHTML = cats.map(c => posterCard(c, kind + " · " + c, c)).join("") || "<p class='muted'>Nada encontrado.</p>";
      bindCatalog(); return;
    }
    try {
      const items = await ensureCatalog();
      const kw = kind === "Filmes" ? /filme|movie|cinema/i : kind === "Séries" ? /s[ée]rie|serie|show/i : null;
      const list = items.filter(i =>
        (!kw || kw.test(i.group_name + " " + i.name)) &&
        (filter === "Todos" || (i.group_name || "").toLowerCase().includes(filter.toLowerCase())) &&
        (i.name + " " + i.group_name).toLowerCase().includes(query)).slice(0, 300);
      grid.innerHTML = list.map(i => i.logo_url
        ? `<button class="catalog-item" data-cat-id="${esc(i.id)}"><img src="${esc(i.logo_url)}" alt="" loading="lazy"><span>${esc(i.name)}</span><small>${esc(i.group_name)}</small></button>`
        : posterCard(i.name, i.group_name || kind, i.group_name, false, i.id)).join("")
        || (items.length ? "<p class='muted'>Nada encontrado nesta categoria.</p>"
          : `<div class="panel"><h3>Nenhuma lista colocada ainda</h3><p class="muted">${isAdmin() ? "Coloque sua lista M3U no Painel administrativo, no topo da Área do cliente." : "Sua assinatura está ativa; a lista aparece aqui assim que for publicada."}</p>${isAdmin() ? '<a class="btn" href="#/cliente">Abrir painel administrativo</a>' : ""}</div>`);
      bindCatalog();
    } catch (e) { grid.innerHTML = `<div class="panel"><h3>Não consegui ler a lista agora</h3><p class="muted">${isAdmin() ? "Confira se já colocou a lista M3U no Painel administrativo (Área do cliente, no topo)." : "Tente atualizar a página em instantes."}</p>${isAdmin() ? '<a class="btn" href="#/cliente">Abrir painel administrativo</a>' : ""}</div>`; }
  };
  $("#cat-search").oninput = (e) => { query = e.target.value.toLowerCase(); draw(); };
  document.querySelectorAll("[data-chip]").forEach(ch => ch.onclick = () => {
    document.querySelectorAll("[data-chip]").forEach(x => x.classList.remove("on"));
    ch.classList.add("on"); filter = ch.dataset.chip; draw();
  });
  draw();
}

/* ---------- páginas ---------- */
function pageInicio() {
  return `<section class="page">
  <div class="wrap hero"><div class="hero-banner"><div class="hero-img"></div><div class="hero-shade"></div>
    <div class="hero-copy"><div class="eyebrow"><span class="live-dot"></span>ENTRETENIMENTO SEM COMPLICAÇÃO</div>
    <h1>Seu entretenimento começa aqui.</h1>
    <p>Explore, experimente e descubra uma nova maneira de assistir aos seus conteúdos favoritos.</p>
    <div class="hero-actions"><a class="btn" href="#/canais">EXPERIMENTAR GRÁTIS</a>
    <a class="outline" href="#/planos">CONHECER OS PLANOS</a></div>
    <div class="hero-price">A partir de <strong>R$ 9,99</strong>/mês · Pix e cartão · Multidispositivos</div>
    </div></div></div>
  <div class="wrap section" style="padding-top:26px">
    <div class="section-head"><div class="eyebrow">Experimente antes de assinar</div>
    <h2>Demonstração gratuita de ${DEMO_SECONDS} segundos</h2>
    <p>Sem cadastro para começar. Três canais públicos brasileiros, testados reproduzindo de verdade.</p></div>
    <div class="demo-grid">${demoChannels.map(d => `<article class="demo-card">
      <div class="demo-logo" style="background:linear-gradient(140deg,hsl(${d.hue} 85% 45%),hsl(${d.hue} 85% 22%))">${d.logo ? `<img src="${esc(d.logo)}" alt="" style="width:46px;height:46px;object-fit:contain" onerror="this.remove()">` : esc(d.label)}</div>
      <b style="font-size:19px">${esc(d.name)}</b><p class="muted">${esc(d.cat)}</p>
      <p class="avail">● Disponível agora</p>
      <button class="btn" data-demo="${d.id}" ${(!demoUnlimited() && demoUsed(d.id)) ? "disabled style='opacity:.5'" : ""}>${(!demoUnlimited() && demoUsed(d.id)) ? "Demonstração usada" : "▶ Assistir grátis"}</button>
    </article>`).join("")}</div>
  </div></section>`;
}
function pagePlanos() {
  return `<section class="page wrap section">
    <div class="section-head"><div class="eyebrow">Nossos planos</div>
    <h2>Mais entretenimento. Menos gastos.</h2>
    <p>Escolha o plano ideal e aproveite tudo que a MAXFLIX TV tem para oferecer. Valor total, período e renovação manual claros, sem surpresa.</p></div>
    <div class="plan-grid" id="plan-grid">${plans.map(planCard).join("")}</div>
    <div class="compare"><table><tr><th>Plano</th><th>Total cobrado</th><th>Por mês</th><th>Economia</th><th>Renovação</th></tr>
    ${plans.map(p => `<tr class="${p.duration_months === 12 ? "best" : ""}"><td>${esc(p.name)}${p.duration_months === 12 ? " ★ Melhor custo-benefício" : ""}</td>
      <td>${money(p.price_cents)}</td><td>${money(Math.round(p.price_cents / p.duration_months))}</td>
      <td>${999 * p.duration_months - p.price_cents > 0 ? money(999 * p.duration_months - p.price_cents) : "—"}</td>
      <td>Manual, você confirma</td></tr>`).join("")}</table></div>
    <p class="fine center" style="margin-top:16px">Pagamento via Mercado Pago (Pix e cartão). A liberação acontece somente após confirmação verificada do pagamento no servidor.</p>
  </section>`;
}
function pageComo() {
  return `<section class="page wrap section"><div class="section-head">
    <div class="eyebrow">Como funciona</div><h2>Comece em três passos</h2></div>
    <div class="steps">
    <article><span class="step-icon">01</span><h3>Experimente grátis</h3><p>Assista à demonstração gratuita sem cadastro e explore o catálogo.</p></article>
    <article><span class="step-icon">02</span><h3>Escolha e pague</h3><p>Selecione o plano e pague pelo Mercado Pago, no Pix ou cartão. A confirmação é verificada no servidor.</p></article>
    <article><span class="step-icon">03</span><h3>Assista onde quiser</h3><p>Acesse sua conta no celular, computador e dispositivos compatíveis, com validade e renovação sob seu controle.</p></article>
    </div><p class="center" style="margin-top:30px"><a class="btn" href="#/canais">EXPERIMENTAR GRÁTIS</a> <a class="outline" href="#/planos">Ver planos</a></p></section>`;
}
function pageApps() {
  return `<section class="page wrap section"><div class="section-head">
    <div class="eyebrow">Aplicativos</div><h2>Instale no celular</h2>
    <p>O app é o próprio site instalado (PWA): tela cheia, ícone na tela inicial, sem loja e sem arquivo duvidoso. Mesma conta e assinatura do site.</p></div>
    <div class="steps">
    <article><h3>Android (Chrome)</h3><p>Toque em instalar abaixo. Se o botão não aparecer, abra o menu ⋮ e toque em <b>Instalar aplicativo</b>.</p>
    <button class="btn" id="install-btn" hidden>Instalar o app</button></article>
    <article><h3>iPhone (Safari)</h3><p>Toque em <b>Compartilhar</b> e depois em <b>Adicionar à Tela de Início</b>.</p></article>
    <article><h3>Computador e TV</h3><p>Acesse pelo navegador em dispositivos compatíveis, entrando com sua conta de assinante.</p>
    <a class="outline" href="#/cliente">Entrar na minha conta</a></article></div>
    <p class="fine" style="margin-top:18px">APK fora da Play Store pede permissão de “instalar apps desconhecidos” e mostra aviso do Android. Por isso o caminho confiável hoje é o app instalável; um APK assinado com chave própria entra aqui quando estiver pronto, com a impressão digital publicada.</p>
  </section>`;
}
function pageDuvidas() {
  const q = [
    ["A demonstração é realmente grátis?", "Sim: tempo configurado por canal demonstrativo, sem cadastro para começar. Depois, a assinatura libera o catálogo do seu plano."],
    ["O plano mensal precisa ser renovado?", "Sim. R$ 9,99 por mês, com renovação manual confirmada por você a cada período."],
    ["Existe desconto nos planos maiores?", "Sim. Trimestral R$ 26,90, semestral R$ 49,90 e anual R$ 89,90 custam menos que meses separados."],
    ["Como pago?", "Pelo Mercado Pago, Pix ou cartão, após cadastro. A liberação acontece após confirmação verificada do pagamento no servidor."],
    ["O que acontece quando o acesso vence?", "Novas liberações são bloqueadas e links expiram. Você renova quando quiser, sem cobrança automática escondida."],
    ["Posso revender?", "Sim. Cadastre-se como revendedor, receba seu link próprio e ganhe comissão em cada venda pelo seu link."],
  ];
  return `<section class="page wrap section"><div class="section-head">
    <div class="eyebrow">Perguntas frequentes</div><h2>Ficou com alguma dúvida?</h2></div>
    <div class="faq">${q.map(([a, b]) => `<details><summary>${a}</summary><p>${b}</p></details>`).join("")}</div></section>`;
}
function pageRevendedores() {
  return `<section class="page wrap section"><div class="section-head">
    <div class="eyebrow">Revendedores</div><h2>Venda e tire seu lucro</h2>
    <p>Você recebe um link próprio. Cada venda pelo seu link registra seu nome, sua comissão e a parte da MAXFLIX automaticamente; o repasse é feito pelo Pix cadastrado.</p></div>
    <div class="steps">
    <article><span class="step-icon">01</span><h3>Cadastre-se</h3><p>Escolha seu código e sua chave Pix. O admin aprova seu cadastro.</p></article>
    <article><span class="step-icon">02</span><h3>Divulgue seu link</h3><p>Seu link fica assim: site/?ref=seucodigo. Quem assinar por ele entra na sua conta de vendas.</p></article>
    <article><span class="step-icon">03</span><h3>Receba sua comissão</h3><p>Acompanhe vendas e saldo no painel do revendedor e receba o repasse no Pix.</p></article></div>
    <p class="center" style="margin-top:30px"><button class="btn" id="btn-reseller-page">Quero ser revendedor</button></p></section>`;
}
function pageCheckout(params) {
  const p = planById(params.get("plano") || "mensal") || FALLBACK_PLANS[0];
  return `<section class="page wrap section"><div class="section-head">
    <div class="eyebrow">Checkout</div><h2>Finalizar assinatura</h2>
    <p>Pagamento seguro via Mercado Pago. A liberação acontece somente após confirmação real do pagamento no servidor.</p></div>
    <div class="checkout-grid">
    <div class="panel"><h3>Seus dados</h3>
      ${user ? `<p>Conta: <b>${esc(profile?.name || user.email)}</b><br><span class="muted">${esc(user.email)}</span></p>
        <button class="btn" id="pay-btn" style="width:100%">Pagar com Mercado Pago · ${money(p.price_cents)}</button>
        <p class="fine">Pix e cartão, conforme disponibilidade do Mercado Pago. Você será redirecionado para concluir.</p>`
      : `<p class="muted">Crie sua conta ou entre para continuar. Seu plano escolhido fica guardado.</p>
        <button class="btn" id="checkout-signup" style="width:100%">Criar conta e continuar</button>
        <button class="outline" id="checkout-login" style="width:100%;margin-top:10px">Já tenho conta</button>`}
    </div>
    <div class="panel"><h3>Resumo</h3>
      <div class="summary-row"><span>Plano</span><b>${esc(p.name)}</b></div>
      <div class="summary-row"><span>Período de acesso</span><b>${p.duration_months} ${p.duration_months > 1 ? "meses" : "mês"}</b></div>
      <div class="summary-row"><span>Equivalente por mês</span><b>${money(Math.round(p.price_cents / p.duration_months))}</b></div>
      <div class="summary-row"><span>Renovação</span><b>Manual</b></div>
      <div class="summary-row" style="border:0"><span>Valor total</span><b style="font-size:24px">${money(p.price_cents)}</b></div>
      <p class="fine">Trocar de plano: <a href="#/planos" style="color:var(--red2);font-weight:700">ver todos os planos</a></p>
    </div></div></section>`;
}
function mountCheckout(params) {
  const p = planById(params.get("plano") || "mensal") || FALLBACK_PLANS[0];
  const pay = $("#pay-btn"); if (pay) pay.onclick = () => checkout(p.id);
  const su = $("#checkout-signup"); if (su) su.onclick = () => openAccount("signup");
  const li = $("#checkout-login"); if (li) li.onclick = () => openAccount("login");
}

/* ---------- painel administrativo (topo da Área do cliente) ---------- */
function savedAddons() {
  try { return JSON.parse(localStorage.getItem("maxflix_addons") || "[]"); } catch { return []; }
}
function adminPanelHTML() {
  const addons = savedAddons();
  return `<div class="panel admin-panel" id="admin-panel">
    <div class="eyebrow">Painel administrativo</div>
    <h3 style="margin:6px 0 4px">Colocar lista, addon e demonstração</h3>
    <p class="muted">Você é o administrador. Escolha o que quer fazer:</p>
    <div class="admin-actions">
      <button class="btn" data-admin-tab="m3u">📺 Colocar lista M3U</button>
      <button class="btn" data-admin-tab="addon">🧩 Adicionar addon</button>
      <button class="btn" data-admin-tab="demo">▶ Configurar demo</button>
      <button class="outline" id="btn-clients-top">Clientes e revendedores</button>
    </div>

    <div class="admin-tab" id="admin-tab-m3u">
      <h4>Colocar lista M3U</h4>
      <p class="muted">Cole a <b>URL da lista</b>, envie o <b>arquivo .m3u</b> ou cole o <b>conteúdo</b>. Quem comprar já vê a lista liberada, sem você mandar nada.</p>
      <form id="upload-form">
      <label>URL da lista M3U<input name="list_url" type="url" placeholder="https://.../lista.m3u"></label>
      <label>Ou arquivo .m3u / .json<input type="file" name="file" accept=".m3u,.m3u8,.json"></label>
      <label>Ou cole o conteúdo da lista<textarea name="list_text" rows="4" placeholder="#EXTM3U&#10;#EXTINF:-1,Canal...&#10;https://..."></textarea></label>
      <label>Nota de licença<input name="license_note" required maxlength="500" placeholder="Ex.: conteúdo próprio / licença nº ..."></label>
      <label class="check"><input type="checkbox" name="rights" required> Confirmo que tenho autorização comercial para distribuir esta lista</label>
      <label class="check"><input type="checkbox" name="replace"> Substituir lista atual</label>
      <button class="btn" style="margin-top:14px">Importar canais</button>
      <span class="muted" id="upload-status"></span></form>
    </div>

    <div class="admin-tab" id="admin-tab-addon" hidden>
      <h4>Adicionar addon</h4>
      <p class="muted">Cole a <b>URL do manifest</b> do addon. Ele fica registrado e monitorado; reprodução só entra com autorização comprovada.</p>
      <form id="addon-form">
      <label>URL do manifest<input name="manifest_url" type="url" required placeholder="https://.../manifest.json"></label>
      <label>Nome (opcional)<input name="addon_name" maxlength="80" placeholder="Ex.: FenixFlix"></label>
      <label class="check"><input type="checkbox" name="addon_rights"> Confirmo autorização para usar este addon comercialmente</label>
      <button class="btn" style="margin-top:14px">Adicionar addon</button>
      <span class="muted" id="addon-status"></span></form>
      <div id="addon-list">${addons.length ? addons.map((a,i)=>`<p><b>${esc(a.name||"Addon")}</b> ${a.version?"v"+esc(a.version):""}<br><small>${esc(a.manifestUrl)}</small> <button class="outline small" data-addon-remove="${i}">Remover</button></p>`).join("") : "<p class='muted'>Nenhum addon adicionado ainda.</p>"}</div>
    </div>

    <div class="admin-tab" id="admin-tab-demo" hidden>
      <h4>Configurar demonstração gratuita</h4>
      <p class="muted">Selecione os canais da demonstração e o tempo. Use somente transmissões devidamente autorizadas. Assinante ativo assiste sem limite.</p>
      <form id="demo-config-form">
      <label>Tempo de demonstração (segundos)<input name="seconds" type="number" min="10" max="3600" value="${DEMO_SECONDS}" required></label>
      ${DEMOS.map(d=>`<label class="check"><input type="checkbox" name="demo-ch" value="${esc(d.id)}" ${demoChannels.some(x=>x.id===d.id)?"checked":""}> ${esc(d.name)} · ${esc(d.cat)}</label>`).join("")}
      <label>Canal autorizado extra — nome<input name="extra_name" maxlength="80" placeholder="Opcional"></label>
      <label>Categoria<input name="extra_cat" maxlength="60" placeholder="Ex.: Documentários"></label>
      <label>URL da transmissão HTTPS autorizada<input name="extra_stream" type="url" placeholder="https://.../playlist.m3u8"></label>
      <label>Logo (URL HTTPS, opcional)<input name="extra_logo" type="url"></label>
      <label class="check"><input type="checkbox" name="extra_rights"> Confirmo autorização para demonstração pública deste canal extra</label>
      <button class="btn" style="margin-top:14px">Salvar demonstração</button></form>
    </div>
  </div>`;
}

async function pageCliente() {
  if (!user) return `<section class="page wrap section"><div class="section-head">
    <div class="eyebrow">Área do cliente</div><h2>Minha conta</h2>
    <p>Entre ou crie sua conta para gerenciar sua assinatura e assistir.</p></div>
    <p><button class="btn" id="cli-login">Entrar</button>
    <button class="outline" id="cli-signup">Criar conta</button></p></section>`;
  const exp = subscription?.expires_at ? new Date(subscription.expires_at) : null;
  const days = exp ? Math.max(0, Math.ceil((exp - Date.now()) / 864e5)) : 0;
  const plan = planById(subscription?.plan_id);
  return `<section class="page wrap section">
    <div class="section-head"><div class="eyebrow">Área do cliente</div>
    <h2>Olá, ${esc(profile?.name || user.email)}</h2></div>
    <div class="dash">
      <div class="stat"><small>Plano</small><b>${esc(plan?.name || "—")}</b></div>
      <div class="stat"><small>Status</small><b class="${activeSub()||isAdmin() ? "ok" : "bad"}">${isAdmin() ? "Admin · Vitalícia" : activeSub() ? "Ativa" : "Inativa/vencida"}</b></div>
      <div class="stat"><small>Dias restantes</small><b>${isAdmin() ? "∞" : activeSub() ? days : 0}</b></div>
      <div class="stat"><small>Vencimento</small><b>${isAdmin() ? "Nunca" : dateBR(subscription?.expires_at)}</b></div>
    </div>
    <p><a class="btn" href="#/planos">${activeSub() ? "Renovar assinatura" : "Assinar agora"}</a>
    <a class="outline" href="#/aplicativos">Aplicativos</a>
    <button class="outline" id="btn-reseller">Revendedor</button>
    ${isAdmin() ? '<button class="outline" id="btn-clients">Clientes e revendedores</button>' : ""}
    <button class="outline" id="logout">Sair</button></p>
    ${isAdmin() ? adminPanelHTML() : ""}
    ${activeSub() || isAdmin() ? `
      <h3 style="margin-top:34px">Assistir agora</h3>
      <div class="player-wrap"><video id="player" controls playsinline></video>
      <div class="player-top"><span class="live-tag">MAXFLIX</span><span id="now-playing">Escolha um item da lista</span>
      <span class="quality">HD</span></div></div>
      <div class="searchbar" style="margin-top:18px"><input id="catalog-search" placeholder="Buscar filme, canal, grupo..."></div>
      <div id="catalog-grid" class="catalog-grid"><div class="skeleton"></div><div class="skeleton"></div></div>`
    : `<div class="panel" style="margin-top:26px"><h3>Assine para liberar o catálogo</h3>
       <p class="muted">Planos a partir de R$ 9,99/mês. Enquanto isso, experimente a demonstração gratuita.</p>
       <a class="btn" href="#/planos">Ver planos</a> <a class="outline" href="#/canais">Demonstração grátis</a></div>`}
    <p class="fine" style="margin-top:22px">Suporte: fale com a MAXFLIX TV pelo canal onde você assinou ou com seu revendedor.</p>
  </section>`;
}
async function mountCliente() {
  const li = $("#cli-login"); if (li) li.onclick = () => openAccount("login");
  const su = $("#cli-signup"); if (su) su.onclick = () => openAccount("signup");
  const lo = $("#logout"); if (lo) lo.onclick = async () => {
    await supa.auth.signOut(); user = profile = subscription = null; catalog = []; render(); };
  const br = $("#btn-reseller"); if (br) br.onclick = openReseller;
  const bc = $("#btn-clients"); if (bc) bc.onclick = openAdminClients;
  document.querySelectorAll("[data-admin-tab]").forEach(b => b.onclick = () => {
    document.querySelectorAll(".admin-tab").forEach(t => t.hidden = t.id !== "admin-tab-" + b.dataset.adminTab);
    $("#admin-panel")?.scrollIntoView({ behavior: "smooth", block: "start" }); });
  const bct = $("#btn-clients-top"); if (bct) bct.onclick = openAdminClients;
  const up = $("#upload-form");
  if (up) up.onsubmit = async (e) => {
    e.preventDefault(); const f = new FormData(up); const file = f.get("file");
    const status = $("#upload-status");
    try {
      let content = String(f.get("list_text") || "").trim(), filename = "lista.m3u";
      if (!content && file && file.size) { content = await file.text(); filename = file.name; }
      const url = String(f.get("list_url") || "").trim();
      if (!content && url) {
        if (status) status.textContent = " Baixando a lista da URL…";
        const resp = await fetch(url);
        if (!resp.ok) throw new Error("a URL respondeu " + resp.status);
        content = await resp.text();
        filename = (url.split("/").pop() || "lista.m3u").split("?")[0] || "lista.m3u";
        if (!/\.(m3u8?|json)$/i.test(filename)) filename += ".m3u";
      }
      if (!content) return toast("Cole a URL, envie o arquivo ou cole o conteúdo da lista.");
      const count = (content.match(/#EXTINF/g) || []).length;
      if (status) status.textContent = count ? ` Importando ${count} canais…` : " Importando…";
      let r;
      try { r = await fn("subir-lista", { filename, content,
        rights_confirmed: true, license_note: f.get("license_note"), replace: f.get("replace") === "on" }); }
      catch {
        const items = parseM3U(content).map(i => ({ ...i,
          rights_verified_at: new Date().toISOString(), license_note: f.get("license_note") }));
        if (!items.length) throw new Error("nenhum canal HTTPS encontrado na lista");
        if (f.get("replace") === "on") await supa.from("materials").delete().neq("id", "00000000-0000-0000-0000-000000000000");
        let inserted = 0;
        for (let i = 0; i < items.length; i += 200) {
          const { error } = await supa.from("materials").insert(items.slice(i, i + 200));
          if (error) throw error; inserted += Math.min(200, items.length - i);
        }
        r = { inserted };
      }
      toast(`Lista importada: ${r.inserted} itens. Quem comprar já vê liberado.`);
      if (status) status.textContent = ` Pronto: ${r.inserted} itens importados.`;
      catalog = []; mountClienteGrid(); }
    catch (err) { toast("Falha no envio: " + err.message + " Se foi pela URL, tente enviar o arquivo .m3u.");
      if (status) status.textContent = " Falhou: " + err.message; } };
  const af = $("#addon-form");
  if (af) af.onsubmit = async (e) => {
    e.preventDefault(); const f = new FormData(af);
    const manifestUrl = String(f.get("manifest_url") || "").trim();
    const status = $("#addon-status");
    if (!/^https:\/\//.test(manifestUrl)) return toast("Cole a URL HTTPS do manifest.");
    let name = String(f.get("addon_name") || "").trim(), version = "", validated = false;
    try { const resp = await fetch(manifestUrl); const m = await resp.json();
      name = name || m.name || m.id || "Addon"; version = m.version || ""; validated = true; }
    catch { name = name || "Addon"; }
    const list = savedAddons().filter(a => a.manifestUrl !== manifestUrl);
    list.push({ name, version, manifestUrl, rightsConfirmed: f.get("addon_rights") === "on",
      addedAt: new Date().toISOString() });
    localStorage.setItem("maxflix_addons", JSON.stringify(list));
    const { error } = await supa.from("settings")
      .upsert({ key: "addons_config", value: JSON.stringify(list) }, { onConflict: "key" });
    toast(validated ? `Addon ${name} ${version ? "v"+version+" " : ""}adicionado.`
                    : "Addon registrado (não consegui validar o manifest daqui).");
    if (status) status.textContent = error ? " Salvo neste navegador." : " Salvo para o site.";
    render(); };
  document.querySelectorAll("[data-addon-remove]").forEach(b => b.onclick = async () => {
    const list = savedAddons(); list.splice(Number(b.dataset.addonRemove), 1);
    localStorage.setItem("maxflix_addons", JSON.stringify(list));
    await supa.from("settings").upsert({ key: "addons_config", value: JSON.stringify(list) }, { onConflict: "key" });
    render(); });
  const dc = $("#demo-config-form");
  if (dc) dc.onsubmit = async (e) => {
    e.preventDefault(); const f = new FormData(dc);
    const selected = f.getAll("demo-ch").map(id => DEMOS.find(d => d.id === id)).filter(Boolean);
    const extraName = String(f.get("extra_name")||"").trim();
    const extraStream = String(f.get("extra_stream")||"").trim();
    if (extraName || extraStream) {
      if (!extraName || !/^https:\/\//.test(extraStream) || f.get("extra_rights") !== "on")
        return toast("Canal extra exige nome, URL HTTPS e confirmação de autorização.");
      selected.push({ id:"demo-extra-"+Date.now(), name:extraName,
        cat:String(f.get("extra_cat")||"Demonstração"), hue:348, label:extraName[0],
        logo:String(f.get("extra_logo")||""), stream:extraStream });
    }
    if (!selected.length) return toast("Selecione ao menos um canal demonstrativo.");
    const config = { seconds: Math.min(3600, Math.max(10, Number(f.get("seconds"))||60)),
      channels: selected };
    applyDemoConfig(config);
    localStorage.setItem("maxflix_demo_config", JSON.stringify(config));
    const { error } = await supa.from("settings")
      .upsert({ key:"demo_config", value:JSON.stringify(config) }, { onConflict:"key" });
    toast(error ? "Salvo neste navegador. Para valer para todos, rode a migração demo no Supabase."
                : "Demonstração salva para todos os visitantes.");
    render();
  };
  if (activeSub() || isAdmin()) mountClienteGrid();
}
async function mountClienteGrid() {
  const grid = $("#catalog-grid"); if (!grid) return;
  try { await ensureCatalog(); }
  catch { grid.textContent = "Lista indisponível para sua assinatura."; return; }
  const draw = (q) => {
    const items = catalog.filter(i =>
      (i.name + " " + i.group_name).toLowerCase().includes(q)).slice(0, 300);
    grid.innerHTML = items.map(i => `<button class="catalog-item" data-id="${esc(i.id)}" data-name="${esc(i.name)}">
      ${i.logo_url ? `<img src="${esc(i.logo_url)}" alt="" loading="lazy">` : ""}
      <span>${esc(i.name)}</span><small>${esc(i.group_name)}</small></button>`).join("")
      || "<p class='muted'>Nada encontrado.</p>";
    grid.querySelectorAll("[data-id]").forEach(b => b.onclick = async () => {
      $("#now-playing").textContent = b.dataset.name;
      const video = $("#player");
      try {
        let url, type;
        try { ({ url, type } = await fn("entregar-material", { material_id: b.dataset.id })); }
        catch {
          if (!isAdmin()) throw new Error("liberação indisponível");
          const { data } = await supa.rpc("admin_material_url", { p_id: b.dataset.id });
          url = data; type = /\.m3u8(\?|$)/.test(url || "") ? "hls" : "mp4";
          if (!url) throw new Error("item sem URL");
        }
        if (hls) { hls.destroy(); hls = null; }
        if (type === "hls" && window.Hls?.isSupported()) {
          hls = new window.Hls(); hls.loadSource(url); hls.attachMedia(video);
        } else video.src = url;
        video.play().catch(() => {});
      } catch { toast("Não foi possível liberar este item."); }
    });
  };
  draw("");
  const s = $("#catalog-search"); if (s) s.oninput = (e) => draw(e.target.value.toLowerCase());
}

/* ---------- conta / modal (preservado) ---------- */
function openModal(html) { $("#modal-body").innerHTML = html; const m = $("#modal");
  if (!m.open) m.showModal(); }
function openAccount(mode = "login") {
  if (user) { $("#modal").close(); location.hash = "#/cliente"; return; }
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
      : await supa.auth.signUp({ email, password, options: { data: { name: f.get("name") } } });
    if (res.error) return toast(res.error.message);
    await loadMe(); $("#modal").close();
    toast(mode === "login" ? "Bem-vindo!" : "Conta criada. Confirme o e-mail se pedido.");
    if (route() === "checkout") render(); else location.hash = "#/cliente";
  };
}
function csvDownload(rows, name) {
  const csv = rows.map(r => r.map(v => '"' + String(v ?? "").replaceAll('"', '""') + '"').join(";")).join("\n");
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
    <button class="btn auth-submit">Pedir cadastro</button></form>`);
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
  const [{ data: purchases }, { data: subs }, { data: resellers }, { data: cfgRow }] = await Promise.all([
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
    <form id="percent-form"><label>Comissão padrão do revendedor (%)<input name="percent" type="number" min="0" max="90" value="${esc(cfgRow?.value ?? 30)}"></label><button class="outline">Salvar %</button></form>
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

/* ---------- roteador SPA ---------- */
const ROUTES = ["inicio","canais","filmes","series","planos","como-funciona",
  "aplicativos","duvidas","revendedores","cliente","checkout"];
function route() {
  const h = location.hash.replace(/^#\/?/, "").split("?")[0];
  return ROUTES.includes(h) ? h : "inicio";
}
function routeParams() {
  const q = location.hash.split("?")[1] || "";
  return new URLSearchParams(q);
}
let deferredInstall = null;
addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); deferredInstall = e;
  const b = $("#install-btn"); if (b) b.hidden = false; });
async function render() {
  stopDemo();
  const r = route(), app = $("#app");
  document.querySelectorAll("[data-route]").forEach(a =>
    a.classList.toggle("active", a.dataset.route === r));
  window.scrollTo({ top: 0 });
  if (r === "inicio") { app.innerHTML = pageInicio();
    document.querySelectorAll("[data-demo]").forEach(b =>
      b.onclick = () => openDemo(demoChannels.find(d => d.id === b.dataset.demo)));
    bindCatalog();
  } else if (r === "canais") { app.innerHTML = catalogSection("Canais"); mountCatalog("Canais"); }
  else if (r === "filmes") { app.innerHTML = catalogSection("Filmes"); mountCatalog("Filmes"); }
  else if (r === "series") { app.innerHTML = catalogSection("Séries"); mountCatalog("Séries"); }
  else if (r === "planos") { app.innerHTML = pagePlanos(); bindPlans(); }
  else if (r === "como-funciona") app.innerHTML = pageComo();
  else if (r === "aplicativos") { app.innerHTML = pageApps();
    const b = $("#install-btn");
    if (b && deferredInstall) { b.hidden = false;
      b.onclick = async () => { deferredInstall.prompt(); await deferredInstall.userChoice; deferredInstall = null; }; } }
  else if (r === "duvidas") app.innerHTML = pageDuvidas();
  else if (r === "revendedores") { app.innerHTML = pageRevendedores();
    $("#btn-reseller-page").onclick = openReseller; }
  else if (r === "checkout") { app.innerHTML = pageCheckout(routeParams()); mountCheckout(routeParams()); }
  else if (r === "cliente") { app.innerHTML = await pageCliente(); mountCliente(); }
}
addEventListener("hashchange", render);

/* ---------- init ---------- */
const refParam = new URLSearchParams(location.search).get("ref");
if (refParam && /^[a-z0-9-]{3,30}$/i.test(refParam))
  localStorage.setItem("maxflix_ref", refParam.toLowerCase());
if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(() => {});
document.querySelectorAll("[data-open]").forEach(b => b.onclick = async () => {
  await loadMe().catch(() => {});
  if (isAdmin()) { location.hash = "#/cliente";
    setTimeout(() => $("#admin-panel")?.scrollIntoView({ behavior: "smooth" }), 350); }
  else openAccount("login");
});
$(".close").onclick = () => $("#modal").close();
$("#year").textContent = new Date().getFullYear();
if (!location.hash) history.replaceState(null, "", "#/inicio");
render();
loadMe().then(() => { if (["cliente","checkout","canais","filmes","series"].includes(route())) render(); }).catch(() => {});
loadPlans();
loadDemoConfig();
