"use strict";
/* Salão Agenda — frontend (sem dependências, funciona offline após publicado) */
const $ = (s, r) => (r || document).querySelector(s);
const $$ = (s, r) => Array.from((r || document).querySelectorAll(s));
const appEl = () => $("#app");

const esc = (v) => String(v == null ? "" : v).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const money = (cents) => (Number(cents || 0) / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const reaisToCents = (v) => Math.round(parseFloat(String(v || "0").replace(/\./g, "").replace(",", ".")) * 100) || 0;
const centsToInput = (c) => (Number(c || 0) / 100).toFixed(2).replace(".", ",");
const minToHHMM = (m) => { m = Number(m || 0); return String(Math.floor(m / 60)).padStart(2, "0") + ":" + String(m % 60).padStart(2, "0"); };
const hhmmToMin = (s) => { if (!s) return null; const p = String(s).split(":"); return Number(p[0]) * 60 + Number(p[1] || 0); };
const pad = (n) => String(n).padStart(2, "0");
const isoOf = (d) => d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate());
const todayISO = () => isoOf(new Date());
const addDaysISO = (iso, n) => { const d = new Date(iso + "T12:00:00"); d.setDate(d.getDate() + n); return isoOf(d); };
const fmtDate = (iso) => { if (!iso) return "—"; const d = new Date(String(iso).slice(0, 10) + "T12:00:00"); return isNaN(d) ? String(iso) : d.toLocaleDateString("pt-BR"); };
const fmtDateLong = (iso) => { if (!iso) return "—"; const d = new Date(String(iso).slice(0, 10) + "T12:00:00"); return isNaN(d) ? String(iso) : d.toLocaleDateString("pt-BR", { weekday: "long", day: "numeric", month: "long" }); };
const fmtWeekday = (iso) => { const d = new Date(String(iso).slice(0, 10) + "T12:00:00"); return isNaN(d) ? "" : d.toLocaleDateString("pt-BR", { weekday: "short" }).replace(".", ""); };
const initials = (name) => String(name || "?").trim().split(/\s+/).slice(0, 2).map((w) => w[0]).join("").toUpperCase() || "?";
const digits = (v) => String(v || "").replace(/\D/g, "");
const waLink = (phone, text) => { let d = digits(phone); if (!d) return ""; if (d.length <= 11) d = "55" + d; return "https://wa.me/" + d + (text ? "?text=" + encodeURIComponent(text) : ""); };
const slugify = (s) => String(s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");

const STATUS = {
  agendado: { label: "Agendado", cls: "info" }, confirmado: { label: "Confirmado", cls: "ok" },
  chegou: { label: "Chegou", cls: "warn" }, em_atendimento: { label: "Em atendimento", cls: "rose" },
  concluido: { label: "Concluído", cls: "ok" }, cancelado: { label: "Cancelado", cls: "bad" },
  faltou: { label: "Faltou", cls: "bad" },
};
const statusBadge = (s) => { const st = STATUS[s] || { label: s || "—", cls: "" }; return '<span class="badge ' + st.cls + '">' + esc(st.label) + "</span>"; };
const DAY_NAMES = ["Domingo", "Segunda", "Terça", "Quarta", "Quinta", "Sexta", "Sábado"];
const METHODS = { pix: "Pix", cartao: "Cartão", dinheiro: "Dinheiro", outro: "Outro" };
const KINDS = { pagamento: "Pagamento", sinal: "Sinal/entrada" };
const MSG_TYPES = { confirmacao: "Confirmação", lembrete: "Lembrete", remarcacao: "Remarcação", aniversario: "Aniversário", retorno: "Retorno" };

const state = {
  user: null, salon: null, tab: "inicio",
  services: [], professionals: [], clients: [],
  agenda: { view: "dia", date: todayISO(), professionalId: "" },
  finance: { from: isoOf(new Date(new Date().getFullYear(), new Date().getMonth(), 1)), to: todayISO() },
  clientSearch: "",
  pub: null,
};
const role = () => String((state.user && state.user.role) || "owner").toLowerCase();
const isOwner = () => ["owner", "admin", "dono", "proprietario", "proprietário", "gerente"].includes(role());
const canFinance = () => isOwner();
const canSettings = () => isOwner();

/* ---------------- API ---------------- */
class ApiError extends Error { constructor(msg, status) { super(msg); this.status = status; } }
async function api(path, opts) {
  opts = opts || {};
  const init = { method: opts.method || "GET", credentials: "same-origin", headers: {} };
  if (opts.body !== undefined) { init.headers["Content-Type"] = "application/json"; init.body = JSON.stringify(opts.body); }
  let res;
  try { res = await fetch(path, init); }
  catch (e) { throw new ApiError("Sem conexão com o servidor. Verifique sua internet e tente de novo.", 0); }
  const text = await res.text();
  let data = null;
  if (text) { try { data = JSON.parse(text); } catch (e) { data = { message: text }; } }
  if (!res.ok) {
    const msg = (data && (data.error || data.message)) || ("Erro " + res.status + ". Tente novamente.");
    if (res.status === 401 && state.user && !opts.noAuthRedirect) {
      state.user = null; state.salon = null;
      toast("Sua sessão expirou. Entre novamente.", "err");
      renderAuth("login");
    }
    throw new ApiError(typeof msg === "string" ? msg : "Algo deu errado. Tente novamente.", res.status);
  }
  return data || {};
}
const pickList = (data, keys) => {
  if (Array.isArray(data)) return data;
  if (!data) return [];
  for (const k of keys) if (Array.isArray(data[k])) return data[k];
  if (Array.isArray(data.items)) return data.items;
  if (Array.isArray(data.results)) return data.results;
  return [];
};
const errToast = (e) => toast(e && e.message ? e.message : "Algo deu errado.", "err");

function toast(msg, kind) {
  const root = $("#toast-root"); if (!root) return;
  const el = document.createElement("div");
  el.className = "toast" + (kind ? " " + kind : ""); el.textContent = msg;
  root.appendChild(el);
  setTimeout(() => { el.remove(); }, kind === "err" ? 6500 : 4200);
}
async function copyText(text, okMsg) {
  try { await navigator.clipboard.writeText(text); toast(okMsg || "Copiado!", "ok"); }
  catch (e) {
    const ta = document.createElement("textarea"); ta.value = text; document.body.appendChild(ta);
    ta.select(); try { document.execCommand("copy"); toast(okMsg || "Copiado!", "ok"); } catch (e2) { toast("Não consegui copiar. Copie manualmente.", "err"); }
    ta.remove();
  }
}

/* ---------------- Modal ---------------- */
let modalOnClose = null;
function openModal(title, bodyHtml, onClose) {
  modalOnClose = onClose || null;
  $("#modal-root").innerHTML =
    '<div class="modal-back" data-action="modal-back"><div class="modal" role="dialog" aria-modal="true" aria-label="' + esc(title) + '">' +
    '<div class="modal-head"><h2>' + esc(title) + '</h2><button class="icon-btn" data-action="modal-close" aria-label="Fechar">✕</button></div>' +
    bodyHtml + "</div></div>";
  const first = $(".modal input,.modal select,.modal textarea,.modal button:not(.icon-btn)");
  if (first) setTimeout(() => first.focus(), 30);
}
function closeModal() { $("#modal-root").innerHTML = ""; if (modalOnClose) { const f = modalOnClose; modalOnClose = null; f(); } }
function confirmModal(title, text, confirmLabel, onConfirm, danger) {
  openModal(title, "<p>" + esc(text) + '</p><div class="row mt" style="justify-content:flex-end">' +
    '<button class="btn" data-action="modal-close">Voltar</button>' +
    '<button class="btn ' + (danger ? "btn-danger" : "btn-primary") + '" id="confirm-yes">' + esc(confirmLabel) + "</button></div>");
  $("#confirm-yes").addEventListener("click", async () => { closeModal(); try { await onConfirm(); } catch (e) { errToast(e); } });
}
const loadingHtml = (msg) => '<div class="empty"><span class="spinner" aria-hidden="true"></span><p>' + esc(msg || "Carregando…") + "</p></div>";
const emptyHtml = (icon, title, sub) => '<div class="card empty"><span class="big" aria-hidden="true">' + icon + "</span><strong>" + esc(title) + "</strong>" + (sub ? "<p class=\"small\">" + esc(sub) + "</p>" : "") + "</div>";
const field = (label, inner, hint) => '<div class="field"><label>' + esc(label) + "</label>" + inner + (hint ? '<span class="hint">' + esc(hint) + "</span>" : "") + "</div>";
const input = (name, attrs) => '<input class="input" name="' + name + '" ' + (attrs || "") + ">";
function formData(form) { const o = {}; new FormData(form).forEach((v, k) => { o[k] = typeof v === "string" ? v.trim() : v; }); return o; }
function setBusy(form, busy) { $$("button", form).forEach((b) => { b.disabled = busy; }); }

/* ---------------- Boot / roteamento ---------------- */
function publicSlug() {
  const m = location.pathname.match(/\/agendar\/([^/?#]+)/);
  if (m) return decodeURIComponent(m[1]);
  const q = new URLSearchParams(location.search).get("salao");
  return q || null;
}
async function boot() {
  const slug = publicSlug();
  if (slug) { renderPublic(slug); return; }
  try {
    const me = await api("/api/me", { noAuthRedirect: true });
    state.user = me.user; state.salon = me.salon;
    renderApp();
  } catch (e) { renderAuth("login"); }
}

/* ---------------- Autenticação ---------------- */
function renderAuth(mode, extra) {
  mode = mode || "login";
  const titles = {
    login: ["Bem-vinda de volta", "Entre para ver a agenda do seu salão."],
    register: ["Crie seu salão", "Em menos de um minuto sua agenda está no ar."],
    invite: ["Tenho um convite", "Use o código que o salão te enviou."],
    recovery: ["Esqueci minha senha", "Use um dos seus códigos de recuperação."],
  };
  const t = titles[mode] || titles.login;
  let body = "";
  if (mode === "login") {
    body = '<form id="form-login">' +
      field("E-mail", input("email", 'type="email" required autocomplete="email" placeholder="voce@exemplo.com"')) +
      field("Senha", input("password", 'type="password" required autocomplete="current-password" placeholder="Sua senha"')) +
      '<button class="btn btn-primary btn-block" type="submit">Entrar</button>' +
      '<div class="auth-links"><button type="button" class="linkbtn" data-action="auth" data-mode="recovery">Esqueci minha senha</button>' +
      '<button type="button" class="linkbtn" data-action="auth" data-mode="invite">Tenho um convite</button></div></form>';
  } else if (mode === "register") {
    body = '<form id="form-register">' +
      field("Nome do salão", input("salonName", 'required maxlength="80" placeholder="Ex.: Studio Bella" id="reg-salon"')) +
      field("Endereço do link de agendamento", input("slug", 'maxlength="50" placeholder="studio-bella" id="reg-slug" autocomplete="off"'), "Suas clientes agendarão em /agendar/seu-link. Deixe em branco para gerar do nome.") +
      field("Seu nome", input("name", 'required maxlength="80" autocomplete="name" placeholder="Seu nome"')) +
      field("E-mail", input("email", 'type="email" required autocomplete="email" placeholder="voce@exemplo.com"')) +
      field("Senha", input("password", 'type="password" required minlength="6" autocomplete="new-password" placeholder="Mínimo de 6 caracteres"')) +
      '<button class="btn btn-rose btn-block" type="submit">Criar salão grátis</button></form>';
  } else if (mode === "invite") {
    body = '<form id="form-invite">' +
      field("Código do convite", input("code", 'required autocomplete="off" placeholder="Código recebido do salão" style="text-transform:uppercase"')) +
      field("Seu nome", input("name", 'required maxlength="80" autocomplete="name"')) +
      field("E-mail", input("email", 'type="email" required autocomplete="email"')) +
      field("Crie uma senha", input("password", 'type="password" required minlength="6" autocomplete="new-password"')) +
      '<button class="btn btn-primary btn-block" type="submit">Entrar para o salão</button>' +
      '<div class="auth-links"><button type="button" class="linkbtn" data-action="auth" data-mode="login">← Voltar para entrar</button></div></form>';
  } else if (mode === "recovery") {
    body = '<form id="form-recovery">' +
      field("E-mail", input("email", 'type="email" required autocomplete="email"')) +
      field("Código de recuperação", input("code", 'required autocomplete="off" placeholder="Um dos códigos guardados" style="text-transform:uppercase"')) +
      field("Nova senha", input("newPassword", 'type="password" required minlength="6" autocomplete="new-password"')) +
      '<button class="btn btn-primary btn-block" type="submit">Redefinir senha</button>' +
      '<div class="auth-links"><button type="button" class="linkbtn" data-action="auth" data-mode="login">← Voltar para entrar</button></div></form>';
  }
  appEl().innerHTML =
    '<main class="auth-wrap" id="conteudo"><section class="auth-card">' +
    '<div class="auth-head"><div class="logo-mark" aria-hidden="true">S</div><h1 style="font-size:30px">' + esc(t[0]) + "</h1><p>" + esc(t[1]) + "</p></div>" +
    (mode === "login" || mode === "register"
      ? '<div class="auth-tabs" role="group" aria-label="Entrar ou criar salão">' +
        '<button data-action="auth" data-mode="login" aria-pressed="' + (mode === "login") + '">Entrar</button>' +
        '<button data-action="auth" data-mode="register" aria-pressed="' + (mode === "register") + '">Criar salão</button></div>' : "") +
    (extra ? '<div class="alert ok">' + esc(extra) + "</div>" : "") + body +
    '<p class="small muted" style="text-align:center;margin:18px 0 0">Salão Agenda · agenda, clientes e financeiro do seu salão</p>' +
    "</section></main>";
  const salonInput = $("#reg-salon"), slugInput = $("#reg-slug");
  if (salonInput && slugInput) salonInput.addEventListener("input", () => { if (!slugInput.dataset.touched) slugInput.value = slugify(salonInput.value); });
  if (slugInput) slugInput.addEventListener("input", () => { slugInput.dataset.touched = "1"; slugInput.value = slugify(slugInput.value); });
}

function showRecoveryCodes(codes, then) {
  codes = codes || [];
  openModal("Guarde seus códigos de recuperação",
    '<div class="alert warn"><strong>Estes códigos aparecem uma única vez.</strong> Guarde em lugar seguro (print, papel ou gerenciador de senhas). Se esquecer a senha, é com um deles que você volta a entrar. Cada código só funciona uma vez.</div>' +
    '<div class="codes">' + codes.map((c) => "<code>" + esc(c) + "</code>").join("") + "</div>" +
    '<div class="row"><button class="btn" id="codes-copy">Copiar códigos</button>' +
    '<button class="btn" id="codes-download">Baixar arquivo</button>' +
    '<span class="grow"></span><button class="btn btn-primary" id="codes-ok">Já guardei</button></div>');
  $("#codes-copy").addEventListener("click", () => copyText(codes.join("\n"), "Códigos copiados!"));
  $("#codes-download").addEventListener("click", () => {
    const blob = new Blob(["Salão Agenda — códigos de recuperação\nGuarde em lugar seguro. Cada código só funciona uma vez.\n\n" + codes.join("\n") + "\n"], { type: "text/plain;charset=utf-8" });
    const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = "salao-agenda-codigos-recuperacao.txt"; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  });
  $("#codes-ok").addEventListener("click", () => { closeModal(); if (then) then(); });
}

async function afterAuth(data) {
  state.user = data.user; state.salon = data.salon;
  if (!state.user) { const me = await api("/api/me"); state.user = me.user; state.salon = me.salon; }
  state.tab = "inicio";
  renderApp();
}

/* ---------------- Shell do app logado ---------------- */
const TABS = [
  { id: "inicio", label: "Início", icon: "⌂" },
  { id: "agenda", label: "Agenda", icon: "▦" },
  { id: "clientes", label: "Clientes", icon: "♡" },
  { id: "servicos", label: "Serviços", icon: "✂" },
  { id: "profissionais", label: "Equipe", icon: "✿" },
  { id: "financeiro", label: "Financeiro", icon: "R$", finance: true },
  { id: "mensagens", label: "Mensagens", icon: "✉" },
  { id: "config", label: "Ajustes", icon: "⚙", settings: true },
];
const visibleTabs = () => TABS.filter((t) => (!t.finance || canFinance()) && (!t.settings || canSettings()));

function renderApp() {
  if (!visibleTabs().some((t) => t.id === state.tab)) state.tab = "inicio";
  const salonName = (state.salon && state.salon.name) || "Meu salão";
  const navBtn = (t) => '<button data-action="tab" data-tab="' + t.id + '" aria-current="' + (state.tab === t.id ? "page" : "false") + '"><span class="ic" aria-hidden="true">' + t.icon + "</span>" + esc(t.label) + "</button>";
  appEl().innerHTML =
    '<div class="shell">' +
    '<aside class="side"><div class="brand"><div class="logo-mark sm" aria-hidden="true">S</div><div><b>Salão Agenda</b><span>' + esc(salonName) + "</span></div></div>" +
    "<nav aria-label=\"Navegação principal\">" + visibleTabs().map(navBtn).join("") + "</nav>" +
    '<div class="spacer"></div><div class="who">' + esc((state.user && state.user.name) || "") + "<br>" + esc((state.user && state.user.email) || "") +
    '<br><button class="btn btn-sm mt" data-action="logout">Sair</button></div></aside>' +
    '<main class="main" id="conteudo">' +
    '<div class="topbar"><div class="logo-mark sm" aria-hidden="true">S</div><div class="grow"><div class="salon-name">' + esc(salonName) + '</div><div class="user-line">' + esc((state.user && state.user.name) || "") + "</div></div>" +
    '<button class="btn btn-sm" data-action="logout">Sair</button></div>' +
    '<div id="page">' + loadingHtml() + "</div></main>" +
    '<nav class="bottom-nav" aria-label="Navegação principal">' + visibleTabs().map(navBtn).join("") + "</nav></div>";
  renderPage();
}
async function loadCatalog(force) {
  if (!force && state.services.length && state.professionals.length) return;
  const [s, p, c] = await Promise.all([
    api("/api/services"), api("/api/professionals"), api("/api/clients"),
  ]);
  state.services = pickList(s, ["services"]);
  state.professionals = pickList(p, ["professionals"]);
  state.clients = pickList(c, ["clients"]);
}
const serviceById = (id) => state.services.find((s) => String(s.id) === String(id));
const profById = (id) => state.professionals.find((p) => String(p.id) === String(id));
const clientById = (id) => state.clients.find((c) => String(c.id) === String(id));

async function renderPage() {
  const page = $("#page"); if (!page) return;
  page.innerHTML = loadingHtml();
  try {
    if (state.tab === "inicio") await pageDashboard(page);
    else if (state.tab === "agenda") await pageAgenda(page);
    else if (state.tab === "clientes") await pageClients(page);
    else if (state.tab === "servicos") await pageServices(page);
    else if (state.tab === "profissionais") await pageProfessionals(page);
    else if (state.tab === "financeiro") await pageFinance(page);
    else if (state.tab === "mensagens") { const preset = state.msgPreset; state.msgPreset = null; await pageMessages(page, preset); }
    else if (state.tab === "config") await pageSettings(page);
  } catch (e) {
    if (e.status !== 401) { page.innerHTML = '<div class="alert bad">' + esc(e.message) + '</div><button class="btn" data-action="retry">Tentar de novo</button>'; }
  }
}
const pageHead = (title, sub, actionHtml) =>
  '<div class="page-head"><div><h1>' + esc(title) + "</h1>" + (sub ? "<p>" + esc(sub) + "</p>" : "") + "</div>" + (actionHtml || "") + "</div>";

/* ---------------- Agendamentos (componentes) ---------------- */
function apptItem(a, opts) {
  opts = opts || {};
  const color = a.professionalColor || (profById(a.professionalId) || {}).color || "#c97b84";
  const when = (opts.showDate ? fmtDate(a.date) + " · " : "") + minToHHMM(a.startMin) + "–" + minToHHMM(a.endMin != null ? a.endMin : a.startMin);
  const actions = opts.readonly ? "" :
    '<div class="row mt">' +
    (a.status === "agendado" ? '<button class="btn btn-sm" data-action="appt-status" data-id="' + a.id + '" data-status="confirmado">Confirmar</button>' : "") +
    (a.status === "confirmado" || a.status === "agendado" ? '<button class="btn btn-sm" data-action="appt-status" data-id="' + a.id + '" data-status="chegou">Chegou</button>' : "") +
    (a.status === "chegou" ? '<button class="btn btn-sm btn-rose" data-action="appt-status" data-id="' + a.id + '" data-status="em_atendimento">Iniciar</button>' : "") +
    (a.status === "em_atendimento" ? '<button class="btn btn-sm btn-gold" data-action="appt-status" data-id="' + a.id + '" data-status="concluido">Concluir</button>' : "") +
    (a.status === "concluido" && canFinance() ? '<button class="btn btn-sm btn-gold" data-action="pay" data-id="' + a.id + '">Registrar pagamento</button>' : "") +
    '<button class="btn btn-sm" data-action="appt-edit" data-id="' + a.id + '">Editar</button>' +
    '<button class="btn btn-sm" data-action="appt-menu" data-id="' + a.id + '">Mais…</button></div>';
  return '<article class="item"><div class="appt-time">' + minToHHMM(a.startMin) + "<small>até " + minToHHMM(a.endMin != null ? a.endMin : a.startMin) + "</small></div>" +
    '<div class="main"><div class="title">' + esc(a.clientName || (clientById(a.clientId) || {}).name || "Cliente") + " " + statusBadge(a.status) + (a.fitIn ? ' <span class="badge warn">Encaixe</span>' : "") + "</div>" +
    '<div class="meta">' + esc(a.serviceName || (serviceById(a.serviceId) || {}).name || "Serviço") + " · " +
    '<span class="dot" style="background:' + esc(color) + '"></span> ' + esc(a.professionalName || (profById(a.professionalId) || {}).name || "Profissional") +
    (opts.showDate ? " · " + esc(fmtDate(a.date)) : "") +
    (a.priceCents != null ? " · " + money(a.priceCents) : "") +
    (a.notes ? "<br>" + esc(a.notes) : "") + "</div>" + actions + "</div></article>";
}
async function fetchAppointments(from, to, professionalId) {
  const q = new URLSearchParams({ from, to });
  if (professionalId) q.set("professionalId", professionalId);
  const data = await api("/api/appointments?" + q.toString());
  return pickList(data, ["appointments"]).sort((x, y) => (x.date + pad(x.startMin)).localeCompare(y.date + pad(y.startMin)));
}
let apptCache = {};
const cacheAppts = (list) => { list.forEach((a) => { apptCache[a.id] = a; }); return list; };

/* ---------------- Início / dashboard ---------------- */
async function pageDashboard(page) {
  await loadCatalog();
  const date = todayISO();
  const d = await api("/api/dashboard?date=" + date);
  const today = cacheAppts(pickList(d.today || d.appointmentsToday || d.appointments, ["appointments"]));
  const upcoming = cacheAppts(pickList(d.upcoming || d.next || d.proximos, ["appointments"]));
  const revenue = d.revenueCents != null ? d.revenueCents : (d.faturamentoCents != null ? d.faturamentoCents : (d.revenue && d.revenue.todayCents));
  const occupancy = d.occupancyPct != null ? d.occupancyPct : d.occupancy;
  const noShows = d.noShows != null ? d.noShows : (d.faltas != null ? d.faltas : d.noShowCount);
  const top = pickList(d.topServices || d.topServicos, ["services"]);
  const birthdays = pickList(d.birthdays || d.aniversarios, ["clients"]);
  const returns = pickList(d.returns || d.retornos || d.dueReturns, ["clients"]);
  const maxTop = Math.max(1, ...top.map((s) => Number(s.count || s.total || 0)));
  page.innerHTML =
    pageHead("Olá, " + String((state.user && state.user.name) || "").split(" ")[0] + " ✿", fmtDateLong(date),
      '<button class="btn btn-rose" data-action="appt-new">+ Novo agendamento</button>') +
    '<div class="kpi-grid mb">' +
    '<div class="kpi"><div class="label">Agendamentos hoje</div><div class="value">' + (d.todayCount != null ? d.todayCount : today.length) + '</div><div class="sub">' + today.filter((a) => a.status === "concluido").length + " concluídos</div></div>" +
    (canFinance() && revenue != null ? '<div class="kpi"><div class="label">Faturamento</div><div class="value">' + money(revenue) + '</div><div class="sub">' + esc(d.revenueLabel || "no período") + "</div></div>" : "") +
    (occupancy != null ? '<div class="kpi"><div class="label">Ocupação</div><div class="value">' + Math.round(Number(occupancy)) + '%</div><div class="progress mt"><i style="width:' + Math.min(100, Number(occupancy)) + '%"></i></div></div>' : "") +
    (noShows != null ? '<div class="kpi"><div class="label">Faltas</div><div class="value">' + noShows + '</div><div class="sub">no período</div></div>' : "") +
    "</div>" +
    '<div class="two-col"><div>' +
    '<section class="section"><h2>Hoje</h2>' + (today.length ? '<div class="list">' + today.map((a) => apptItem(a)).join("") + "</div>" : emptyHtml("✿", "Nenhum agendamento hoje", "Que tal compartilhar seu link de agendamento?")) + "</section>" +
    '<section class="section"><h2>Próximos</h2>' + (upcoming.length ? '<div class="list">' + upcoming.slice(0, 8).map((a) => apptItem(a, { showDate: true })).join("") + "</div>" : emptyHtml("▦", "Nada por vir ainda", "")) + "</section></div>" +
    "<div>" +
    (top.length ? '<section class="section card"><h3>Serviços mais procurados</h3>' + top.slice(0, 5).map((s) =>
      '<div class="bar-row"><span>' + esc(s.name || s.serviceName || "Serviço") + '</span><span class="progress"><i style="width:' + Math.round(100 * Number(s.count || s.total || 0) / maxTop) + '%"></i></span><strong>' + (s.count || s.total || 0) + "</strong></div>").join("") + "</section>" : "") +
    (birthdays.length ? '<section class="section card"><h3>🎂 Aniversários</h3><div class="list">' + birthdays.map((c) =>
      '<div class="row between"><span><strong>' + esc(c.name) + '</strong><br><span class="small muted">' + esc(c.birthday ? fmtDate(c.birthday) : "") + '</span></span><button class="btn btn-sm" data-action="msg-client" data-id="' + c.id + '" data-type="aniversario">Mensagem</button></div>').join("") + "</div></section>" : "") +
    (returns.length ? '<section class="section card"><h3>Hora de retornar</h3><p class="small muted">Clientes que não vêm há um tempo.</p><div class="list">' + returns.map((c) =>
      '<div class="row between"><span><strong>' + esc(c.name) + '</strong>' + (c.lastVisit ? '<br><span class="small muted">Última visita: ' + esc(fmtDate(c.lastVisit)) + "</span>" : "") + '</span><button class="btn btn-sm" data-action="msg-client" data-id="' + c.id + '" data-type="retorno">Chamar de volta</button></div>').join("") + "</div></section>" : "") +
    (!state.services.length || !state.professionals.length
      ? '<section class="section"><div class="alert info"><strong>Primeiros passos:</strong> cadastre seus serviços e sua equipe para começar a agendar.' +
        '<div class="row mt"><button class="btn btn-sm btn-primary" data-action="tab" data-tab="servicos">Cadastrar serviços</button>' +
        '<button class="btn btn-sm" data-action="tab" data-tab="profissionais">Cadastrar equipe</button>' +
        (canSettings() ? '<button class="btn btn-sm" data-action="seed">Usar dados de demonstração</button>' : "") + "</div></div></section>" : "") +
    "</div></div>";
}

/* ---------------- Agenda ---------------- */
async function pageAgenda(page) {
  await loadCatalog();
  const a = state.agenda;
  const from = a.view === "dia" ? a.date : a.view === "semana" ? addDaysISO(a.date, -new Date(a.date + "T12:00:00").getDay()) : a.date;
  const to = a.view === "dia" ? a.date : a.view === "semana" ? addDaysISO(from, 6) : addDaysISO(a.date, 30);
  const [appts, blocksData] = await Promise.all([
    fetchAppointments(from, to, a.professionalId),
    api("/api/blocks?from=" + from + "&to=" + to).catch(() => []),
  ]);
  cacheAppts(appts);
  const blocks = pickList(blocksData, ["blocks"]);
  const visible = appts.filter((x) => x.status !== "cancelado");
  let body = "";
  if (a.view === "semana") {
    body = '<div class="week-grid">' + Array.from({ length: 7 }, (_, i) => {
      const day = addDaysISO(from, i);
      const dayAppts = visible.filter((x) => x.date === day);
      return '<div class="week-day' + (day === todayISO() ? " today" : "") + '"><h4>' + fmtWeekday(day) + " " + day.slice(8) + "/" + day.slice(5, 7) + "</h4>" +
        (dayAppts.length ? dayAppts.map((x) => '<button class="week-appt" style="border-left-color:' + esc(x.professionalColor || "#c97b84") + '" data-action="appt-edit" data-id="' + x.id + '"><strong>' + minToHHMM(x.startMin) + "</strong> " + esc(x.clientName || "") + "<br>" + esc(x.serviceName || "") + "</button>").join("") : '<p class="small muted" style="text-align:center">Livre</p>') + "</div>";
    }).join("") + "</div>";
  } else {
    body = visible.length ? '<div class="list">' + visible.map((x) => apptItem(x, { showDate: a.view === "lista" })).join("") + "</div>"
      : emptyHtml("▦", a.view === "dia" ? "Nenhum agendamento neste dia" : "Nenhum agendamento no período", "Toque em Novo agendamento para marcar.");
  }
  const blocksHtml = blocks.length ? '<section class="section mt"><h3>Bloqueios / folgas</h3><div class="list">' + blocks.map((b) =>
    '<div class="item"><div class="main"><div class="title">' + esc((profById(b.professionalId) || {}).name || b.professionalName || "Profissional") + '</div><div class="meta">' +
    esc(fmtDate(b.date)) + " · " + minToHHMM(b.startMin) + "–" + minToHHMM(b.endMin) + (b.reason ? " · " + esc(b.reason) : "") +
    '</div></div><button class="btn btn-sm btn-danger" data-action="block-delete" data-id="' + b.id + '">Remover</button></div>').join("") + "</div></section>" : "";
  page.innerHTML =
    pageHead("Agenda", a.view === "semana" ? fmtDate(from) + " a " + fmtDate(to) : fmtDateLong(a.date),
      '<div class="row"><button class="btn" data-action="block-new">Bloquear horário</button><button class="btn btn-rose" data-action="appt-new">+ Novo agendamento</button></div>') +
    '<div class="toolbar">' +
    '<div class="seg" role="group" aria-label="Visão da agenda">' +
    ["dia", "semana", "lista"].map((v) => '<button data-action="agenda-view" data-view="' + v + '" aria-pressed="' + (a.view === v) + '">' + v[0].toUpperCase() + v.slice(1) + "</button>").join("") + "</div>" +
    '<button class="btn btn-sm" data-action="agenda-nav" data-days="-1" aria-label="Anterior">←</button>' +
    '<input class="input" type="date" id="agenda-date" value="' + a.date + '" style="max-width:190px" aria-label="Data">' +
    '<button class="btn btn-sm" data-action="agenda-nav" data-days="1" aria-label="Próximo">→</button>' +
    '<button class="btn btn-sm" data-action="agenda-today">Hoje</button>' +
    '<select class="input" id="agenda-prof" aria-label="Filtrar por profissional"><option value="">Toda a equipe</option>' +
    state.professionals.map((p) => '<option value="' + p.id + '"' + (String(a.professionalId) === String(p.id) ? " selected" : "") + ">" + esc(p.name) + "</option>").join("") + "</select></div>" +
    body + blocksHtml;
  $("#agenda-date").addEventListener("change", (e) => { state.agenda.date = e.target.value || todayISO(); renderPage(); });
  $("#agenda-prof").addEventListener("change", (e) => { state.agenda.professionalId = e.target.value; renderPage(); });
}

/* ---------------- Modal de agendamento ---------------- */
async function openAppointmentModal(existing, preset) {
  await loadCatalog();
  const a = existing || {};
  const date = a.date || (preset && preset.date) || state.agenda.date || todayISO();
  const activeServices = state.services.filter((s) => s.active !== false);
  const activeProfs = state.professionals.filter((p) => p.active !== false);
  if (!activeServices.length || !activeProfs.length) {
    openModal("Antes de agendar", '<div class="alert info">Cadastre pelo menos um serviço e uma profissional ativa para criar agendamentos.</div>' +
      '<div class="row"><button class="btn btn-primary" data-action="tab" data-tab="servicos">Serviços</button><button class="btn" data-action="tab" data-tab="profissionais">Equipe</button></div>');
    return;
  }
  openModal(existing ? "Editar agendamento" : "Novo agendamento",
    '<form id="form-appt">' +
    field("Cliente", '<select class="input" name="clientId" id="appt-client"><option value="">— Nova cliente (preencher abaixo) —</option>' +
      state.clients.map((c) => '<option value="' + c.id + '"' + (String(a.clientId) === String(c.id) ? " selected" : "") + ">" + esc(c.name) + (c.whatsapp ? " · " + esc(c.whatsapp) : "") + "</option>").join("") + "</select>") +
    '<div id="appt-new-client" class="grid2 keep">' +
    field("Nome da nova cliente", input("clientName", 'maxlength="80" placeholder="Nome" value="' + esc(a.clientName || "") + '"')) +
    field("WhatsApp", input("clientWhatsapp", 'type="tel" inputmode="tel" placeholder="(92) 99999-9999"')) + "</div>" +
    '<div class="grid2">' +
    field("Serviço", '<select class="input" name="serviceId" id="appt-service" required>' +
      activeServices.map((s) => '<option value="' + s.id + '"' + (String(a.serviceId) === String(s.id) ? " selected" : "") + ">" + esc(s.name) + " · " + s.durationMin + " min · " + money(s.priceCents) + "</option>").join("") + "</select>") +
    field("Profissional", '<select class="input" name="professionalId" id="appt-prof" required>' +
      activeProfs.map((p) => '<option value="' + p.id + '"' + (String(a.professionalId) === String(p.id) ? " selected" : "") + ">" + esc(p.name) + "</option>").join("") + "</select>") + "</div>" +
    field("Data", input("date", 'type="date" required id="appt-date" value="' + date + '"')) +
    '<div class="field"><label>Horários livres</label><div id="appt-slots">' + loadingHtml("Buscando horários…") + "</div>" +
    '<span class="hint">Ou informe um horário manual abaixo (para encaixe, marque a opção).</span></div>' +
    '<div class="grid2 keep">' +
    field("Horário", input("startTime", 'type="time" required id="appt-time" value="' + (a.startMin != null ? minToHHMM(a.startMin) : "") + '"')) +
    '<label class="check" style="align-self:end"><input type="checkbox" name="fitIn" id="appt-fitin"' + (a.fitIn ? " checked" : "") + "> Encaixe (ignorar conflito)</label></div>" +
    field("Observações", '<textarea class="input" name="notes" maxlength="500" placeholder="Ex.: prefere esmalte nude">' + esc(a.notes || "") + "</textarea>") +
    '<div class="row" style="justify-content:flex-end"><button type="button" class="btn" data-action="modal-close">Cancelar</button>' +
    '<button class="btn btn-rose" type="submit">' + (existing ? "Salvar alterações" : "Agendar") + "</button></div></form>");

  const syncNewClient = () => { $("#appt-new-client").style.display = $("#appt-client").value ? "none" : ""; };
  $("#appt-client").addEventListener("change", syncNewClient); syncNewClient();

  let chosenMin = a.startMin != null ? a.startMin : null;
  async function loadSlots() {
    const box = $("#appt-slots"); if (!box) return;
    box.innerHTML = loadingHtml("Buscando horários…");
    try {
      const q = new URLSearchParams({ serviceId: $("#appt-service").value, professionalId: $("#appt-prof").value, date: $("#appt-date").value });
      const data = await api("/api/availability?" + q.toString());
      const slots = pickList(data, ["slots"]);
      if (!slots.length) { box.innerHTML = '<p class="small muted">Nenhum horário livre nesse dia para essa profissional. Tente outra data ou faça um encaixe manual.</p>'; return; }
      box.innerHTML = '<div class="slot-grid">' + slots.map((s) =>
        '<button type="button" class="slot" data-min="' + s.startMin + '" aria-pressed="' + (chosenMin === s.startMin) + '">' + esc(s.label || minToHHMM(s.startMin)) + "</button>").join("") + "</div>";
      $$(".slot", box).forEach((btn) => btn.addEventListener("click", () => {
        chosenMin = Number(btn.dataset.min);
        $("#appt-time").value = minToHHMM(chosenMin);
        $$(".slot", box).forEach((b) => b.setAttribute("aria-pressed", String(Number(b.dataset.min) === chosenMin)));
      }));
    } catch (e) { box.innerHTML = '<p class="small" style="color:var(--bad)">' + esc(e.message) + "</p>"; }
  }
  ["appt-service", "appt-prof", "appt-date"].forEach((id) => $("#" + id).addEventListener("change", loadSlots));
  loadSlots();

  $("#form-appt").addEventListener("submit", async (ev) => {
    ev.preventDefault(); const form = ev.target; setBusy(form, true);
    try {
      const d = formData(form);
      const payload = {
        professionalId: d.professionalId, serviceId: d.serviceId, date: d.date,
        startMin: hhmmToMin(d.startTime), notes: d.notes || "", fitIn: !!$("#appt-fitin").checked,
      };
      if (d.clientId) payload.clientId = d.clientId;
      else { payload.clientName = d.clientName; payload.clientWhatsapp = d.clientWhatsapp; }
      if (payload.startMin == null) throw new Error("Escolha um horário.");
      if (!payload.clientId && !payload.clientName) throw new Error("Escolha uma cliente ou informe o nome da nova cliente.");
      if (existing) await api("/api/appointments/" + existing.id, { method: "PUT", body: payload });
      else await api("/api/appointments", { method: "POST", body: payload });
      closeModal(); toast(existing ? "Agendamento atualizado!" : "Agendamento criado!", "ok");
      await loadCatalog(true); renderPage();
    } catch (e) { errToast(e); setBusy(form, false); }
  });
}

function openApptMenu(a) {
  openModal("Agendamento de " + (a.clientName || "cliente"),
    "<p class=\"muted\">" + esc(a.serviceName || "") + " · " + esc(fmtDate(a.date)) + " às " + minToHHMM(a.startMin) + " " + statusBadge(a.status) + "</p>" +
    '<div class="field"><label>Mudar status</label><div class="chips">' +
    Object.keys(STATUS).map((s) => '<button class="chip" data-action="appt-status" data-id="' + a.id + '" data-status="' + s + '" aria-pressed="' + (a.status === s) + '">' + STATUS[s].label + "</button>").join("") + "</div></div>" +
    '<div class="list mt">' +
    '<button class="btn" data-action="appt-reschedule" data-id="' + a.id + '">Remarcar</button>' +
    '<button class="btn" data-action="appt-edit" data-id="' + a.id + '">Editar</button>' +
    (canFinance() ? '<button class="btn" data-action="pay" data-id="' + a.id + '">Registrar pagamento</button>' : "") +
    '<button class="btn" data-action="msg-appt" data-id="' + a.id + '" data-type="confirmacao">Mensagem de confirmação</button>' +
    '<button class="btn" data-action="msg-appt" data-id="' + a.id + '" data-type="lembrete">Mensagem de lembrete</button>' +
    '<button class="btn btn-danger" data-action="appt-cancel" data-id="' + a.id + '">Cancelar agendamento</button>' +
    '<button class="btn btn-danger" data-action="appt-delete" data-id="' + a.id + '">Excluir definitivamente</button></div>');
}
function openReschedule(a) {
  openModal("Remarcar agendamento",
    '<form id="form-reschedule"><p class="muted">' + esc(a.clientName || "") + " · " + esc(a.serviceName || "") + "</p>" +
    '<div class="grid2 keep">' + field("Nova data", input("date", 'type="date" required id="rs-date" value="' + a.date + '"')) +
    field("Novo horário", input("startTime", 'type="time" required id="rs-time" value="' + minToHHMM(a.startMin) + '"')) + "</div>" +
    '<div class="field"><label>Horários livres</label><div id="rs-slots">' + loadingHtml() + "</div></div>" +
    '<div class="row" style="justify-content:flex-end"><button type="button" class="btn" data-action="modal-close">Voltar</button>' +
    '<button class="btn btn-primary" type="submit">Remarcar</button></div></form>');
  async function loadSlots() {
    const box = $("#rs-slots"); if (!box) return;
    try {
      const q = new URLSearchParams({ serviceId: a.serviceId, professionalId: a.professionalId, date: $("#rs-date").value });
      const slots = pickList(await api("/api/availability?" + q.toString()), ["slots"]);
      box.innerHTML = slots.length ? '<div class="slot-grid">' + slots.map((s) =>
        '<button type="button" class="slot" data-min="' + s.startMin + '">' + esc(s.label || minToHHMM(s.startMin)) + "</button>").join("") + "</div>"
        : '<p class="small muted">Nenhum horário livre nesse dia.</p>';
      $$(".slot", box).forEach((b) => b.addEventListener("click", () => { $("#rs-time").value = minToHHMM(Number(b.dataset.min)); }));
    } catch (e) { box.innerHTML = '<p class="small" style="color:var(--bad)">' + esc(e.message) + "</p>"; }
  }
  $("#rs-date").addEventListener("change", loadSlots); loadSlots();
  $("#form-reschedule").addEventListener("submit", async (ev) => {
    ev.preventDefault(); setBusy(ev.target, true);
    try {
      const d = formData(ev.target);
      await api("/api/appointments/" + a.id + "/reschedule", { method: "POST", body: { date: d.date, startMin: hhmmToMin(d.startTime) } });
      closeModal(); toast("Agendamento remarcado!", "ok"); renderPage();
    } catch (e) { errToast(e); setBusy(ev.target, false); }
  });
}
async function openBlockModal() {
  await loadCatalog();
  openModal("Bloquear horário / folga",
    '<form id="form-block">' +
    field("Profissional", '<select class="input" name="professionalId" required>' +
      state.professionals.map((p) => '<option value="' + p.id + '">' + esc(p.name) + "</option>").join("") + "</select>") +
    field("Data", input("date", 'type="date" required value="' + state.agenda.date + '"')) +
    '<div class="grid2 keep">' + field("Início", input("startTime", 'type="time" required value="09:00"')) +
    field("Fim", input("endTime", 'type="time" required value="18:00"')) + "</div>" +
    '<label class="check"><input type="checkbox" id="block-allday"> Dia todo (folga)</label>' +
    field("Motivo", input("reason", 'maxlength="120" placeholder="Ex.: folga, médico, curso"')) +
    '<div class="row" style="justify-content:flex-end"><button type="button" class="btn" data-action="modal-close">Cancelar</button>' +
    '<button class="btn btn-primary" type="submit">Bloquear</button></div></form>');
  $("#block-allday").addEventListener("change", (e) => {
    const f = $("#form-block");
    f.startTime.value = e.target.checked ? "00:00" : "09:00";
    f.endTime.value = e.target.checked ? "23:59" : "18:00";
  });
  $("#form-block").addEventListener("submit", async (ev) => {
    ev.preventDefault(); setBusy(ev.target, true);
    try {
      const d = formData(ev.target);
      await api("/api/blocks", { method: "POST", body: { professionalId: d.professionalId, date: d.date, startMin: hhmmToMin(d.startTime), endMin: hhmmToMin(d.endTime), reason: d.reason || "" } });
      closeModal(); toast("Horário bloqueado.", "ok"); renderPage();
    } catch (e) { errToast(e); setBusy(ev.target, false); }
  });
}
function openPaymentModal(a) {
  const price = a && a.priceCents != null ? a.priceCents : 0;
  openModal("Registrar pagamento",
    '<form id="form-payment">' +
    (a ? '<p class="muted">' + esc(a.clientName || "") + " · " + esc(a.serviceName || "") + " · " + esc(fmtDate(a.date)) + "</p>" : "") +
    '<div class="grid2 keep">' +
    field("Valor recebido (R$)", input("amount", 'inputmode="decimal" required value="' + centsToInput(price) + '"')) +
    field("Forma de pagamento", '<select class="input" name="method">' + Object.keys(METHODS).map((m) => '<option value="' + m + '">' + METHODS[m] + "</option>").join("") + "</select>") + "</div>" +
    '<div class="grid3">' +
    field("Tipo", '<select class="input" name="kind">' + Object.keys(KINDS).map((k) => '<option value="' + k + '">' + KINDS[k] + "</option>").join("") + "</select>") +
    field("Desconto (R$)", input("discount", 'inputmode="decimal" value="0,00"')) +
    field("Gorjeta (R$)", input("tip", 'inputmode="decimal" value="0,00"')) + "</div>" +
    '<div class="row" style="justify-content:flex-end"><button type="button" class="btn" data-action="modal-close">Cancelar</button>' +
    '<button class="btn btn-gold" type="submit">Salvar pagamento</button></div></form>');
  $("#form-payment").addEventListener("submit", async (ev) => {
    ev.preventDefault(); setBusy(ev.target, true);
    try {
      const d = formData(ev.target);
      await api("/api/payments", { method: "POST", body: {
        appointmentId: a ? a.id : undefined, amountCents: reaisToCents(d.amount), method: d.method, kind: d.kind,
        discountCents: reaisToCents(d.discount), tipCents: reaisToCents(d.tip),
      } });
      closeModal(); toast("Pagamento registrado!", "ok"); renderPage();
    } catch (e) { errToast(e); setBusy(ev.target, false); }
  });
}

/* ---------------- Clientes ---------------- */
async function pageClients(page) {
  await loadCatalog(true);
  const q = state.clientSearch.toLowerCase();
  const list = state.clients.filter((c) => !q || (c.name + " " + (c.whatsapp || "")).toLowerCase().includes(q));
  page.innerHTML = pageHead("Clientes", state.clients.length + " clientes cadastradas",
    '<button class="btn btn-rose" data-action="client-new">+ Nova cliente</button>') +
    '<div class="toolbar"><input class="input" id="client-search" type="search" placeholder="Buscar por nome ou WhatsApp…" value="' + esc(state.clientSearch) + '" aria-label="Buscar clientes"></div>' +
    (list.length ? '<div class="list">' + list.map((c) => {
      const st = c.stats || {};
      return '<article class="item"><div class="avatar" aria-hidden="true">' + esc(initials(c.name)) + '</div><div class="main">' +
        '<div class="title">' + esc(c.name) + "</div><div class=\"meta\">" +
        [c.whatsapp, c.birthday ? "🎂 " + fmtDate(c.birthday) : "", st.visits != null ? st.visits + " visitas" : "",
         st.lastVisit ? "última: " + fmtDate(st.lastVisit) : "", st.totalSpentCents != null && canFinance() ? money(st.totalSpentCents) + " no total" : "",
         st.noShows ? st.noShows + " faltas" : ""].filter(Boolean).map(esc).join(" · ") +
        (c.preferences ? "<br>Prefere: " + esc(c.preferences) : "") + (c.notes ? "<br>" + esc(c.notes) : "") + "</div>" +
        '<div class="row mt"><button class="btn btn-sm" data-action="client-edit" data-id="' + c.id + '">Editar</button>' +
        '<button class="btn btn-sm" data-action="client-history" data-id="' + c.id + '">Histórico</button>' +
        (c.whatsapp ? '<a class="btn btn-sm" href="' + waLink(c.whatsapp) + '" target="_blank" rel="noopener">WhatsApp</a>' : "") +
        '<button class="btn btn-sm" data-action="msg-client" data-id="' + c.id + '" data-type="retorno">Mensagem</button></div></div></article>';
    }).join("") + "</div>" : emptyHtml("♡", q ? "Nenhuma cliente encontrada" : "Nenhuma cliente ainda", "Cadastre a primeira ou agende com uma nova cliente."));
  const search = $("#client-search");
  search.addEventListener("input", () => { state.clientSearch = search.value; clearTimeout(search._t); search._t = setTimeout(() => { const v = search.value, pos = search.selectionStart; pageClients(page).then(() => { const s2 = $("#client-search"); if (s2) { s2.focus(); s2.setSelectionRange(pos, pos); } }); }, 350); });
}
function openClientModal(c) {
  c = c || {};
  openModal(c.id ? "Editar cliente" : "Nova cliente",
    '<form id="form-client">' +
    field("Nome", input("name", 'required maxlength="80" value="' + esc(c.name || "") + '"')) +
    '<div class="grid2">' + field("WhatsApp", input("whatsapp", 'type="tel" inputmode="tel" placeholder="(92) 99999-9999" value="' + esc(c.whatsapp || "") + '"')) +
    field("Aniversário", input("birthday", 'type="date" value="' + esc(c.birthday ? String(c.birthday).slice(0, 10) : "") + '"')) + "</div>" +
    field("Preferências", input("preferences", 'maxlength="200" placeholder="Ex.: esmalte nude, café sem açúcar" value="' + esc(c.preferences || "") + '"')) +
    field("Observações", '<textarea class="input" name="notes" maxlength="500">' + esc(c.notes || "") + "</textarea>") +
    '<div class="row" style="justify-content:space-between">' +
    (c.id ? '<button type="button" class="btn btn-danger" id="client-delete">Excluir</button>' : "<span></span>") +
    '<span class="row"><button type="button" class="btn" data-action="modal-close">Cancelar</button><button class="btn btn-rose" type="submit">Salvar</button></span></div></form>');
  if (c.id) $("#client-delete").addEventListener("click", () => confirmModal("Excluir cliente?", "O cadastro de " + c.name + " será removido.", "Excluir", async () => {
    await api("/api/clients/" + c.id, { method: "DELETE" }); toast("Cliente excluída.", "ok"); renderPage();
  }, true));
  $("#form-client").addEventListener("submit", async (ev) => {
    ev.preventDefault(); setBusy(ev.target, true);
    try {
      const d = formData(ev.target);
      const payload = { name: d.name, whatsapp: d.whatsapp || "", birthday: d.birthday || null, notes: d.notes || "", preferences: d.preferences || "" };
      if (c.id) await api("/api/clients/" + c.id, { method: "PUT", body: payload });
      else await api("/api/clients", { method: "POST", body: payload });
      closeModal(); toast("Cliente salva!", "ok"); renderPage();
    } catch (e) { errToast(e); setBusy(ev.target, false); }
  });
}
async function openClientHistory(c) {
  openModal("Histórico de " + c.name, loadingHtml("Buscando histórico…"));
  try {
    const from = addDaysISO(todayISO(), -365), to = addDaysISO(todayISO(), 90);
    const all = await fetchAppointments(from, to);
    const mine = cacheAppts(all.filter((a) => String(a.clientId) === String(c.id)));
    const st = c.stats || {};
    const body = $(".modal");
    body.querySelector(".empty").outerHTML =
      '<div class="kpi-grid mb">' +
      '<div class="kpi"><div class="label">Visitas</div><div class="value">' + (st.visits != null ? st.visits : mine.filter((a) => a.status === "concluido").length) + "</div></div>" +
      (canFinance() ? '<div class="kpi"><div class="label">Total gasto</div><div class="value">' + money(st.totalSpentCents || 0) + "</div></div>" : "") +
      '<div class="kpi"><div class="label">Faltas</div><div class="value">' + (st.noShows != null ? st.noShows : mine.filter((a) => a.status === "faltou").length) + "</div></div></div>" +
      (mine.length ? '<div class="list">' + mine.slice().reverse().map((a) => apptItem(a, { showDate: true, readonly: true })).join("") + "</div>"
        : emptyHtml("▦", "Sem agendamentos no último ano", ""));
  } catch (e) { errToast(e); closeModal(); }
}

/* ---------------- Serviços ---------------- */
async function pageServices(page) {
  await loadCatalog(true);
  const byCat = {};
  state.services.forEach((s) => { const k = s.category || "Geral"; (byCat[k] = byCat[k] || []).push(s); });
  page.innerHTML = pageHead("Serviços", "O que seu salão oferece e por quanto",
    '<button class="btn btn-rose" data-action="service-new">+ Novo serviço</button>') +
    (state.services.length ? Object.keys(byCat).sort().map((cat) =>
      '<section class="section"><h2>' + esc(cat) + '</h2><div class="list">' + byCat[cat].map((s) =>
        '<article class="item"><div class="main"><div class="title">' + esc(s.name) + (s.active === false ? ' <span class="badge bad">Inativo</span>' : "") + '</div>' +
        '<div class="meta">' + s.durationMin + " min · " + money(s.priceCents) +
        ((s.professionalIds && s.professionalIds.length) ? " · " + s.professionalIds.map((id) => esc((profById(id) || {}).name || "")).filter(Boolean).join(", ") : " · toda a equipe") + "</div>" +
        '<div class="row mt"><button class="btn btn-sm" data-action="service-edit" data-id="' + s.id + '">Editar</button></div></div>' +
        '<strong style="font-family:var(--serif);color:var(--plum)">' + money(s.priceCents) + "</strong></article>").join("") + "</div></section>").join("")
      : emptyHtml("✂", "Nenhum serviço cadastrado", "Cadastre corte, coloração, manicure… para começar a agendar."));
}
function openServiceModal(s) {
  s = s || {};
  const cats = Array.from(new Set(state.services.map((x) => x.category).filter(Boolean)));
  openModal(s.id ? "Editar serviço" : "Novo serviço",
    '<form id="form-service">' +
    field("Nome", input("name", 'required maxlength="80" placeholder="Ex.: Corte feminino" value="' + esc(s.name || "") + '"')) +
    '<div class="grid3">' +
    field("Categoria", input("category", 'maxlength="40" list="cats" placeholder="Cabelo" value="' + esc(s.category || "") + '"') + '<datalist id="cats">' + cats.map((c) => '<option value="' + esc(c) + '">').join("") + "</datalist>") +
    field("Duração (min)", input("durationMin", 'type="number" min="5" step="5" required value="' + (s.durationMin || 60) + '"')) +
    field("Preço (R$)", input("price", 'inputmode="decimal" required value="' + centsToInput(s.priceCents || 0) + '"')) + "</div>" +
    '<div class="field"><label>Quem faz este serviço</label><div class="chips" id="svc-profs">' +
    state.professionals.map((p) => '<button type="button" class="chip" data-id="' + p.id + '" aria-pressed="' + ((s.professionalIds || []).map(String).includes(String(p.id))) + '">' + esc(p.name) + "</button>").join("") +
    '</div><span class="hint">Nenhuma marcada = toda a equipe faz.</span></div>' +
    '<label class="check"><input type="checkbox" name="active"' + (s.active === false ? "" : " checked") + "> Serviço ativo (aparece no agendamento)</label>" +
    '<div class="row mt" style="justify-content:space-between">' +
    (s.id ? '<button type="button" class="btn btn-danger" id="svc-delete">Excluir</button>' : "<span></span>") +
    '<span class="row"><button type="button" class="btn" data-action="modal-close">Cancelar</button><button class="btn btn-rose" type="submit">Salvar</button></span></div></form>');
  $$("#svc-profs .chip").forEach((chip) => chip.addEventListener("click", () => chip.setAttribute("aria-pressed", String(chip.getAttribute("aria-pressed") !== "true"))));
  if (s.id) $("#svc-delete").addEventListener("click", () => confirmModal("Excluir serviço?", '"' + s.name + '" será removido do cardápio.', "Excluir", async () => {
    await api("/api/services/" + s.id, { method: "DELETE" }); toast("Serviço excluído.", "ok"); renderPage();
  }, true));
  $("#form-service").addEventListener("submit", async (ev) => {
    ev.preventDefault(); setBusy(ev.target, true);
    try {
      const d = formData(ev.target);
      const payload = { name: d.name, category: d.category || "Geral", durationMin: Number(d.durationMin), priceCents: reaisToCents(d.price),
        professionalIds: $$("#svc-profs .chip[aria-pressed='true']").map((c) => c.dataset.id), active: !!ev.target.active.checked };
      if (s.id) await api("/api/services/" + s.id, { method: "PUT", body: payload });
      else await api("/api/services", { method: "POST", body: payload });
      closeModal(); toast("Serviço salvo!", "ok"); renderPage();
    } catch (e) { errToast(e); setBusy(ev.target, false); }
  });
}

/* ---------------- Profissionais ---------------- */
async function pageProfessionals(page) {
  await loadCatalog(true);
  page.innerHTML = pageHead("Equipe", "Profissionais, comissões e folgas",
    '<div class="row"><button class="btn" data-action="block-new">Bloquear / folga</button><button class="btn btn-rose" data-action="prof-new">+ Nova profissional</button></div>') +
    (state.professionals.length ? '<div class="list">' + state.professionals.map((p) =>
      '<article class="item"><div class="avatar" style="background:' + esc(p.color || "#c97b84") + '" aria-hidden="true">' + esc(initials(p.name)) + '</div><div class="main">' +
      '<div class="title">' + esc(p.name) + (p.active === false ? ' <span class="badge bad">Inativa</span>' : "") + "</div>" +
      '<div class="meta">' + [p.specialties, p.commissionPct != null ? "comissão " + p.commissionPct + "%" : "",
        (p.serviceIds && p.serviceIds.length) ? p.serviceIds.map((id) => esc((serviceById(id) || {}).name || "")).filter(Boolean).join(", ") : "todos os serviços"].filter(Boolean).join(" · ") + "</div>" +
      '<div class="row mt"><button class="btn btn-sm" data-action="prof-edit" data-id="' + p.id + '">Editar</button>' +
      '<button class="btn btn-sm" data-action="agenda-prof" data-id="' + p.id + '">Ver agenda</button></div></div></article>').join("") + "</div>"
      : emptyHtml("✿", "Nenhuma profissional cadastrada", "Cadastre sua equipe para montar a agenda."));
}
function hoursFieldsHtml(hours, prefix) {
  hours = hours || {};
  return [1, 2, 3, 4, 5, 6, 0].map((day) => {
    const h = hours[day] || hours[String(day)] || {};
    const closed = !!h.closed;
    return '<div class="hours-row"><label class="check"><input type="checkbox" name="' + prefix + "-closed-" + day + '"' + (closed ? " checked" : "") + "> " + DAY_NAMES[day] + " fechado</label>" +
      '<div class="hours-fields">' +
      '<label>Abre<input class="input" type="time" name="' + prefix + "-open-" + day + '" value="' + (h.open != null ? (typeof h.open === "number" ? minToHHMM(h.open) : h.open) : "09:00") + '"></label>' +
      '<label>Fecha<input class="input" type="time" name="' + prefix + "-close-" + day + '" value="' + (h.close != null ? (typeof h.close === "number" ? minToHHMM(h.close) : h.close) : "18:00") + '"></label>' +
      '<label>Pausa início<input class="input" type="time" name="' + prefix + "-breakStart-" + day + '" value="' + (h.breakStart != null ? (typeof h.breakStart === "number" ? minToHHMM(h.breakStart) : h.breakStart) : "") + '"></label>' +
      '<label>Pausa fim<input class="input" type="time" name="' + prefix + "-breakEnd-" + day + '" value="' + (h.breakEnd != null ? (typeof h.breakEnd === "number" ? minToHHMM(h.breakEnd) : h.breakEnd) : "") + '"></label>' +
      "</div></div>";
  }).join("");
}
function readHours(form, prefix) {
  const hours = {};
  for (let day = 0; day <= 6; day++) {
    const get = (k) => { const el = form.elements[prefix + "-" + k + "-" + day]; return el ? el.value : ""; };
    const closedEl = form.elements[prefix + "-closed-" + day];
    hours[day] = { closed: !!(closedEl && closedEl.checked), open: get("open") || "09:00", close: get("close") || "18:00",
      breakStart: get("breakStart") || null, breakEnd: get("breakEnd") || null };
  }
  return hours;
}
function openProfessionalModal(p) {
  p = p || {};
  openModal(p.id ? "Editar profissional" : "Nova profissional",
    '<form id="form-prof">' +
    '<div class="grid2">' + field("Nome", input("name", 'required maxlength="80" value="' + esc(p.name || "") + '"')) +
    field("Cor na agenda", '<input class="input" type="color" name="color" value="' + esc(p.color || "#c97b84") + '" style="padding:4px;height:50px">') + "</div>" +
    '<div class="grid2">' + field("Especialidades", input("specialties", 'maxlength="120" placeholder="Ex.: coloração, mechas" value="' + esc(p.specialties || "") + '"')) +
    field("Comissão (%)", input("commissionPct", 'type="number" min="0" max="100" step="0.5" value="' + (p.commissionPct != null ? p.commissionPct : 40) + '"')) + "</div>" +
    '<div class="field"><label>Serviços que faz</label><div class="chips" id="prof-services">' +
    state.services.map((s) => '<button type="button" class="chip" data-id="' + s.id + '" aria-pressed="' + ((p.serviceIds || []).map(String).includes(String(s.id))) + '">' + esc(s.name) + "</button>").join("") +
    '</div><span class="hint">Nenhum marcado = faz todos.</span></div>' +
    '<div class="field"><label>Horários de trabalho</label><div>' + hoursFieldsHtml(p.hours, "ph") + '</div><span class="hint">Folgas pontuais: use “Bloquear / folga” na Agenda.</span></div>' +
    '<label class="check"><input type="checkbox" name="active"' + (p.active === false ? "" : " checked") + "> Profissional ativa</label>" +
    '<div class="row mt" style="justify-content:space-between">' +
    (p.id ? '<button type="button" class="btn btn-danger" id="prof-delete">Excluir</button>' : "<span></span>") +
    '<span class="row"><button type="button" class="btn" data-action="modal-close">Cancelar</button><button class="btn btn-rose" type="submit">Salvar</button></span></div></form>');
  $$("#prof-services .chip").forEach((chip) => chip.addEventListener("click", () => chip.setAttribute("aria-pressed", String(chip.getAttribute("aria-pressed") !== "true"))));
  if (p.id) $("#prof-delete").addEventListener("click", () => confirmModal("Excluir profissional?", '"' + p.name + '" será removida da equipe.', "Excluir", async () => {
    await api("/api/professionals/" + p.id, { method: "DELETE" }); toast("Profissional excluída.", "ok"); renderPage();
  }, true));
  $("#form-prof").addEventListener("submit", async (ev) => {
    ev.preventDefault(); setBusy(ev.target, true);
    try {
      const d = formData(ev.target);
      const payload = { name: d.name, specialties: d.specialties || "", commissionPct: Number(d.commissionPct) || 0, color: d.color,
        serviceIds: $$("#prof-services .chip[aria-pressed='true']").map((c) => c.dataset.id),
        hours: readHours(ev.target, "ph"), active: !!ev.target.active.checked };
      if (p.id) await api("/api/professionals/" + p.id, { method: "PUT", body: payload });
      else await api("/api/professionals", { method: "POST", body: payload });
      closeModal(); toast("Profissional salva!", "ok"); renderPage();
    } catch (e) { errToast(e); setBusy(ev.target, false); }
  });
}

/* ---------------- Financeiro ---------------- */
async function pageFinance(page) {
  await loadCatalog();
  const f = state.finance;
  const q = "?from=" + f.from + "&to=" + f.to;
  const [summary, paymentsData, appts] = await Promise.all([
    api("/api/finance/summary" + q), api("/api/payments" + q), fetchAppointments(f.from, f.to),
  ]);
  cacheAppts(appts);
  const payments = pickList(paymentsData, ["payments"]);
  const total = summary.totalCents != null ? summary.totalCents : summary.revenueCents;
  const receivable = summary.receivableCents != null ? summary.receivableCents : summary.aReceberCents;
  const commissions = pickList(summary.commissions || summary.comissoes, ["commissions"]);
  const byMethod = summary.byMethod || {};
  const unpaid = appts.filter((a) => a.status === "concluido");
  const preset = (label, from, to) => '<button class="chip" data-action="fin-preset" data-from="' + from + '" data-to="' + to + '">' + label + "</button>";
  const now = new Date();
  page.innerHTML = pageHead("Financeiro", "Faturamento, comissões e a receber",
    '<div class="row"><a class="btn" href="/api/finance/export.csv' + q + '" download>Exportar CSV</a>' +
    '<button class="btn btn-gold" data-action="pay-new">+ Registrar pagamento</button></div>') +
    '<div class="toolbar"><div class="chips">' +
    preset("Hoje", todayISO(), todayISO()) +
    preset("7 dias", addDaysISO(todayISO(), -6), todayISO()) +
    preset("Este mês", isoOf(new Date(now.getFullYear(), now.getMonth(), 1)), todayISO()) +
    preset("Mês passado", isoOf(new Date(now.getFullYear(), now.getMonth() - 1, 1)), isoOf(new Date(now.getFullYear(), now.getMonth(), 0))) +
    '</div><input class="input" type="date" id="fin-from" value="' + f.from + '" style="max-width:180px" aria-label="De">' +
    '<input class="input" type="date" id="fin-to" value="' + f.to + '" style="max-width:180px" aria-label="Até"></div>' +
    '<div class="kpi-grid mb">' +
    (total != null ? '<div class="kpi"><div class="label">Recebido no período</div><div class="value">' + money(total) + '</div><div class="sub">' + payments.length + " pagamentos</div></div>" : "") +
    (receivable != null ? '<div class="kpi"><div class="label">A receber</div><div class="value">' + money(receivable) + '</div><div class="sub">concluídos sem pagamento</div></div>' : "") +
    (summary.discountCents != null ? '<div class="kpi"><div class="label">Descontos</div><div class="value">' + money(summary.discountCents) + "</div></div>" : "") +
    (summary.tipCents != null ? '<div class="kpi"><div class="label">Gorjetas</div><div class="value">' + money(summary.tipCents) + "</div></div>" : "") +
    "</div>" +
    (Object.keys(byMethod).length ? '<section class="section card"><h3>Por forma de pagamento</h3><div class="row">' +
      Object.keys(byMethod).map((m) => '<span class="badge rose">' + esc(METHODS[m] || m) + ": " + money(typeof byMethod[m] === "number" ? byMethod[m] : byMethod[m].totalCents) + "</span>").join("") + "</div></section>" : "") +
    (commissions.length ? '<section class="section"><h2>Comissões</h2><div class="table-wrap"><table><thead><tr><th>Profissional</th><th>Atendimentos</th><th>Base</th><th>Comissão</th></tr></thead><tbody>' +
      commissions.map((c) => "<tr><td>" + esc(c.professionalName || c.name || (profById(c.professionalId) || {}).name || "—") + "</td><td>" + (c.count != null ? c.count : "—") + "</td><td>" + money(c.baseCents || c.totalCents || 0) + "</td><td><strong>" + money(c.commissionCents || 0) + "</strong>" + (c.commissionPct != null ? ' <span class="muted">(' + c.commissionPct + "%)</span>" : "") + "</td></tr>").join("") +
      "</tbody></table></div></section>" : "") +
    '<section class="section"><h2>Concluídos no período</h2>' +
    (unpaid.length ? '<div class="list">' + unpaid.map((a) => apptItem(a, { showDate: true })).join("") + "</div>"
      : emptyHtml("R$", "Nenhum atendimento concluído no período", "")) + "</section>" +
    '<section class="section"><h2>Pagamentos</h2>' +
    (payments.length ? '<div class="table-wrap"><table><thead><tr><th>Data</th><th>Cliente / serviço</th><th>Forma</th><th>Tipo</th><th class="right">Valor</th></tr></thead><tbody>' +
      payments.map((p) => "<tr><td>" + esc(fmtDate(p.date || p.createdAt)) + "</td><td>" + esc(p.clientName || "") + (p.serviceName ? "<br><span class=\"muted small\">" + esc(p.serviceName) + "</span>" : "") +
        "</td><td>" + esc(METHODS[p.method] || p.method || "—") + "</td><td>" + esc(KINDS[p.kind] || p.kind || "—") +
        (p.discountCents ? '<br><span class="muted small">desc. ' + money(p.discountCents) + "</span>" : "") +
        (p.tipCents ? '<br><span class="muted small">gorjeta ' + money(p.tipCents) + "</span>" : "") +
        '</td><td class="right"><strong>' + money(p.amountCents) + "</strong></td></tr>").join("") + "</tbody></table></div>"
      : emptyHtml("R$", "Nenhum pagamento no período", "Registre a partir de um agendamento concluído.")) + "</section>";
  $("#fin-from").addEventListener("change", (e) => { state.finance.from = e.target.value; renderPage(); });
  $("#fin-to").addEventListener("change", (e) => { state.finance.to = e.target.value; renderPage(); });
}

/* ---------------- Mensagens ---------------- */
async function pageMessages(page, preset) {
  await loadCatalog(true);
  const from = addDaysISO(todayISO(), -7), to = addDaysISO(todayISO(), 30);
  const appts = cacheAppts(await fetchAppointments(from, to));
  const active = appts.filter((a) => !["cancelado"].includes(a.status));
  page.innerHTML = pageHead("Mensagens", "Prontas para copiar ou abrir no WhatsApp — você envia, nada é automático") +
    '<div class="card"><form id="form-msg">' +
    field("Tipo de mensagem", '<div class="chips" id="msg-types">' +
      Object.keys(MSG_TYPES).map((t, i) => '<button type="button" class="chip" data-type="' + t + '" aria-pressed="' + ((preset && preset.type ? preset.type === t : i === 0)) + '">' + MSG_TYPES[t] + "</button>").join("") + "</div>") +
    '<div class="grid2">' +
    field("Agendamento", '<select class="input" id="msg-appt"><option value="">— nenhum —</option>' +
      active.map((a) => '<option value="' + a.id + '"' + (preset && String(preset.appointmentId) === String(a.id) ? " selected" : "") + ">" + esc(fmtDate(a.date)) + " " + minToHHMM(a.startMin) + " · " + esc(a.clientName || "") + " · " + esc(a.serviceName || "") + "</option>").join("") + "</select>") +
    field("Cliente", '<select class="input" id="msg-client"><option value="">— nenhuma —</option>' +
      state.clients.map((c) => '<option value="' + c.id + '"' + (preset && String(preset.clientId) === String(c.id) ? " selected" : "") + ">" + esc(c.name) + "</option>").join("") + "</select>") + "</div>" +
    '<button class="btn btn-primary" type="submit">Gerar mensagem</button></form>' +
    '<div id="msg-result" class="mt"></div></div>';
  $$("#msg-types .chip").forEach((chip) => chip.addEventListener("click", () => {
    $$("#msg-types .chip").forEach((c) => c.setAttribute("aria-pressed", String(c === chip)));
  }));
  const generate = async () => {
    const type = ($('#msg-types .chip[aria-pressed="true"]') || {}).dataset.type || "confirmacao";
    const appointmentId = $("#msg-appt").value || undefined;
    const clientId = $("#msg-client").value || undefined;
    const box = $("#msg-result"); box.innerHTML = loadingHtml("Gerando…");
    try {
      const data = await api("/api/messages/generate", { method: "POST", body: { type, appointmentId, clientId } });
      box.innerHTML = field("Prévia (pode editar antes de enviar)", '<textarea class="input" id="msg-text" rows="6">' + esc(data.text || "") + "</textarea>") +
        '<div class="row"><button class="btn" id="msg-copy">Copiar</button>' +
        (data.waLink ? '<a class="btn btn-rose" id="msg-wa" href="' + esc(data.waLink) + '" target="_blank" rel="noopener">Abrir no WhatsApp</a>' : '<span class="small muted">Sem WhatsApp cadastrado para abrir direto — copie e cole.</span>') + "</div>";
      $("#msg-copy").addEventListener("click", () => copyText($("#msg-text").value, "Mensagem copiada!"));
      const wa = $("#msg-wa");
      if (wa) $("#msg-text").addEventListener("input", (e) => {
        try { const u = new URL(wa.href); u.searchParams.set("text", e.target.value); wa.href = u.toString(); } catch (err) { /* mantém link original */ }
      });
    } catch (e) { box.innerHTML = '<div class="alert bad">' + esc(e.message) + "</div>"; }
  };
  $("#form-msg").addEventListener("submit", (ev) => { ev.preventDefault(); generate(); });
  if (preset && (preset.appointmentId || preset.clientId)) generate();
}

/* ---------------- Configurações ---------------- */
async function pageSettings(page) {
  const salon = await api("/api/salon");
  state.salon = Object.assign({}, state.salon, salon.salon || salon);
  const s = state.salon;
  const publicUrl = location.origin + "/agendar/" + (s.slug || "");
  page.innerHTML = pageHead("Configurações", "Dados do salão, horários, regras e equipe") +
    '<section class="section card"><h2>Link público de agendamento</h2>' +
    '<p class="small muted">Compartilhe no Instagram e no WhatsApp: suas clientes agendam sozinhas, sem precisar te chamar.</p>' +
    '<div class="copy-row"><input class="input" id="public-url" readonly value="' + esc(publicUrl) + '" aria-label="Link público">' +
    '<button class="btn btn-primary" id="copy-public">Copiar link</button></div>' +
    '<div class="row mt"><a class="btn btn-sm" href="' + esc(publicUrl) + '" target="_blank" rel="noopener">Abrir página do salão</a>' +
    '<button class="btn btn-sm" id="share-public">Compartilhar</button></div></section>' +
    '<form id="form-salon"><section class="section card"><h2>Dados do salão</h2>' +
    '<div class="grid2">' + field("Nome do salão", input("name", 'required maxlength="80" value="' + esc(s.name || "") + '"')) +
    field("Link (slug)", input("slug", 'maxlength="50" value="' + esc(s.slug || "") + '"'), "Mudar o link quebra o endereço antigo já compartilhado.") + "</div>" +
    field("Endereço", input("address", 'maxlength="160" placeholder="Rua, número, bairro, cidade" value="' + esc(s.address || "") + '"')) +
    '<div class="grid2">' + field("WhatsApp do salão", input("whatsapp", 'type="tel" inputmode="tel" placeholder="(92) 99999-9999" value="' + esc(s.whatsapp || "") + '"')) +
    field("Instagram", input("instagram", 'maxlength="60" placeholder="@seusalao" value="' + esc(s.instagram || "") + '"')) + "</div></section>" +
    '<section class="section card"><h2>Horários de funcionamento</h2>' + hoursFieldsHtml(s.hours, "sh") + "</section>" +
    '<section class="section card"><h2>Regras de agendamento</h2><div class="grid2">' +
    field("Antecedência mínima (horas)", input("minAdvanceHours", 'type="number" min="0" step="0.5" value="' + (s.minAdvanceHours != null ? s.minAdvanceHours : 2) + '"'), "Cliente não agenda em cima da hora.") +
    field("Antecedência máxima (dias)", input("maxAdvanceDays", 'type="number" min="1" value="' + (s.maxAdvanceDays != null ? s.maxAdvanceDays : 60) + '"')) +
    field("Cancelamento até (horas antes)", input("cancelHours", 'type="number" min="0" value="' + (s.cancelHours != null ? s.cancelHours : 4) + '"')) +
    field("Intervalo dos horários (min)", '<select class="input" name="slotStepMin">' + [10, 15, 20, 30, 45, 60].map((n) => '<option value="' + n + '"' + (Number(s.slotStepMin || 30) === n ? " selected" : "") + ">" + n + " min</option>").join("") + "</select>") +
    '</div><button class="btn btn-rose" type="submit">Salvar configurações</button></section></form>' +
    '<section class="section card"><h2>Convidar equipe</h2><p class="small muted">Gere um código e envie para a pessoa. Ela entra em “Tenho um convite” na tela inicial.</p>' +
    '<form id="form-invite-create"><div class="grid2">' +
    field("Perfil", '<select class="input" name="role"><option value="profissional">Profissional (sem financeiro/ajustes)</option><option value="recepcao">Recepção (sem financeiro/ajustes)</option><option value="gerente">Gerente (acesso total)</option></select>') +
    field("E-mail (opcional)", input("email", 'type="email" placeholder="pessoa@exemplo.com"')) + "</div>" +
    '<button class="btn btn-primary" type="submit">Gerar convite</button><div id="invite-result" class="mt"></div></form></section>' +
    '<section class="section card"><h2>Segurança</h2>' +
    '<p class="small muted">Gere novos códigos de recuperação (os antigos param de funcionar). Guarde os novos em lugar seguro.</p>' +
    '<form id="form-regenerate"><div class="copy-row">' + input("password", 'type="password" required placeholder="Confirme sua senha" autocomplete="current-password"') +
    '<button class="btn" type="submit">Gerar novos códigos</button></div></form></section>' +
    '<section class="section card"><h2>Demonstração</h2><p class="small muted">Preenche o salão com serviços, equipe e clientes de exemplo para você testar.</p>' +
    '<button class="btn" data-action="seed">Carregar dados de demonstração</button></section>';

  $("#copy-public").addEventListener("click", () => copyText(publicUrl, "Link copiado!"));
  $("#share-public").addEventListener("click", async () => {
    if (navigator.share) { try { await navigator.share({ title: s.name || "Salão Agenda", text: "Agende seu horário online:", url: publicUrl }); } catch (e) { /* cancelado */ } }
    else copyText(publicUrl, "Link copiado!");
  });
  $("#form-salon").addEventListener("submit", async (ev) => {
    ev.preventDefault(); setBusy(ev.target, true);
    try {
      const d = formData(ev.target);
      const payload = { name: d.name, slug: slugify(d.slug), address: d.address || "", whatsapp: d.whatsapp || "", instagram: d.instagram || "",
        hours: readHours(ev.target, "sh"), minAdvanceHours: Number(d.minAdvanceHours), maxAdvanceDays: Number(d.maxAdvanceDays),
        cancelHours: Number(d.cancelHours), slotStepMin: Number(d.slotStepMin) };
      const saved = await api("/api/salon", { method: "PUT", body: payload });
      state.salon = Object.assign({}, state.salon, saved.salon || saved, payload);
      toast("Configurações salvas!", "ok"); renderApp();
    } catch (e) { errToast(e); setBusy(ev.target, false); }
  });
  $("#form-invite-create").addEventListener("submit", async (ev) => {
    ev.preventDefault(); setBusy(ev.target, true);
    try {
      const d = formData(ev.target);
      const data = await api("/api/invites", { method: "POST", body: { role: d.role, email: d.email || undefined } });
      $("#invite-result").innerHTML = '<div class="alert ok">Convite criado! Envie este código para a pessoa:</div>' +
        '<div class="copy-row"><input class="input" readonly value="' + esc(data.code || "") + '" aria-label="Código do convite" style="font-size:18px;letter-spacing:.1em;text-align:center">' +
        '<button type="button" class="btn btn-primary" id="copy-invite">Copiar</button></div>';
      $("#copy-invite").addEventListener("click", () => copyText(data.code || "", "Código copiado!"));
    } catch (e) { errToast(e); } finally { setBusy(ev.target, false); }
  });
  $("#form-regenerate").addEventListener("submit", async (ev) => {
    ev.preventDefault(); setBusy(ev.target, true);
    try {
      const d = formData(ev.target);
      const data = await api("/api/auth/recovery/regenerate", { method: "POST", body: { password: d.password } });
      ev.target.reset();
      showRecoveryCodes(data.recoveryCodes || data.codes || []);
    } catch (e) { errToast(e); } finally { setBusy(ev.target, false); }
  });
}

/* ---------------- Página pública de agendamento ---------------- */
async function renderPublic(slug) {
  appEl().innerHTML = '<main class="public-wrap" id="conteudo">' + loadingHtml("Carregando o salão…") + "</main>";
  let data;
  try { data = await api("/api/public/" + encodeURIComponent(slug), { noAuthRedirect: true }); }
  catch (e) {
    appEl().innerHTML = '<main class="public-wrap" id="conteudo"><div class="public-hero"><div class="logo-mark" aria-hidden="true">S</div><h1>Salão Agenda</h1></div>' +
      '<div class="alert bad">' + esc(e.status === 404 ? "Este salão não foi encontrado. Confira o link recebido." : e.message) + "</div></main>";
    return;
  }
  state.pub = {
    slug, salon: data.salon || {}, services: pickList(data.services, ["services"]),
    professionals: pickList(data.professionals, ["professionals"]),
    step: 1, serviceId: null, professionalId: "", date: todayISO(), startMin: null, slotProfessionalId: null, result: null,
  };
  drawPublic();
}
function publicHero() {
  const s = state.pub.salon;
  const insta = s.instagram ? String(s.instagram).replace(/^@/, "") : "";
  return '<header class="public-hero"><div class="logo-mark" aria-hidden="true">S</div>' +
    "<h1>" + esc(s.name || "Nosso salão") + "</h1>" +
    '<p class="sub">Agende seu horário online em menos de um minuto ✿</p>' +
    '<div class="row" style="justify-content:center;margin-top:14px">' +
    (s.address ? '<span class="badge">📍 ' + esc(s.address) + "</span>" : "") +
    (insta ? '<a class="badge" href="https://instagram.com/' + esc(insta) + '" target="_blank" rel="noopener">@' + esc(insta) + "</a>" : "") +
    (s.whatsapp ? '<a class="badge" href="' + waLink(s.whatsapp, "Olá! Vim pelo link de agendamento.") + '" target="_blank" rel="noopener">WhatsApp do salão</a>' : "") +
    "</div></header>";
}
function drawPublic() {
  const p = state.pub;
  const stepsBar = '<div class="steps" aria-hidden="true">' + [1, 2, 3, 4].map((i) => '<span class="' + (p.step >= i ? "on" : "") + '"></span>').join("") + "</div>";
  let body = "";
  const service = p.services.find((s) => String(s.id) === String(p.serviceId));
  const prof = p.professionals.find((x) => String(x.id) === String(p.professionalId));

  if (p.step === 1) {
    const byCat = {};
    p.services.filter((s) => s.active !== false).forEach((s) => { const k = s.category || "Serviços"; (byCat[k] = byCat[k] || []).push(s); });
    body = "<h2>1. Escolha o serviço</h2>" + (p.services.length
      ? Object.keys(byCat).sort().map((cat) => '<h3 class="mt">' + esc(cat) + '</h3><div class="pick">' + byCat[cat].map((s) =>
          '<button class="pick-btn" data-action="pub-service" data-id="' + s.id + '" aria-pressed="' + (String(p.serviceId) === String(s.id)) + '">' +
          '<span class="main"><span class="title">' + esc(s.name) + '</span><br><span class="meta">' + s.durationMin + " min</span></span>" +
          "<strong>" + money(s.priceCents) + "</strong></button>").join("") + "</div>").join("")
      : emptyHtml("✂", "Nenhum serviço disponível no momento", "Fale com o salão pelo WhatsApp."));
  } else if (p.step === 2) {
    const eligible = p.professionals.filter((x) => x.active !== false &&
      (!service || !service.professionalIds || !service.professionalIds.length || service.professionalIds.map(String).includes(String(x.id))));
    body = "<h2>2. Com quem você quer?</h2><div class=\"pick\">" +
      '<button class="pick-btn" data-action="pub-prof" data-id="" aria-pressed="' + (p.professionalId === "") + '"><span class="avatar" aria-hidden="true">✿</span><span class="main"><span class="title">Qualquer profissional</span><br><span class="meta">Primeiro horário livre</span></span></button>' +
      eligible.map((x) => '<button class="pick-btn" data-action="pub-prof" data-id="' + x.id + '" aria-pressed="' + (String(p.professionalId) === String(x.id)) + '">' +
        '<span class="avatar" style="background:' + esc(x.color || "#c97b84") + '" aria-hidden="true">' + esc(initials(x.name)) + '</span>' +
        '<span class="main"><span class="title">' + esc(x.name) + "</span>" + (x.specialties ? '<br><span class="meta">' + esc(x.specialties) + "</span>" : "") + "</span></button>").join("") +
      '</div><div class="row mt"><button class="btn" data-action="pub-back">← Voltar</button></div>';
  } else if (p.step === 3) {
    const maxDays = Number(p.salon.maxAdvanceDays || 60);
    body = "<h2>3. Escolha o dia e o horário</h2>" +
      '<p class="muted">' + esc(service ? service.name : "") + " · " + esc(prof ? prof.name : "qualquer profissional") + "</p>" +
      field("Data", '<input class="input" type="date" id="pub-date" value="' + p.date + '" min="' + todayISO() + '" max="' + addDaysISO(todayISO(), maxDays) + '">') +
      '<div class="field"><label>Horários livres</label><div id="pub-slots">' + loadingHtml("Buscando horários…") + "</div></div>" +
      '<div class="row mt"><button class="btn" data-action="pub-back">← Voltar</button></div>';
  } else if (p.step === 4) {
    body = "<h2>4. Seus dados</h2>" +
      '<div class="summary-box mb"><strong>Resumo</strong><dl>' +
      "<dt>Serviço</dt><dd>" + esc(service ? service.name : "") + (service ? " · " + money(service.priceCents) : "") + "</dd>" +
      "<dt>Profissional</dt><dd>" + esc(prof ? prof.name : (p.slotProfessionalName || "A definir pelo salão")) + "</dd>" +
      "<dt>Quando</dt><dd>" + esc(fmtDateLong(p.date)) + " às " + minToHHMM(p.startMin) + "</dd></dl></div>" +
      '<form id="form-book">' +
      field("Seu nome", input("name", 'required maxlength="80" autocomplete="name" placeholder="Como podemos te chamar?"')) +
      field("Seu WhatsApp", input("whatsapp", 'type="tel" inputmode="tel" required autocomplete="tel" placeholder="(92) 99999-9999"'), "Usamos só para confirmar seu horário.") +
      field("Observações (opcional)", '<textarea class="input" name="notes" maxlength="300" placeholder="Ex.: primeira vez, cabelo com química…"></textarea>') +
      '<input class="hp" type="text" name="website" tabindex="-1" autocomplete="off" aria-hidden="true">' +
      '<div class="row"><button type="button" class="btn" data-action="pub-back">← Voltar</button>' +
      '<button class="btn btn-rose grow" type="submit">Confirmar agendamento</button></div></form>';
  } else if (p.step === 5) {
    const r = p.result || {};
    const salonWa = p.salon.whatsapp
      ? waLink(p.salon.whatsapp, "Olá! Acabei de agendar pelo link: " + (r.serviceName || (service && service.name) || "") + " em " + fmtDate(p.date) + " às " + minToHHMM(p.startMin) + ". Meu nome é " + (r.clientName || "") + ".")
      : "";
    body = '<div style="text-align:center"><span style="font-size:52px" aria-hidden="true">✿</span><h2>Agendamento feito!</h2>' +
      '<p class="muted">Guarde o resumo abaixo. O salão pode te chamar no WhatsApp para confirmar.</p></div>' +
      '<div class="summary-box"><dl>' +
      "<dt>Salão</dt><dd>" + esc(p.salon.name || "") + "</dd>" +
      "<dt>Serviço</dt><dd>" + esc(r.serviceName || (service && service.name) || "") + ((r.priceCents != null || service) ? " · " + money(r.priceCents != null ? r.priceCents : service.priceCents) : "") + "</dd>" +
      "<dt>Profissional</dt><dd>" + esc(r.professionalName || (prof && prof.name) || p.slotProfessionalName || "A definir") + "</dd>" +
      "<dt>Quando</dt><dd>" + esc(fmtDateLong(r.date || p.date)) + " às " + minToHHMM(r.startMin != null ? r.startMin : p.startMin) + "</dd>" +
      (r.clientName ? "<dt>Nome</dt><dd>" + esc(r.clientName) + "</dd>" : "") +
      (p.salon.address ? "<dt>Endereço</dt><dd>" + esc(p.salon.address) + "</dd>" : "") +
      "</dl></div>" +
      '<div class="list mt">' +
      (salonWa ? '<a class="btn btn-rose btn-block" href="' + salonWa + '" target="_blank" rel="noopener">Falar com o salão no WhatsApp</a>' : "") +
      '<button class="btn btn-block" data-action="pub-again">Fazer outro agendamento</button></div>';
  }
  appEl().innerHTML = '<main class="public-wrap" id="conteudo">' + publicHero() + (p.step <= 4 ? stepsBar : "") + body +
    '<p class="small muted" style="text-align:center;margin-top:34px">Agendamento online com <strong>Salão Agenda</strong></p></main>';
  if (p.step === 3) {
    $("#pub-date").addEventListener("change", (e) => { p.date = e.target.value || todayISO(); p.startMin = null; loadPublicSlots(); });
    loadPublicSlots();
  }
}
async function loadPublicSlots() {
  const p = state.pub, box = $("#pub-slots");
  if (!box) return;
  box.innerHTML = loadingHtml("Buscando horários…");
  try {
    const q = new URLSearchParams({ serviceId: p.serviceId, date: p.date });
    if (p.professionalId) q.set("professionalId", p.professionalId);
    const data = await api("/api/public/" + encodeURIComponent(p.slug) + "/availability?" + q.toString(), { noAuthRedirect: true });
    const slots = pickList(data, ["slots"]);
    if (!slots.length) { box.innerHTML = emptyHtml("▦", "Sem horários livres neste dia", "Tente outro dia ou outra profissional."); return; }
    box.innerHTML = '<div class="slot-grid">' + slots.map((s) =>
      '<button type="button" class="slot" data-action="pub-slot" data-min="' + s.startMin + '" data-prof="' + esc(s.professionalId || "") + '" aria-pressed="' + (p.startMin === s.startMin) + '">' + esc(s.label || minToHHMM(s.startMin)) + "</button>").join("") + "</div>";
  } catch (e) { box.innerHTML = '<div class="alert bad">' + esc(e.message) + "</div>"; }
}

/* ---------------- Ações globais ---------------- */
document.addEventListener("click", async (ev) => {
  const el = ev.target.closest("[data-action]");
  if (!el) return;
  const action = el.dataset.action, id = el.dataset.id;
  try {
    if (action === "modal-close") closeModal();
    else if (action === "modal-back") { if (ev.target === el) closeModal(); }
    else if (action === "auth") renderAuth(el.dataset.mode);
    else if (action === "tab") { closeModal(); state.tab = el.dataset.tab; renderApp(); window.scrollTo(0, 0); }
    else if (action === "retry") renderPage();
    else if (action === "logout") {
      try { await api("/api/auth/logout", { method: "POST", body: {} }); } catch (e) { /* sai mesmo assim */ }
      state.user = null; state.salon = null; state.services = []; state.professionals = []; state.clients = [];
      renderAuth("login", "Você saiu. Até logo! ✿");
    }
    else if (action === "seed") confirmModal("Carregar demonstração?", "Serviços, equipe e clientes de exemplo serão adicionados ao salão.", "Carregar", async () => {
      await api("/api/seed", { method: "POST", body: {} });
      state.services = []; state.professionals = []; state.clients = [];
      toast("Dados de demonstração carregados!", "ok"); renderApp();
    });
    else if (action === "agenda-view") { state.agenda.view = el.dataset.view; renderPage(); }
    else if (action === "agenda-nav") {
      const step = state.agenda.view === "semana" ? 7 : 1;
      state.agenda.date = addDaysISO(state.agenda.date, Number(el.dataset.days) * step); renderPage();
    }
    else if (action === "agenda-today") { state.agenda.date = todayISO(); renderPage(); }
    else if (action === "agenda-prof") { state.agenda.professionalId = id; state.tab = "agenda"; renderApp(); }
    else if (action === "appt-new") openAppointmentModal(null);
    else if (action === "appt-edit") { closeModal(); openAppointmentModal(apptCache[id] || { id }); }
    else if (action === "appt-menu") openApptMenu(apptCache[id] || { id });
    else if (action === "appt-reschedule") openReschedule(apptCache[id] || { id });
    else if (action === "appt-status") {
      await api("/api/appointments/" + id + "/status", { method: "POST", body: { status: el.dataset.status } });
      closeModal(); toast("Status atualizado: " + (STATUS[el.dataset.status] || {}).label, "ok"); renderPage();
    }
    else if (action === "appt-cancel") confirmModal("Cancelar agendamento?", "A cliente poderá ser avisada pela tela de Mensagens.", "Cancelar agendamento", async () => {
      await api("/api/appointments/" + id + "/status", { method: "POST", body: { status: "cancelado" } });
      toast("Agendamento cancelado.", "ok"); renderPage();
    }, true);
    else if (action === "appt-delete") confirmModal("Excluir definitivamente?", "Isso apaga o agendamento do histórico. Prefira cancelar para manter o registro.", "Excluir", async () => {
      await api("/api/appointments/" + id, { method: "DELETE" });
      toast("Agendamento excluído.", "ok"); renderPage();
    }, true);
    else if (action === "block-new") openBlockModal();
    else if (action === "block-delete") confirmModal("Remover bloqueio?", "O horário volta a ficar livre para agendamento.", "Remover", async () => {
      await api("/api/blocks/" + id, { method: "DELETE" }); toast("Bloqueio removido.", "ok"); renderPage();
    }, true);
    else if (action === "pay") { closeModal(); openPaymentModal(apptCache[id] || null); }
    else if (action === "pay-new") openPaymentModal(null);
    else if (action === "fin-preset") { state.finance.from = el.dataset.from; state.finance.to = el.dataset.to; renderPage(); }
    else if (action === "client-new") openClientModal(null);
    else if (action === "client-edit") openClientModal(clientById(id));
    else if (action === "client-history") openClientHistory(clientById(id) || { id, name: "" });
    else if (action === "service-new") openServiceModal(null);
    else if (action === "service-edit") openServiceModal(serviceById(id));
    else if (action === "prof-new") openProfessionalModal(null);
    else if (action === "prof-edit") openProfessionalModal(profById(id));
    else if (action === "msg-appt" || action === "msg-client") {
      closeModal(); state.tab = "mensagens";
      state.msgPreset = action === "msg-appt"
        ? { type: el.dataset.type || "confirmacao", appointmentId: id }
        : { type: el.dataset.type || "retorno", clientId: id };
      renderApp();
    }
    /* público */
    else if (action === "pub-service") { state.pub.serviceId = id; state.pub.step = 2; drawPublic(); window.scrollTo(0, 0); }
    else if (action === "pub-prof") { state.pub.professionalId = id || ""; state.pub.step = 3; state.pub.startMin = null; drawPublic(); window.scrollTo(0, 0); }
    else if (action === "pub-slot") {
      state.pub.startMin = Number(el.dataset.min);
      state.pub.slotProfessionalId = el.dataset.prof || state.pub.professionalId || null;
      const found = state.pub.professionals.find((x) => String(x.id) === String(state.pub.slotProfessionalId));
      state.pub.slotProfessionalName = found ? found.name : "";
      state.pub.step = 4; drawPublic(); window.scrollTo(0, 0);
    }
    else if (action === "pub-back") { state.pub.step = Math.max(1, state.pub.step - 1); drawPublic(); }
    else if (action === "pub-again") {
      Object.assign(state.pub, { step: 1, serviceId: null, professionalId: "", startMin: null, result: null });
      drawPublic(); window.scrollTo(0, 0);
    }
  } catch (e) { errToast(e); }
});

document.addEventListener("submit", async (ev) => {
  const form = ev.target;
  const handled = ["form-login", "form-register", "form-invite", "form-recovery", "form-book"];
  if (!handled.includes(form.id)) return;
  ev.preventDefault(); setBusy(form, true);
  try {
    const d = formData(form);
    if (form.id === "form-login") {
      await afterAuth(await api("/api/auth/login", { method: "POST", body: { email: d.email, password: d.password }, noAuthRedirect: true }));
      toast("Bem-vinda! ✿", "ok");
    } else if (form.id === "form-register") {
      const data = await api("/api/auth/register", { method: "POST", noAuthRedirect: true, body: {
        salonName: d.salonName, slug: d.slug ? slugify(d.slug) : undefined, name: d.name, email: d.email, password: d.password } });
      await afterAuth(data);
      if (data.recoveryCodes && data.recoveryCodes.length) showRecoveryCodes(data.recoveryCodes);
      else toast("Salão criado! Bem-vinda ✿", "ok");
    } else if (form.id === "form-invite") {
      await afterAuth(await api("/api/auth/accept-invite", { method: "POST", noAuthRedirect: true, body: {
        code: d.code, name: d.name, email: d.email, password: d.password } }));
      toast("Você entrou para o salão! ✿", "ok");
    } else if (form.id === "form-recovery") {
      await api("/api/auth/recovery/reset", { method: "POST", noAuthRedirect: true, body: {
        email: d.email, code: d.code, newPassword: d.newPassword } });
      renderAuth("login", "Senha redefinida! Entre com a nova senha.");
    } else if (form.id === "form-book") {
      const p = state.pub;
      const data = await api("/api/public/" + encodeURIComponent(p.slug) + "/book", { method: "POST", noAuthRedirect: true, body: {
        serviceId: p.serviceId, professionalId: p.slotProfessionalId || p.professionalId || undefined,
        date: p.date, startMin: p.startMin, name: d.name, whatsapp: d.whatsapp, notes: d.notes || "", website: d.website || "" } });
      p.result = data.appointment || data.booking || data;
      p.step = 5; drawPublic(); window.scrollTo(0, 0);
    }
  } catch (e) { errToast(e); setBusy(form, false); }
});

document.addEventListener("keydown", (ev) => { if (ev.key === "Escape") closeModal(); });

boot();
