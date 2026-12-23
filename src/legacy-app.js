"use strict";
/* Salão Agenda — lógica de interface preservada, montada pela camada React (src/App.jsx). */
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

/* ---------------- Planos (tolerante à evolução da API) ----------------
   Valores de referência usados quando /api/plan ainda não responde ou
   responde sem algum campo. Quando a API retorna plans[], ela manda. */
const DEFAULT_PLANS = [
  {
    id: "basico", name: "Básico", rank: 1, tagline: "Para organizar a agenda e começar a vender online",
    activationCents: 10000, maintenanceCents: 0,
    activationLabel: "pagamento único", maintenanceLabel: "sem mensalidade de manutenção",
    highlights: [
      "Agenda online sem conflito de horários",
      "Link público em formato de cartão + QR Code",
      "Catálogo completo de serviços e produtos",
      "Foto de capa e cores do salão no link público e no cartão",
      "Clientes, equipe, comissões e financeiro",
      "Mensagens de WhatsApp prontas, com prévia",
    ],
  },
  {
    id: "empresarial", name: "Empresarial", rank: 2, tagline: "Para salões que querem atender e vender 24 horas",
    activationCents: 30000, maintenanceCents: 9900,
    activationLabel: "ativação única", maintenanceLabel: "manutenção mensal",
    highlights: [
      "Tudo do plano Básico",
      "Domínio próprio do salão",
      "Agente de atendimento 24h no link público",
      "Painel de conversas e perguntas sem resposta",
      "Primeiros 30 dias de manutenção incluídos na ativação",
    ],
  },
  {
    id: "enterprise", name: "Enterprise", rank: 3, tagline: "Presença completa: domínio, site e Google",
    activationCents: 60000, maintenanceCents: 19700,
    activationLabel: "ativação única", maintenanceLabel: "manutenção mensal",
    highlights: [
      "Tudo do plano Empresarial",
      "Site oficial do salão",
      "SEO local para aparecer no Google",
      "Implantação de domínio, site e SEO acompanhada no painel",
      "Primeiros 30 dias de manutenção incluídos na ativação",
    ],
  },
];
const PLAN_ORDER = { basico: 1, empresarial: 2, enterprise: 3 };
const FEATURE_CATALOG = [
  { key: "agenda", label: "Agenda online e link público", desc: "Clientes agendam sozinhas, sem conflito de horário.", minRank: 1, aliases: ["agenda_online", "link_publico", "booking"] },
  { key: "identidade", label: "Foto de capa e cores personalizadas", desc: "Identidade visual do salão no link público, catálogo, agente e cartão.", minRank: 1, aliases: ["identidade_visual", "capa", "cores", "tema", "theme"] },
  { key: "catalogo", label: "Catálogo de serviços e produtos", desc: "Vitrine completa no painel e na página pública.", minRank: 1, aliases: ["catalogo_completo", "catalogocompleto", "servicos", "produtos", "products"] },
  { key: "financeiro", label: "Financeiro e comissões", desc: "Recebimentos, a receber, descontos, gorjetas e comissão.", minRank: 1, aliases: ["finance", "comissoes"] },
  { key: "whatsapp", label: "Automação de WhatsApp com prévia", desc: "Templates, fluxos e lembretes prontos — você confere e envia.", minRank: 1, aliases: ["whatsapp_automation", "automacaowhatsapp", "automacao_whatsapp", "mensagens", "lembretes"] },
  { key: "agente_24h", label: "Agente de atendimento 24h", desc: "Responde dúvidas no link público a qualquer hora.", minRank: 2, aliases: ["agente", "agent", "agente24h", "chat_agente", "atendimento_24h", "ai_agent"] },
  { key: "conversas", label: "Painel de conversas", desc: "Veja o que perguntaram e o que ficou sem resposta.", minRank: 2, aliases: ["agent_conversations", "conversations", "painel_conversas"] },
  { key: "dominio", label: "Domínio próprio", desc: "Seu endereço profissional na internet.", minRank: 2, aliases: ["dominio_proprio", "domain", "custom_domain"] },
  { key: "site", label: "Site oficial do salão", desc: "Página profissional conectada à sua agenda.", minRank: 3, aliases: ["site_salao", "siteoficial", "site_oficial", "website", "pagina"] },
  { key: "seo", label: "SEO local no Google", desc: "Estrutura para ser encontrado por quem procura salão perto.", minRank: 3, aliases: ["seo_local", "google"] },
  { key: "implantacao", label: "Implantação acompanhada", desc: "Acompanhamento de domínio, site e SEO no painel.", minRank: 2, aliases: ["deployment", "onboarding", "setup"] },
];
const centsOf = (...vals) => {
  for (const v of vals) {
    if (v == null || v === "") continue;
    const n = Number(v);
    if (Number.isFinite(n)) return n;
  }
  return null;
};
function normalizePlan(raw) {
  if (!raw || typeof raw !== "object") return null;
  const id = String(raw.id || raw.planId || raw.slug || raw.key || "").toLowerCase();
  const base = DEFAULT_PLANS.find((p) => p.id === id);
  if (!base && !id) return null;
  const activationCents = centsOf(raw.activationCents, raw.setupCents, raw.activationPriceCents, raw.priceCents, raw.amountCents,
    raw.activation && raw.activation.cents, base && base.activationCents);
  const maintenanceCents = centsOf(raw.maintenanceCents, raw.monthlyCents, raw.maintenanceMonthlyCents, raw.recurringCents,
    raw.maintenance && raw.maintenance.cents, base && base.maintenanceCents, 0);
  const highlights = Array.isArray(raw.highlights) && raw.highlights.length ? raw.highlights
    : Array.isArray(raw.featureList) && raw.featureList.length ? raw.featureList
    : Array.isArray(raw.includes) && raw.includes.length ? raw.includes
    : Array.isArray(raw.features) && raw.features.every((f) => typeof f === "string") && raw.features.length > 3 ? raw.features
    : (base ? base.highlights : []);
  return Object.assign({}, base || {}, {
    id: id || (base && base.id),
    name: raw.name || raw.label || raw.title || (base && base.name) || id,
    tagline: raw.tagline || raw.description || raw.desc || (base && base.tagline) || "",
    rank: centsOf(raw.rank, raw.level, PLAN_ORDER[id], base && base.rank, 99),
    activationCents: activationCents == null ? 0 : activationCents,
    maintenanceCents: maintenanceCents == null ? 0 : maintenanceCents,
    activationLabel: (raw.activationLabel && !/^R\$/.test(raw.activationLabel) ? raw.activationLabel : null) || (base && base.activationLabel) || "ativação",
    maintenanceLabel: (raw.maintenanceLabel && !/^R\$/.test(raw.maintenanceLabel) ? raw.maintenanceLabel : null) || (base && base.maintenanceLabel) || "manutenção mensal",
    highlights,
    features: raw.features,
  });
}
function normalizePlans(data) {
  let list = [];
  if (data) {
    if (Array.isArray(data.plans)) list = data.plans;
    else if (Array.isArray(data)) list = data;
    else if (data.plan && typeof data.plan === "object") list = [data.plan];
    else if (data.id || data.planId) list = [data];
  }
  const byId = {};
  DEFAULT_PLANS.forEach((p) => { byId[p.id] = Object.assign({}, p); });
  list.map(normalizePlan).filter(Boolean).forEach((p) => { byId[p.id] = p; });
  return Object.values(byId).sort((a, b) => a.rank - b.rank);
}
const state = {
  user: null, salon: null, subscription: null, tab: "inicio",
  services: [], products: [], professionals: [], clients: [],
  plans: DEFAULT_PLANS.map((p) => Object.assign({}, p)), plansLoaded: false,
  menuOpen: false, catalogView: "servicos", catalogSearch: "",
  agenda: { view: "dia", date: todayISO(), professionalId: "" },
  finance: { from: isoOf(new Date(new Date().getFullYear(), new Date().getMonth(), 1)), to: todayISO() },
  clientSearch: "",
  pub: null,
};
const planById = (id) => state.plans.find((p) => p.id === String(id || "").toLowerCase()) || null;
const currentSubscription = () => state.subscription || (state.salon && state.salon.subscription) || null;
function subscriptionPlanId(sub) {
  sub = sub || currentSubscription();
  if (!sub) return "";
  const raw = sub.planId || sub.plan_id || (sub.plan && (sub.plan.id || sub.plan.planId || sub.plan)) || sub.tier || "";
  const id = String(raw || "").toLowerCase();
  if (PLAN_ORDER[id]) return id;
  if (sub.legacy) return "basico";
  return id;
}
const currentPlan = () => planById(subscriptionPlanId()) || null;
const currentPlanRank = () => { const p = currentPlan(); return p ? p.rank : 0; };
function featuresFrom(source) {
  if (!source) return null;
  const f = source.features != null ? source.features : source;
  if (Array.isArray(f)) {
    const out = {};
    f.forEach((item) => {
      if (typeof item === "string") out[item.toLowerCase()] = true;
      else if (item && typeof item === "object") {
        const k = String(item.key || item.id || item.name || "").toLowerCase();
        if (k) out[k] = item.enabled !== false && item.included !== false && item.active !== false;
      }
    });
    return Object.keys(out).length ? out : null;
  }
  if (f && typeof f === "object") {
    const out = {};
    Object.keys(f).forEach((k) => { out[k.toLowerCase()] = !!f[k]; });
    return Object.keys(out).length ? out : null;
  }
  return null;
}
/* Recurso liberado? subscription.features manda; sem ele, vale o plano.
   Sem plano conhecido (conta antiga), não bloqueia o básico. */
function featureEnabled(key, sub) {
  const feat = FEATURE_CATALOG.find((f) => f.key === key);
  const fromSub = featuresFrom(sub || currentSubscription());
  if (fromSub) {
    const keys = [key].concat(feat ? feat.aliases : []);
    for (const k of keys) if (k in fromSub) return !!fromSub[k];
  }
  const plan = sub ? planById(subscriptionPlanId(sub)) : currentPlan();
  if (!plan) return !feat || feat.minRank <= 1;
  const fromPlan = featuresFrom(plan);
  if (fromPlan) {
    const keys = [key].concat(feat ? feat.aliases : []);
    for (const k of keys) if (k in fromPlan) return !!fromPlan[k];
  }
  return !feat || plan.rank >= feat.minRank;
}
const planPriceLine = (plan) => !plan ? "" :
  money(plan.activationCents) + (plan.maintenanceCents > 0 ? " de ativação + " + money(plan.maintenanceCents) + "/mês de manutenção" : " em pagamento único, sem mensalidade");
const planShortPrice = (plan) => !plan ? "" :
  money(plan.activationCents) + (plan.maintenanceCents > 0 ? " + " + money(plan.maintenanceCents) + "/mês" : " único");
async function loadPlans() {
  try {
    const data = await api("/api/plan", { noAuthRedirect: true });
    state.plans = normalizePlans(data);
    if (data && data.subscription) state.subscription = data.subscription;
    if (data && data.deployment) state.deployment = data.deployment;
  } catch (e) { /* mantém os valores de referência */ }
  state.plansLoaded = true;
  return state.plans;
}
function maintenanceEndsAt(sub) {
  sub = sub || currentSubscription() || {};
  return sub.maintenanceEndsAt || sub.maintenance_ends_at || sub.planEndsAt || sub.endsAt ||
    sub.currentPeriodEnd || sub.nextDueAt || sub.dueAt || null;
}
function daysUntil(iso) {
  if (!iso) return null;
  const end = new Date(String(iso).slice(0, 10) + "T12:00:00");
  if (isNaN(end)) return null;
  const today = new Date(todayISO() + "T12:00:00");
  return Math.round((end - today) / 86400000);
}
const SUB_STATUS = {
  active: { label: "Ativo", cls: "ok" }, ativo: { label: "Ativo", cls: "ok" },
  pending: { label: "Aguardando pagamento", cls: "warn" }, pendente: { label: "Aguardando pagamento", cls: "warn" },
  expired: { label: "Vencido", cls: "bad" }, vencido: { label: "Vencido", cls: "bad" },
  maintenance_due: { label: "Manutenção a vencer", cls: "warn" },
  past_due: { label: "Manutenção atrasada", cls: "bad" }, overdue: { label: "Manutenção atrasada", cls: "bad" },
  canceled: { label: "Cancelado", cls: "bad" }, cancelled: { label: "Cancelado", cls: "bad" },
  trial: { label: "Período de teste", cls: "info" },
};
const subStatus = (sub) => {
  sub = sub || currentSubscription() || {};
  const raw = String(sub.status || "").toLowerCase();
  if (sub.legacy && (!raw || raw === "active")) return { label: "Ativo (conta antiga)", cls: "ok" };
  return SUB_STATUS[raw] || { label: raw ? "Em atualização" : "Não ativado", cls: raw ? "info" : "warn" };
};
function deploymentOf(data) {
  const sub = currentSubscription() || {};
  const salon = state.salon || {};
  const src = (data && (data.deployment || data.implantacao || data.implementation)) || state.deployment ||
    sub.deployment || sub.implantacao || sub.implementation ||
    salon.deployment || salon.implantacao || salon.implementation || {};
  const pick = (...vals) => { for (const v of vals) if (v != null && v !== "") return v; return null; };
  return {
    domain: pick(src.domain, src.dominio, salon.domain, salon.customDomain, sub.domain),
    site: pick(src.site, src.website, salon.site, salon.siteUrl, sub.site),
    seo: pick(src.seo, salon.seo, sub.seo),
    raw: src,
  };
}
function deploymentItem(value, featureKey) {
  const included = featureEnabled(featureKey);
  if (!included && value == null) return { label: "Não incluído no seu plano", cls: "", detail: "" };
  if (value == null) return { label: "Não iniciado", cls: "warn", detail: "Entra na fila de implantação após a ativação do plano." };
  if (typeof value === "string") {
    const v = value.toLowerCase();
    if (["active", "ativo", "done", "concluido", "concluído", "online", "published", "publicado"].includes(v))
      return { label: "Ativo", cls: "ok", detail: "" };
    if (["pending", "pendente", "in_progress", "em_implantacao", "implantando", "processing"].includes(v))
      return { label: "Em implantação", cls: "info", detail: "" };
    if (v.startsWith("http") || v.includes(".")) return { label: "Ativo", cls: "ok", detail: value, url: value.startsWith("http") ? value : "https://" + value };
    return { label: "Em atualização", cls: "info", detail: "" };
  }
  if (typeof value === "object") {
    const st = String(value.status || value.state || "").toLowerCase();
    const url = value.url || value.href || value.domain || value.desiredDomain || value.host || "";
    const detail = value.detail || value.message || value.note || value.notes || (url && st !== "not_included" ? url : "");
    if (value.included === false || st === "not_included")
      return { label: value.statusLabel || "Não incluído no seu plano", cls: "", detail: "" };
    if (value.statusLabel) {
      const cls = ["active", "completed"].includes(st) ? "ok"
        : ["paused_maintenance_expired", "paused", "error", "failed"].includes(st) ? "bad"
        : ["in_progress", "awaiting_client"].includes(st) ? "info" : "warn";
      return { label: value.statusLabel, cls, detail, url: url ? (String(url).startsWith("http") ? url : "https://" + url) : "" };
    }
    if (["active", "ativo", "done", "concluido", "concluído", "online", "published", "publicado", "verified"].includes(st))
      return { label: "Ativo", cls: "ok", detail: detail || url, url: url ? (String(url).startsWith("http") ? url : "https://" + url) : "" };
    if (["pending", "pendente", "in_progress", "em_implantacao", "implantando", "processing", "queued"].includes(st))
      return { label: "Em implantação", cls: "info", detail };
    if (["error", "failed", "erro"].includes(st)) return { label: "Precisa de atenção", cls: "bad", detail };
    if (value.enabled === false || value.included === false) return { label: "Não incluído no seu plano", cls: "", detail };
    return { label: st ? "Em atualização" : "Não iniciado", cls: "warn", detail };
  }
  return { label: "Em atualização", cls: "info", detail: "" };
}
const role = () => String((state.user && state.user.role) || "owner").toLowerCase();
const isOwner = () => ["owner", "admin", "dono", "proprietario", "proprietário", "gerente"].includes(role());
const canFinance = () => isOwner();
const canSettings = () => isOwner();

/* ---------------- API ---------------- */
// Erros conhecidos traduzidos para pt-BR amigável: a interface nunca mostra
// código técnico (email_taken, payment_required etc.) para a usuária.
const ERROR_MESSAGES = {
  email_taken: "Este e-mail já tem um salão cadastrado. Entre com sua conta ou use outro e-mail para criar um novo salão.",
  slug_taken: "Este endereço do link já está sendo usado por outro salão. Escolha outro endereço para o seu link.",
  payment_required: "Sua agenda ainda não está ativa. Ative um plano (a partir de R$ 100,00) para liberar agenda, catálogo e link público.",
  subscription_inactive: "A agenda deste salão está pausada no momento. Peça para a dona ativar ou renovar para voltar a agendar.",
  subscription_expired: "Seu plano ou manutenção venceu. Renove na tela de Planos para reativar os serviços.",
  maintenance_due: "A manutenção do seu plano está a vencer. Renove na tela de Planos para não pausar agente, site e SEO.",
  plan_required: "Este recurso faz parte de um plano superior. Veja a comparação na tela de Planos.",
  feature_not_included: "Este recurso não está incluído no seu plano atual. Faça upgrade na tela de Planos para liberar.",
  agent_unavailable: "O atendimento automático está indisponível agora. Fale com o salão pelo WhatsApp.",
  invalid_plan: "Plano não reconhecido. Escolha Básico, Empresarial ou Enterprise e tente de novo.",
  invalid_credentials: "E-mail ou senha incorretos. Confira e tente de novo.",
  unauthorized: "Sua sessão expirou. Entre novamente para continuar.",
  forbidden: "Você não tem permissão para fazer isso nesta conta.",
  not_found: "Não encontramos o que você procura. Confira e tente de novo.",
  validation: "Confira os dados preenchidos e tente de novo.",
  rate_limited: "Muitas tentativas seguidas. Aguarde alguns minutos e tente de novo.",
  invalid_code: "Código de recuperação inválido ou já usado. Confira o código guardado e tente de novo.",
  invalid_invite: "Convite inválido ou expirado. Peça um novo convite ao salão.",
  slot_taken: "Esse horário acabou de ser ocupado. Escolha outro horário, por favor.",
  closed: "O salão não atende nesse dia ou horário. Escolha outro horário.",
  break: "Esse horário cai no intervalo do salão. Escolha outro horário.",
  blocked: "Esse horário está bloqueado na agenda. Escolha outro horário.",
  too_soon: "Esse horário está muito perto. Escolha um horário com mais antecedência.",
  too_far: "Ainda não abrimos agendamentos para essa data. Escolha uma data mais próxima.",
  conflict: "Não foi possível concluir porque algo mudou na agenda. Confira e tente de novo.",
  csrf: "Por segurança, recarregue a página e tente de novo.",
  unsupported_media_type: "Não conseguimos ler esse envio. Recarregue a página e tente de novo.",
  invalid_json: "Não conseguimos ler esse envio. Recarregue a página e tente de novo.",
  checkout_unavailable: "Não foi possível abrir o pagamento agora. Tente de novo em instantes.",
  unknown_order: "Não encontramos esse pagamento. Se você já pagou, aguarde um minuto e verifique de novo.",
  database_unavailable: "Estamos com uma instabilidade no servidor. Aguarde um instante e tente de novo.",
  internal: "Algo deu errado por aqui. Aguarde um instante e tente de novo.",
};
// Mensagem do servidor só é exibida se for texto humano; código técnico
// (snake_case, sem espaços) nunca vai para a tela.
const looksTechnical = (s) => typeof s !== "string" || !s.trim() || /^[a-z0-9]+(_[a-z0-9]+)*$/.test(s.trim());
function friendlyErrorMessage(data, status) {
  const code = data && typeof data.error === "string" ? data.error : "";
  const serverMsg = data && typeof data.message === "string" ? data.message.trim() : "";
  // Códigos com texto próprio na interface vencem a mensagem do servidor.
  if (code === "email_taken" || code === "slug_taken") return ERROR_MESSAGES[code];
  if (serverMsg && !looksTechnical(serverMsg)) return serverMsg;
  if (ERROR_MESSAGES[code]) return ERROR_MESSAGES[code];
  if (status === 401) return ERROR_MESSAGES.unauthorized;
  if (status === 402) return ERROR_MESSAGES.payment_required;
  if (status === 403) return ERROR_MESSAGES.forbidden;
  if (status === 404) return ERROR_MESSAGES.not_found;
  if (status === 409) return ERROR_MESSAGES.conflict;
  if (status === 429) return ERROR_MESSAGES.rate_limited;
  if (status >= 500) return ERROR_MESSAGES.internal;
  return "Algo deu errado. Confira os dados e tente de novo.";
}
class ApiError extends Error {
  constructor(msg, status, data) {
    super(msg); this.status = status; this.data = data;
    this.code = data && typeof data.error === "string" ? data.error : "";
  }
}
async function api(path, opts) {
  opts = opts || {};
  const init = { method: opts.method || "GET", credentials: "same-origin", headers: {} };
  if (opts.cache) init.cache = opts.cache;
  if (opts.body !== undefined) { init.headers["Content-Type"] = "application/json"; init.body = JSON.stringify(opts.body); }
  let res;
  try { res = await fetch(path, init); }
  catch (e) { throw new ApiError("Sem conexão com o servidor. Verifique sua internet e tente de novo.", 0); }
  const text = await res.text();
  let data = null;
  if (text) { try { data = JSON.parse(text); } catch (e) { data = { message: text }; } }
  if (!res.ok) {
    const msg = friendlyErrorMessage(data, res.status);
    if (res.status === 401 && state.user && !opts.noAuthRedirect) {
      state.user = null; state.salon = null;
      toast("Sua sessão expirou. Entre novamente.", "err");
      renderAuth("login");
    }
    throw new ApiError(typeof msg === "string" ? msg : "Algo deu errado. Tente novamente.", res.status, data);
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
  if (location.pathname.startsWith("/pagamento/retorno")) { renderReturn(); return; }
  try {
    const me = await api("/api/me", { noAuthRedirect: true });
    state.user = me.user; state.salon = me.salon; state.subscription = me.subscription || (me.salon && me.salon.subscription);
    if (state.subscription && state.subscription.status === "pending") renderPending();
    else renderApp();
  } catch (e) {
    if (location.pathname.startsWith("/entrar")) renderAuth("login");
    else renderSales(new URLSearchParams(location.search).get("plano") || undefined);
  }
}

/* ---------------- Logo do salão ---------------- */
const salonLogo = (salon) => (salon && salon.logoDataUrl) || "";
function logoHtml(salon, cls) {
  const logo = salonLogo(salon);
  if (logo) return '<img class="salon-logo ' + (cls || "") + '" src="' + logo + '" alt="Logo de ' + esc((salon && salon.name) || "salão") + '">';
  return '<div class="logo-mark ' + (cls === "sm" ? "sm" : "") + '" aria-hidden="true">' + esc(initials((salon && salon.name) || "S").slice(0, 1)) + "</div>";
}
// Redimensiona/comprime no navegador. Logo: lado máximo 512px.
// Capa: recorte central 16:9 até 1600x900, JPEG mirando <= 600 KB.
async function processImageFile(file, opts) {
  opts = opts || {};
  const label = opts.label || "Imagem";
  if (!file) return "";
  if (!/^image\/(png|jpeg|webp)$/.test(file.type)) throw new Error("Envie uma imagem PNG, JPG ou WebP.");
  if (file.size > 12 * 1024 * 1024) throw new Error("Imagem muito grande (máximo 12 MB antes de comprimir).");
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((resolve, reject) => {
      const i = new Image();
      i.onload = () => resolve(i);
      i.onerror = () => reject(new Error("Não consegui ler essa imagem."));
      i.src = url;
    });
    const canvas = document.createElement("canvas");
    const ctx = canvas.getContext("2d");
    if (opts.cropRatio) {
      const ratio = opts.cropRatio;
      let sw = img.naturalWidth, sh = Math.round(sw / ratio);
      if (sh > img.naturalHeight) { sh = img.naturalHeight; sw = Math.round(sh * ratio); }
      const sx = Math.round((img.naturalWidth - sw) / 2), sy = Math.round((img.naturalHeight - sh) / 2);
      const scale = Math.min(1, (opts.maxW || 1600) / sw);
      canvas.width = Math.max(1, Math.round(sw * scale));
      canvas.height = Math.max(1, Math.round(sh * scale));
      ctx.fillStyle = "#ffffff"; ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(img, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height);
    } else {
      const scale = Math.min(1, (opts.maxSide || 512) / Math.max(img.naturalWidth, img.naturalHeight));
      canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
      canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    }
    const limit = opts.limitChars || 420000;
    let dataUrl = opts.jpegOnly ? "" : canvas.toDataURL("image/png");
    if (!dataUrl || dataUrl.length > limit * 0.9) dataUrl = canvas.toDataURL("image/jpeg", 0.85);
    if (dataUrl.length > limit * 0.9) dataUrl = canvas.toDataURL("image/jpeg", 0.7);
    if (dataUrl.length > limit * 0.9) dataUrl = canvas.toDataURL("image/jpeg", 0.55);
    if (dataUrl.length > limit) throw new Error(label + " ainda muito grande depois de comprimir. Tente uma imagem mais simples.");
    return dataUrl;
  } finally { URL.revokeObjectURL(url); }
}
const processLogoFile = (file) => processImageFile(file, { label: "Logo", maxSide: 512, limitChars: 420000 });
const processCoverFile = (file) => processImageFile(file, { label: "Foto de capa", cropRatio: 16 / 9, maxW: 1600, jpegOnly: true, limitChars: 820000 });
function wireLogoInput(inputId, previewId, store, onChange) {
  const inputEl = document.getElementById(inputId);
  if (!inputEl) return;
  inputEl.addEventListener("change", async () => {
    const file = inputEl.files && inputEl.files[0];
    if (!file) return;
    try {
      store.logoDataUrl = await processLogoFile(file);
      const prev = document.getElementById(previewId);
      if (prev) prev.innerHTML = '<img class="salon-logo lg" src="' + store.logoDataUrl + '" alt="Prévia da logo">';
      toast("Logo pronta! Ela entra no painel, na página pública e no cartão.", "ok");
      if (onChange) onChange();
    } catch (e) { errToast(e); inputEl.value = ""; }
  });
}

/* ---------------- Identidade visual: capa + cores ---------------- */
const THEME_PALETTES = [
  { id: "ameixa", label: "Ameixa & dourado", primary: "#33182a", accent: "#b0445c", background: "#faf6f1", text: "#2b1d24" },
  { id: "rosa", label: "Rosa suave", primary: "#7a2340", accent: "#c94f72", background: "#fff7f8", text: "#3a1a26" },
  { id: "preto-dourado", label: "Preto & dourado", primary: "#17130f", accent: "#a9762f", background: "#faf7f0", text: "#241d14" },
  { id: "verde", label: "Verde spa", primary: "#173f32", accent: "#2e7d5b", background: "#f4f8f4", text: "#1c2b23" },
  { id: "azul", label: "Azul sereno", primary: "#1d3557", accent: "#3a7ca5", background: "#f4f7fb", text: "#1b2635" },
  { id: "terracota", label: "Terracota", primary: "#5c2e1e", accent: "#c05f33", background: "#fbf5ef", text: "#33201a" },
];
const DEFAULT_THEME = { paletteId: "ameixa", primary: "#33182a", accent: "#b0445c", background: "#faf6f1", text: "#2b1d24" };
function normHexClient(value) {
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(String(value || "").trim());
  if (!m) return "";
  const h = m[1].length === 3 ? m[1].split("").map((c) => c + c).join("") : m[1];
  return ("#" + h).toLowerCase();
}
const hexRgb = (hex) => { const h = normHexClient(hex) || "#000000"; return [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16)); };
const rgbHex = (rgb) => "#" + rgb.map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, "0")).join("");
function mixHex(a, b, t) { const A = hexRgb(a), B = hexRgb(b); return rgbHex(A.map((v, i) => v + (B[i] - v) * t)); }
function luminance(hex) {
  const c = hexRgb(hex).map((v) => { const x = v / 255; return x <= 0.03928 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4); });
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
}
function contrastRatio(a, b) {
  const la = luminance(a), lb = luminance(b);
  return Math.round(((Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05)) * 100) / 100;
}
const bestOnColor = (bg) => contrastRatio("#ffffff", bg) >= contrastRatio("#1a1216", bg) ? "#ffffff" : "#1a1216";
function themeOf(source) {
  const raw = (source && source.theme) || source || {};
  const t = Object.assign({}, DEFAULT_THEME, raw);
  for (const k of ["primary", "accent", "background", "text"]) t[k] = normHexClient(t[k]) || DEFAULT_THEME[k];
  if (contrastRatio(t.text, t.background) < 4.5) return Object.assign({}, DEFAULT_THEME);
  if (!THEME_PALETTES.some((x) => x.id === t.paletteId)) t.paletteId = "custom";
  t.onPrimary = normHexClient(raw.onPrimary) || bestOnColor(t.primary);
  t.onAccent = normHexClient(raw.onAccent) || bestOnColor(t.accent);
  return t;
}
function validateThemeClient(theme) {
  const t = themeOf(theme);
  for (const k of ["primary", "accent", "background", "text"]) {
    if (!normHexClient(theme && theme[k])) throw new Error("Confira as cores: use códigos como #b0445c.");
  }
  const textRatio = contrastRatio(t.text, t.background);
  if (textRatio < 4.5) throw new Error("A cor do texto fica difícil de ler sobre esse fundo (contraste " + String(textRatio).replace(".", ",") + ":1; mínimo 4,5:1). Escureça o texto ou clareie o fundo.");
  for (const [k, label] of [["primary", "principal"], ["accent", "de destaque"]]) {
    const ratio = contrastRatio(t[k], t.background);
    if (ratio < 3) throw new Error("A cor " + label + " fica apagada sobre esse fundo (contraste " + String(ratio).replace(".", ",") + ":1; mínimo 3:1).");
  }
  return { paletteId: t.paletteId, primary: t.primary, accent: t.accent, background: t.background, text: t.text };
}
// Variáveis CSS do tema, aplicadas só no escopo público/cartão/prévia
// (o painel continua com a identidade padrão, sem quebrar).
function themeStyle(source) {
  const t = themeOf(source);
  const darkBg = luminance(t.background) < 0.18;
  const vars = {
    "--bg": t.background,
    "--surface": darkBg ? mixHex(t.background, "#ffffff", 0.08) : mixHex(t.background, "#ffffff", 0.72),
    "--surface-2": mixHex(t.background, t.primary, 0.09),
    "--surface-3": mixHex(t.background, t.accent, 0.06),
    "--plum": t.primary, "--plum-2": mixHex(t.primary, t.accent, 0.38), "--plum-3": mixHex(t.primary, t.accent, 0.68),
    "--rose": t.accent, "--rose-dark": mixHex(t.accent, "#000000", 0.24),
    "--rose-soft": mixHex(t.background, t.accent, 0.15), "--rose-line": mixHex(t.background, t.accent, 0.38),
    "--gold": mixHex(t.accent, "#000000", 0.18), "--gold-2": mixHex(t.accent, "#ffffff", 0.38),
    "--gold-soft": mixHex(t.background, t.accent, 0.18),
    "--ink": t.text, "--muted": mixHex(t.text, t.background, 0.34),
    "--line": mixHex(t.background, t.text, 0.17), "--line-strong": mixHex(t.background, t.text, 0.3),
    "--on-primary": t.onPrimary, "--on-accent": t.onAccent,
  };
  return Object.keys(vars).map((k) => k + ":" + vars[k]).join(";");
}
const salonCover = (salon) => (salon && salon.coverDataUrl) || "";
function coverPreviewHtml(cover, name) {
  return cover
    ? '<img class="cover-preview-img" src="' + cover + '" alt="Prévia da foto de capa de ' + esc(name || "salão") + '">'
    : '<div class="cover-preview-empty" aria-hidden="true"><span>Foto de capa</span><small>Horizontal, aparece no topo do seu link</small></div>';
}
function identityPreviewHtml(draft, name, logo) {
  const t = themeOf(draft.theme);
  const salonLike = { name: name || "Seu salão", logoDataUrl: logo || "" };
  return '<div class="identity-preview" style="' + themeStyle(t) + '">' +
    '<div class="identity-hero' + (draft.coverDataUrl ? " has-cover" : "") + '">' +
    (draft.coverDataUrl ? '<img class="cover-img" src="' + draft.coverDataUrl + '" alt="">' : "") +
    '<div class="cover-shade" aria-hidden="true"></div><div class="identity-hero-content">' +
    logoHtml(salonLike) + "<strong>" + esc(salonLike.name) + "</strong><span>Agende seu horário online</span>" +
    '<span class="identity-cta">Escolher horário</span></div></div>' +
    '<div class="identity-body"><span class="identity-chip">Corte + escova</span><strong class="identity-price">R$ 80,00</strong></div></div>';
}
const THEME_FIELDS = [
  ["primary", "Cor principal", "Topo da página e botões principais"],
  ["accent", "Cor de destaque", "Botões de agendar e detalhes"],
  ["background", "Cor de fundo", "Fundo da página pública"],
  ["text", "Cor do texto", "Texto sobre o fundo"],
];
function identityEditorHtml(prefix, draft, name, logo) {
  const t = themeOf(draft.theme);
  return '<div class="identity-editor" id="' + prefix + '-identity">' +
    '<div class="field"><label for="' + prefix + '-cover">Foto de capa do salão</label>' +
    '<div id="' + prefix + '-cover-preview">' + coverPreviewHtml(draft.coverDataUrl, name) + "</div>" +
    '<input class="input" type="file" id="' + prefix + '-cover" accept="image/png,image/jpeg,image/webp">' +
    '<span class="hint">PNG, JPG ou WebP, de preferência horizontal. A gente recorta e comprime para você. Aparece no topo do link público e no cartão.</span>' +
    '<button type="button" class="btn btn-sm btn-danger" id="' + prefix + '-cover-remove"' + (draft.coverDataUrl ? "" : " hidden") + ">Remover capa</button></div>" +
    '<fieldset class="field palette-field"><legend>Cores do salão</legend>' +
    '<div class="palette-grid" role="group" aria-label="Paletas prontas">' +
    THEME_PALETTES.map((pal) =>
      '<button type="button" class="palette-btn' + (t.paletteId === pal.id ? " selected" : "") + '" data-palette="' + pal.id + '" aria-pressed="' + (t.paletteId === pal.id) + '">' +
      '<span class="palette-swatches" aria-hidden="true"><i style="background:' + pal.primary + '"></i><i style="background:' + pal.accent + '"></i><i style="background:' + pal.background + '"></i></span>' +
      "<span>" + esc(pal.label) + "</span></button>").join("") +
    '</div><span class="hint">Escolha uma paleta pronta ou ajuste as cores abaixo.</span></fieldset>' +
    '<div class="grid2">' + THEME_FIELDS.map(([key, label, hint]) =>
      '<div class="field"><label for="' + prefix + "-color-" + key + '">' + label + "</label>" +
      '<div class="color-row"><input type="color" id="' + prefix + "-color-" + key + '" data-theme-color="' + key + '" value="' + t[key] + '" aria-label="' + label + '">' +
      '<input class="input color-hex" id="' + prefix + "-hex-" + key + '" data-theme-hex="' + key + '" value="' + t[key] + '" maxlength="7" spellcheck="false" aria-label="Código da ' + label.toLowerCase() + '"></div>' +
      '<span class="hint">' + hint + "</span></div>").join("") + "</div>" +
    '<div id="' + prefix + '-theme-contrast" class="alert info" role="status"></div>' +
    '<div class="row"><button type="button" class="btn btn-sm" id="' + prefix + '-theme-reset">Restaurar cores padrão</button></div>' +
    '<div class="field mt"><label>Prévia do seu link</label><div id="' + prefix + '-identity-preview">' +
    identityPreviewHtml(draft, name, logo) + "</div></div></div>";
}
function wireIdentityEditor(prefix, draft, opts) {
  opts = opts || {};
  const root = document.getElementById(prefix + "-identity");
  if (!root) return draft;
  draft.theme = themeOf(draft.theme);
  const nameOf = () => (opts.name ? opts.name() : "") || "Seu salão";
  const logoOf = () => (opts.logo ? opts.logo() : "") || "";
  const refresh = () => {
    const t = themeOf(draft.theme);
    $$("[data-palette]", root).forEach((b) => {
      const on = b.dataset.palette === t.paletteId;
      b.classList.toggle("selected", on); b.setAttribute("aria-pressed", String(on));
    });
    THEME_FIELDS.forEach(([key]) => {
      const color = document.getElementById(prefix + "-color-" + key);
      const hex = document.getElementById(prefix + "-hex-" + key);
      if (color && document.activeElement !== color) color.value = t[key];
      if (hex && document.activeElement !== hex) hex.value = t[key];
    });
    const prev = document.getElementById(prefix + "-identity-preview");
    if (prev) prev.innerHTML = identityPreviewHtml(draft, nameOf(), logoOf());
    const coverPrev = document.getElementById(prefix + "-cover-preview");
    if (coverPrev) coverPrev.innerHTML = coverPreviewHtml(draft.coverDataUrl, nameOf());
    const remove = document.getElementById(prefix + "-cover-remove");
    if (remove) remove.hidden = !draft.coverDataUrl;
    const box = document.getElementById(prefix + "-theme-contrast");
    if (box) {
      try {
        validateThemeClient(draft.theme);
        box.className = "alert ok";
        box.textContent = "Contraste aprovado: texto " + String(contrastRatio(t.text, t.background)).replace(".", ",") +
          ":1 sobre o fundo (mínimo 4,5:1). As cores já aparecem na prévia.";
      } catch (e) {
        box.className = "alert bad";
        box.textContent = e.message;
      }
    }
    if (opts.onChange) opts.onChange(draft);
  };
  draft.refreshIdentity = refresh;
  $$("[data-palette]", root).forEach((b) => b.addEventListener("click", () => {
    const pal = THEME_PALETTES.find((x) => x.id === b.dataset.palette);
    if (!pal) return;
    draft.theme = { paletteId: pal.id, primary: pal.primary, accent: pal.accent, background: pal.background, text: pal.text };
    draft.themeTouched = true;
    refresh();
  }));
  $$("[data-theme-color]", root).forEach((inputEl) => inputEl.addEventListener("input", () => {
    draft.theme[inputEl.dataset.themeColor] = inputEl.value;
    draft.theme.paletteId = "custom";
    draft.themeTouched = true;
    refresh();
  }));
  $$("[data-theme-hex]", root).forEach((inputEl) => inputEl.addEventListener("input", () => {
    const hex = normHexClient(inputEl.value);
    if (!hex) {
      const box = document.getElementById(prefix + "-theme-contrast");
      if (box) { box.className = "alert bad"; box.textContent = "Código de cor incompleto: use o formato #b0445c."; }
      return;
    }
    draft.theme[inputEl.dataset.themeHex] = hex;
    draft.theme.paletteId = "custom";
    draft.themeTouched = true;
    refresh();
  }));
  const reset = document.getElementById(prefix + "-theme-reset");
  if (reset) reset.addEventListener("click", () => {
    draft.theme = Object.assign({}, DEFAULT_THEME);
    draft.themeTouched = true;
    refresh();
    toast("Cores padrão restauradas na prévia.", "ok");
  });
  const coverInput = document.getElementById(prefix + "-cover");
  if (coverInput) coverInput.addEventListener("change", async () => {
    const file = coverInput.files && coverInput.files[0];
    if (!file) return;
    try {
      draft.coverDataUrl = await processCoverFile(file);
      draft.coverTouched = true;
      refresh();
      toast("Foto de capa pronta! Confira na prévia.", "ok");
    } catch (e) { errToast(e); coverInput.value = ""; }
  });
  const remove = document.getElementById(prefix + "-cover-remove");
  if (remove) remove.addEventListener("click", () => {
    draft.coverDataUrl = "";
    draft.coverTouched = true;
    if (coverInput) coverInput.value = "";
    refresh();
    toast("Foto de capa removida da prévia.", "ok");
  });
  refresh();
  return draft;
}

/* ---------------- Página de vendas + ativação paga ---------------- */
const salesDraft = { logoDataUrl: "", coverDataUrl: "", theme: Object.assign({}, DEFAULT_THEME), planId: "basico" };
function planCardHtml(plan, opts) {
  opts = opts || {};
  const selected = salesDraft.planId === plan.id;
  const featured = plan.id === "empresarial";
  return '<article class="plan-option' + (featured ? " featured" : "") + (selected ? " selected" : "") + '" data-plan-card="' + plan.id + '">' +
    (featured ? '<span class="plan-flag">Mais escolhido</span>' : "") +
    '<p class="plan-kicker">Plano</p><h3>' + esc(plan.name) + "</h3>" +
    '<p class="plan-tagline">' + esc(plan.tagline) + "</p>" +
    '<div class="plan-amount"><strong>' + money(plan.activationCents) + "</strong><span>" + esc(plan.activationLabel) + "</span></div>" +
    (plan.maintenanceCents > 0
      ? '<p class="plan-maintenance">+ <strong>' + money(plan.maintenanceCents) + "/mês</strong> de manutenção</p>"
      : '<p class="plan-maintenance"><strong>Sem mensalidade</strong> de manutenção</p>') +
    '<ul class="plan-features">' + plan.highlights.map((h) => "<li>" + esc(h) + "</li>").join("") + "</ul>" +
    '<button type="button" class="btn ' + (featured ? "btn-rose" : "btn-primary") + ' btn-block" data-action="plan-select" data-plan="' + plan.id + '" aria-pressed="' + selected + '">' +
    (opts.buttonLabel || ("Ativar " + plan.name)) + "</button>" +
    '<p class="small muted plan-note">' + esc(planPriceLine(plan)) + ". Pagamento via checkout seguro da InfinitePay.</p></article>";
}
function planComparisonHtml() {
  const rows = FEATURE_CATALOG.map((f) =>
    "<tr><th scope=\"row\">" + esc(f.label) + "</th>" + state.plans.map((p) => {
      const has = p.rank >= f.minRank;
      return '<td class="' + (has ? "has" : "has-not") + '"><span aria-hidden="true">' + (has ? "✓" : "—") + '</span><span class="sr-only">' + (has ? "Incluído" : "Não incluído") + "</span></td>";
    }).join("") + "</tr>").join("");
  return '<div class="table-wrap comparison-wrap"><table class="comparison"><caption class="sr-only">Comparação de recursos entre os planos Básico, Empresarial e Enterprise</caption>' +
    "<thead><tr><th scope=\"col\">Recurso</th>" + state.plans.map((p) =>
      '<th scope="col">' + esc(p.name) + "<br><span>" + esc(planShortPrice(p)) + "</span></th>").join("") + "</tr></thead><tbody>" +
    rows +
    '<tr><th scope="row">Ativação</th>' + state.plans.map((p) => "<td>" + money(p.activationCents) + "</td>").join("") + "</tr>" +
    '<tr><th scope="row">Manutenção</th>' + state.plans.map((p) => "<td>" + (p.maintenanceCents > 0 ? money(p.maintenanceCents) + "/mês" : "Sem mensalidade") + "</td>").join("") + "</tr>" +
    "</tbody></table></div>";
}
function selectedPlanSummaryHtml() {
  const plan = planById(salesDraft.planId) || state.plans[0];
  return '<div class="selected-plan" id="selected-plan-summary" role="status">' +
    "<div><span>Plano escolhido</span><strong>" + esc(plan.name) + "</strong></div>" +
    "<div class=\"right\"><strong>" + esc(planShortPrice(plan)) + "</strong><span>" +
    (plan.maintenanceCents > 0 ? "ativação + manutenção mensal" : "pagamento único, sem mensalidade") + "</span></div></div>";
}
function refreshSalesPlans() {
  const grid = $("#plans-grid");
  if (grid) grid.innerHTML = state.plans.map((p) => planCardHtml(p)).join("");
  const cmp = $("#plans-comparison");
  if (cmp) cmp.innerHTML = planComparisonHtml();
  const summary = $("#selected-plan-summary");
  if (summary) summary.outerHTML = selectedPlanSummaryHtml();
  const hidden = $("#reg-plan");
  if (hidden) hidden.value = salesDraft.planId;
  const submit = $("#sales-submit");
  const plan = planById(salesDraft.planId);
  if (submit && plan) submit.textContent = "Ativar " + plan.name + " — " + planShortPrice(plan);
  $$("[data-plan-radio]").forEach((el) => {
    const on = el.dataset.planRadio === salesDraft.planId;
    el.setAttribute("aria-pressed", String(on));
    el.classList.toggle("selected", on);
  });
}
function selectSalesPlan(planId, scroll) {
  if (!planById(planId)) return;
  salesDraft.planId = planId;
  refreshSalesPlans();
  if (scroll) {
    const target = $("#ativar");
    if (target) target.scrollIntoView({ behavior: "smooth", block: "start" });
    const first = $("#reg-salon");
    if (first) setTimeout(() => first.focus({ preventScroll: true }), 450);
  }
}
function renderSales(selectedPlanId) {
  if (selectedPlanId && planById(selectedPlanId)) salesDraft.planId = selectedPlanId;
  document.title = "Salão Agenda — software de agendamento para salões de beleza";
  const benefit = (icon, title, text) =>
    '<article class="benefit"><span class="benefit-ic" aria-hidden="true">' + icon + "</span><h3>" + esc(title) + "</h3><p>" + esc(text) + "</p></article>";
  appEl().innerHTML =
    '<main class="sales" id="conteudo">' +
    '<header class="sales-top"><div class="brand-inline"><div class="logo-mark sm" aria-hidden="true">S</div><span><b>Salão Agenda</b><small>Software para salões de beleza</small></span></div>' +
    '<nav class="sales-nav" aria-label="Página de vendas"><a href="#planos">Planos</a><a href="#recursos">Recursos</a><a href="#como-funciona">Como funciona</a>' +
    '<button class="btn btn-sm" data-action="goto-login">Já tenho conta</button></nav></header>' +
    '<section class="sales-hero"><div class="sales-hero-copy"><p class="eyebrow">Agenda, catálogo e atendimento em um só lugar</p>' +
    "<h1>Seu salão agendando sozinho, com aparência profissional.</h1>" +
    '<p class="sales-sub">Suas clientes escolhem serviço, profissional e horário pelo seu link. Você controla agenda, catálogo, equipe, comissões e financeiro — do celular, sem caderno e sem conversa perdida.</p>' +
    '<div class="row sales-cta"><a class="btn btn-rose btn-lg" href="#planos">Ver planos e preços</a>' +
    '<a class="btn btn-light btn-lg" href="#ativar">Ativar meu salão</a></div>' +
    '<ul class="trust-list"><li>Preço claro, sem taxa escondida</li><li>Pagamento seguro via InfinitePay</li><li>Sem renovação automática da ativação</li></ul></div>' +
    '<div class="sales-preview" aria-hidden="true"><div class="preview-head"><span class="logo-mark sm">S</span><span><strong>Studio Bella</strong><small>Agende seu horário</small></span><span class="badge ok">Online</span></div>' +
    '<div class="preview-row"><span>09:00</span><strong>Corte + escova</strong><small>Marina</small></div>' +
    '<div class="preview-row"><span>10:30</span><strong>Coloração</strong><small>Equipe</small></div>' +
    '<div class="preview-row accent"><span>24h</span><strong>Agente respondendo dúvidas</strong><small>Planos superiores</small></div>' +
    '<div class="preview-foot"><span>Catálogo de serviços e produtos</span><strong>Link + QR Code</strong></div></div></section>' +
    '<section id="planos" class="sales-section"><div class="section-head"><p class="eyebrow dark">Planos</p><h2>Escolha como seu salão quer crescer</h2>' +
    '<p>Ativação e manutenção separadas, sem letra miúda. O Básico é pagamento único. Empresarial e Enterprise têm manutenção mensal pelos serviços contínuos (domínio e agente 24h; no Enterprise, também site oficial e SEO).</p></div>' +
    '<div class="plans-grid" id="plans-grid">' + state.plans.map((p) => planCardHtml(p)).join("") + "</div>" +
    '<div id="plans-comparison">' + planComparisonHtml() + "</div>" +
    '<p class="small muted center">Os primeiros 30 dias de manutenção estão incluídos na ativação. Se ela vencer depois, só os extras pausam (agente, domínio, site e SEO) — agenda, catálogo e WhatsApp continuam, sem apagar nada.</p></section>' +
    '<section id="recursos" class="sales-section"><div class="section-head"><p class="eyebrow dark">Recursos</p><h2>Feito para a rotina real do salão</h2></div>' +
    '<div class="benefits">' +
    benefit("▦", "Agenda sem conflito", "Horários por profissional, intervalos, folgas e bloqueios. Ninguém marca duas clientes no mesmo horário.") +
    benefit("✿", "Link em formato de cartão", "Ao colar o link da sua agenda no WhatsApp ou nas redes, aparece o cartão do seu salão com capa, cores e QR Code. A cliente agenda em menos de um minuto.") +
    benefit("◐", "Foto de capa e suas cores", "Logo, foto de capa e paleta de cores do seu salão no link público, no catálogo, no agente e no cartão — com prévia antes de salvar.") +
    benefit("✂", "Catálogo completo", "Serviços e produtos com preço, categoria e descrição, no painel e na página pública do salão.") +
    benefit("R$", "Financeiro e comissões", "Pix, dinheiro ou cartão, sinal, desconto, gorjeta, contas a receber e comissão de cada profissional.") +
    benefit("✉", "WhatsApp organizado", "Templates, fluxos e lembretes com prévia editável. Você confere e envia — nada sai sem você ver.") +
    benefit("◐", "Agente 24h + domínio (superiores)", "Nos planos Empresarial e Enterprise, domínio próprio e um agente que responde dúvidas no link público e registra as conversas. Site oficial e SEO entram no Enterprise.") +
    "</div></section>" +
    '<section id="como-funciona" class="sales-how card"><h2>Como funciona</h2><ol class="how-list">' +
    "<li><strong>Escolha o plano</strong> e cadastre seu salão com nome, dados, logo, foto de capa e as cores da sua marca.</li>" +
    "<li><strong>Pague a ativação</strong> no checkout seguro da InfinitePay (Pix ou cartão). Confirmou, o painel libera.</li>" +
    "<li><strong>Envie o cartão da agenda</strong> pelo painel ou cole seu link no WhatsApp: a prévia já vai em formato de cartão, com QR Code.</li>" +
    "<li><strong>Planos superiores:</strong> acompanhe a implantação de domínio (Empresarial) e de site oficial e SEO (Enterprise) na tela de Planos.</li></ol>" +
    '<div class="alert info"><strong>Sem pegadinha:</strong> Básico R$ 100,00 uma única vez. Empresarial R$ 300,00 de ativação + R$ 99,00/mês. Enterprise R$ 600,00 de ativação + R$ 197,00/mês.</div></section>' +
    '<section class="sales-form card" id="ativar"><div class="section-head left"><p class="eyebrow dark">Cadastro</p><h2>Ativar meu salão</h2>' +
    '<p class="muted">Preencha os dados. Ao enviar, você vai para o pagamento seguro do plano escolhido e volta com o painel liberado.</p></div>' +
    '<form id="form-sales-register"><input type="hidden" name="planId" id="reg-plan" value="' + esc(salesDraft.planId) + '">' +
    '<fieldset class="plan-picker"><legend>Plano escolhido</legend><div class="plan-picker-grid">' +
    state.plans.map((p) => '<button type="button" class="plan-radio' + (salesDraft.planId === p.id ? " selected" : "") + '" data-action="plan-pick" data-plan="' + p.id + '" data-plan-radio="' + p.id + '" aria-pressed="' + (salesDraft.planId === p.id) + '">' +
      "<strong>" + esc(p.name) + "</strong><span>" + esc(planShortPrice(p)) + "</span></button>").join("") +
    "</div>" + selectedPlanSummaryHtml() + "</fieldset>" +
    '<div class="logo-upload"><div id="sales-logo-preview"><div class="logo-mark" aria-hidden="true">S</div></div>' +
    '<div>' + field("Foto da logo do salão", '<input class="input" type="file" id="sales-logo" accept="image/png,image/jpeg,image/webp">', "PNG, JPG ou WebP. A gente redimensiona para você.") + "</div></div>" +
    identityEditorHtml("sales", salesDraft, "", "") +
    field("Nome do salão", input("salonName", 'required maxlength="80" placeholder="Ex.: Studio Bella" id="reg-salon" autocomplete="organization"')) +
    field("Endereço do seu link", input("slug", 'maxlength="50" placeholder="studio-bella" id="reg-slug" autocomplete="off"'), "Suas clientes agendarão em /agendar/seu-link.") +
    '<div class="grid2">' + field("Seu nome (responsável)", input("name", 'required maxlength="80" autocomplete="name"')) +
    field("WhatsApp do salão", input("whatsapp", 'type="tel" inputmode="tel" required placeholder="(92) 99999-9999" autocomplete="tel"')) + "</div>" +
    field("Endereço", input("address", 'maxlength="160" placeholder="Rua, número, bairro, cidade" autocomplete="street-address"')) +
    '<div class="grid2">' + field("Instagram", input("instagram", 'maxlength="60" placeholder="@seusalao"')) +
    field("E-mail de acesso", input("email", 'type="email" required autocomplete="email" placeholder="voce@exemplo.com"')) + "</div>" +
    field("Crie uma senha", input("password", 'type="password" required minlength="8" autocomplete="new-password" placeholder="Mínimo de 8 caracteres"')) +
    '<button class="btn btn-rose btn-block btn-lg" type="submit" id="sales-submit">Ativar ' + esc((planById(salesDraft.planId) || {}).name || "Básico") + " — " + esc(planShortPrice(planById(salesDraft.planId))) + "</button>" +
    '<p class="small muted center">Pagamento via InfinitePay (Pix ou cartão). A ativação não renova sozinha; nos planos superiores, a manutenção mensal é cobrada à parte e avisada no painel.</p>' +
    "</form></section>" +
    '<footer class="sales-foot"><strong>Salão Agenda</strong> · software de agendamento para salões de beleza · <button type="button" class="linkbtn" data-action="goto-login">Entrar na minha conta</button></footer>' +
    "</main>";
  const salonInput = $("#reg-salon"), slugInput = $("#reg-slug");
  if (salonInput && slugInput) salonInput.addEventListener("input", () => { if (!slugInput.dataset.touched) slugInput.value = slugify(salonInput.value); });
  if (slugInput) slugInput.addEventListener("input", () => { slugInput.dataset.touched = "1"; slugInput.value = slugify(slugInput.value); });
  wireIdentityEditor("sales", salesDraft, {
    name: () => (salonInput && salonInput.value) || "Seu salão",
    logo: () => salesDraft.logoDataUrl,
  });
  wireLogoInput("sales-logo", "sales-logo-preview", salesDraft, () => { if (salesDraft.refreshIdentity) salesDraft.refreshIdentity(); });
  if (salonInput) salonInput.addEventListener("input", () => { if (salesDraft.refreshIdentity) salesDraft.refreshIdentity(); });
  if (!state.plansLoaded) loadPlans().then(() => { if ($("#plans-grid")) refreshSalesPlans(); });
}

async function startCheckout(btn, planId, type) {
  const chosen = planId || subscriptionPlanId() || salesDraft.planId || "basico";
  const plan = planById(chosen);
  const original = btn ? btn.textContent : "";
  if (btn) { btn.disabled = true; btn.textContent = "Abrindo pagamento seguro…"; }
  try {
    const body = { planId: chosen };
    if (type) body.type = type;
    const data = await api("/api/checkout", { method: "POST", body });
    if (!data.checkoutUrl) throw new Error("O checkout não abriu. Tente de novo em instantes.");
    location.href = data.checkoutUrl;
  } catch (e) {
    errToast(e);
    if (btn) { btn.disabled = false; btn.textContent = original || ("Ativar " + (plan ? plan.name : "agenda")); }
  }
}

const pendingDraft = { salonId: "", coverDataUrl: "", theme: Object.assign({}, DEFAULT_THEME), coverTouched: false, themeTouched: false };
function renderPending(extra) {
  const s = state.salon || {};
  if (pendingDraft.salonId !== (s.id || "")) {
    pendingDraft.salonId = s.id || "";
    pendingDraft.coverDataUrl = s.coverDataUrl || "";
    pendingDraft.theme = themeOf(s.theme);
    pendingDraft.coverTouched = false;
    pendingDraft.themeTouched = false;
  }
  const sub = currentSubscription() || {};
  const plan = planById(subscriptionPlanId(sub) || salesDraft.planId) || state.plans[0];
  salesDraft.planId = plan.id;
  document.title = "Ative seu plano — Salão Agenda";
  appEl().innerHTML =
    '<main class="auth-wrap" id="conteudo"><section class="auth-card wide">' +
    '<div class="auth-head">' + logoHtml(s) + "<h1 style=\"font-size:30px\">Falta só ativar, " + esc((state.user && state.user.name || "").split(" ")[0]) + "!</h1>" +
    "<p>O salão <strong>" + esc(s.name || "") + "</strong> já está cadastrado no plano <strong>" + esc(plan.name) + "</strong>.</p></div>" +
    '<div class="selected-plan"><div><span>Plano ' + esc(plan.name) + "</span><strong>" + esc(planPriceLine(plan)) + "</strong></div>" +
    '<span class="badge warn">Aguardando pagamento</span></div>' +
    (extra ? '<div class="alert ok">' + esc(extra) + "</div>" : "") +
    '<div class="plan-picker-grid pending-plans" role="group" aria-label="Trocar plano antes de pagar">' +
    state.plans.map((p) => '<button type="button" class="plan-radio' + (p.id === plan.id ? " selected" : "") + '" data-action="pending-plan" data-plan="' + p.id + '" aria-pressed="' + (p.id === plan.id) + '">' +
      "<strong>" + esc(p.name) + "</strong><span>" + esc(planShortPrice(p)) + "</span></button>").join("") + "</div>" +
    '<button class="btn btn-rose btn-block btn-lg" data-action="checkout" data-plan="' + plan.id + '">Ativar ' + esc(plan.name) + " — " + esc(planShortPrice(plan)) + "</button>" +
    '<p class="small muted center">Pagamento seguro via InfinitePay (Pix ou cartão). Confirmou, libera o painel.' +
    (plan.maintenanceCents > 0 ? " A manutenção de " + money(plan.maintenanceCents) + "/mês mantém os serviços contínuos do plano." : " Sem mensalidade de manutenção neste plano.") + "</p>" +
    '<form id="form-pending-data" class="mt"><h2 style="font-size:20px">Completar dados do salão</h2>' +
    '<div class="logo-upload"><div id="pending-logo-preview">' + logoHtml(s) + "</div><div>" +
    field("Foto da logo", '<input class="input" type="file" id="pending-logo" accept="image/png,image/jpeg,image/webp">') + "</div></div>" +
    identityEditorHtml("pending", pendingDraft, s.name, s.logoDataUrl) +
    '<div class="grid2">' + field("WhatsApp", input("whatsapp", 'type="tel" inputmode="tel" value="' + esc(s.whatsapp || "") + '"')) +
    field("Instagram", input("instagram", 'maxlength="60" value="' + esc(s.instagram || "") + '"')) + "</div>" +
    field("Endereço", input("address", 'maxlength="160" value="' + esc(s.address || "") + '"')) +
    '<button class="btn btn-block" type="submit">Salvar dados</button></form>' +
    '<div class="auth-links"><button type="button" class="linkbtn" data-action="logout">Sair</button>' +
    '<span class="small muted">Seu link será /agendar/' + esc(s.slug || "") + "</span></div>" +
    "</section></main>";
  wireIdentityEditor("pending", pendingDraft, {
    name: () => s.name || "Seu salão",
    logo: () => salesDraft.logoDataUrl || s.logoDataUrl || "",
  });
  wireLogoInput("pending-logo", "pending-logo-preview", salesDraft, () => { if (pendingDraft.refreshIdentity) pendingDraft.refreshIdentity(); });
  salesDraft.logoDataUrl = "";
  if (!state.plansLoaded) loadPlans().then(() => { if ($("#form-pending-data")) renderPending(extra); });
}

async function renderReturn() {
  const q = new URLSearchParams(location.search);
  const orderNsu = q.get("order_nsu") || "";
  document.title = "Confirmando pagamento — Salão Agenda";
  appEl().innerHTML = '<main class="auth-wrap" id="conteudo"><section class="auth-card">' +
    '<div class="auth-head"><div class="logo-mark" aria-hidden="true">S</div><h1 style="font-size:30px">Conferindo seu pagamento…</h1>' +
    '<p id="return-msg">Um instante: estamos confirmando com a InfinitePay.</p></div>' +
    '<div id="return-actions" class="list"></div></section></main>';
  const msg = $("#return-msg"), actions = $("#return-actions");
  const showActions = (paid) => {
    actions.innerHTML =
      (paid
        ? '<button class="btn btn-rose btn-block btn-lg" data-action="goto-panel">Entrar na minha agenda</button>'
        : '<button class="btn btn-rose btn-block" data-action="return-check">Já paguei, verificar de novo</button>' +
          '<button class="btn btn-block" data-action="goto-panel">Voltar para minha conta</button>');
  };
  const check = async (attempt) => {
    try {
      let data = null;
      try {
        data = await api("/api/checkout/confirm", { method: "POST", noAuthRedirect: true, body: {
          order_nsu: orderNsu, transaction_nsu: q.get("transaction_nsu") || undefined,
          slug: q.get("slug") || q.get("invoice_slug") || undefined } });
      } catch (e) {
        if (e.status !== 401) throw e;
        const qs = new URLSearchParams({ order_nsu: orderNsu });
        if (q.get("transaction_nsu")) qs.set("transaction_nsu", q.get("transaction_nsu"));
        if (q.get("slug") || q.get("invoice_slug")) qs.set("slug", q.get("slug") || q.get("invoice_slug"));
        data = await api("/api/checkout/status?" + qs.toString(), { noAuthRedirect: true });
      }
      if (data.paid) {
        msg.innerHTML = "<strong>Pagamento confirmado!</strong> Seu plano está ativo e o painel já foi liberado. 🎉";
        showActions(true);
        return;
      }
      if (attempt < 5) {
        msg.textContent = "Ainda não confirmou por aqui. Aguardando a InfinitePay… (" + (attempt + 1) + "/6)";
        setTimeout(() => check(attempt + 1), 3000);
        return;
      }
      msg.textContent = "Seu pagamento ainda não apareceu como confirmado. Se você já pagou, aguarde um minuto e verifique de novo — a ativação também acontece automaticamente pelo aviso da InfinitePay.";
      showActions(false);
    } catch (e) {
      msg.textContent = e.message || "Não consegui conferir agora.";
      showActions(false);
    }
  };
  window.__returnCheck = () => check(0);
  check(0);
}

/* ---------------- Autenticação ---------------- */
function renderAuth(mode, extra, prefillEmail) {
  mode = mode || "login";
  const titles = {
    login: ["Bem-vinda de volta", "Entre para ver a agenda do seu salão."],
    register: ["Ative seu salão", "Planos a partir de R$ 100,00 em pagamento único."],
    invite: ["Tenho um convite", "Use o código que o salão te enviou."],
    recovery: ["Esqueci minha senha", "Use um dos seus códigos de recuperação."],
  };
  const t = titles[mode] || titles.login;
  let body = "";
  if (mode === "login") {
    body = '<form id="form-login">' +
      field("E-mail", input("email", 'type="email" required autocomplete="email" placeholder="voce@exemplo.com"' + (prefillEmail ? ' value="' + esc(prefillEmail) + '"' : ""))) +
      field("Senha", input("password", 'type="password" required autocomplete="current-password" placeholder="Sua senha"')) +
      '<button class="btn btn-primary btn-block" type="submit">Entrar</button>' +
      '<div class="auth-links"><button type="button" class="linkbtn" data-action="auth" data-mode="recovery">Esqueci minha senha</button>' +
      '<button type="button" class="linkbtn" data-action="auth" data-mode="invite">Tenho um convite</button></div></form>';
  } else if (mode === "register") {
    renderSales();
    return;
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
        '<button data-action="auth" data-mode="register" aria-pressed="' + (mode === "register") + '">Ativar agenda</button></div>' : "") +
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
  state.subscription = data.subscription || (data.salon && data.salon.subscription) || null;
  if (!state.user) {
    const me = await api("/api/me");
    state.user = me.user; state.salon = me.salon; state.subscription = me.subscription;
  }
  state.tab = "inicio";
  if (state.subscription && state.subscription.status === "pending") renderPending();
  else renderApp();
}

/* ---------------- Shell do app logado ---------------- */
const TABS = [
  { id: "inicio", label: "Início", icon: "⌂" },
  { id: "agenda", label: "Agenda", icon: "▦" },
  { id: "clientes", label: "Clientes", icon: "♡" },
  { id: "servicos", label: "Catálogo", icon: "✂" },
  { id: "profissionais", label: "Equipe", icon: "✿" },
  { id: "financeiro", label: "Financeiro", icon: "R$", finance: true },
  { id: "mensagens", label: "WhatsApp", icon: "✉" },
  { id: "conversas", label: "Conversas", icon: "◐", settings: true },
  { id: "planos", label: "Planos", icon: "◆", settings: true },
  { id: "config", label: "Ajustes", icon: "⚙", settings: true },
];
const visibleTabs = () => TABS.filter((t) => (!t.finance || canFinance()) && (!t.settings || canSettings()));

/* Menu hambúrguer: gaveta sobreposta no celular e no desktop.
   Não trava a rolagem da página nem esconde o conteúdo atrás de uma
   coluna fixa — abre por cima, com overlay translúcido, e fecha com
   Esc, clique fora, botão fechar ou ao trocar de aba. */
let lastMenuTrigger = null;
function setMenu(open, opts) {
  opts = opts || {};
  state.menuOpen = !!open;
  const drawer = $("#app-drawer");
  const overlay = $("#menu-overlay");
  const toggle = $("#menu-toggle");
  if (toggle) {
    toggle.setAttribute("aria-expanded", String(state.menuOpen));
    toggle.setAttribute("aria-label", state.menuOpen ? "Fechar menu" : "Abrir menu");
  }
  if (drawer) {
    drawer.classList.toggle("open", state.menuOpen);
    drawer.setAttribute("aria-hidden", String(!state.menuOpen));
    if ("inert" in drawer) drawer.inert = !state.menuOpen;
  }
  if (overlay) overlay.hidden = !state.menuOpen;
  document.body.classList.toggle("menu-open", state.menuOpen);
  if (state.menuOpen && opts.focus !== false) {
    const target = drawer && (drawer.querySelector("[data-action='menu-close']") || drawer.querySelector("nav button"));
    if (target) setTimeout(() => target.focus(), 30);
  }
  if (!state.menuOpen && opts.returnFocus !== false && lastMenuTrigger && document.contains(lastMenuTrigger)) {
    lastMenuTrigger.focus();
  }
}
function openMenu(trigger) { lastMenuTrigger = trigger || $("#menu-toggle"); setMenu(true); }
function closeMenu(opts) { if (state.menuOpen) setMenu(false, opts); }
function toggleMenu(trigger) { if (state.menuOpen) closeMenu(); else openMenu(trigger); }

function renderApp() {
  if (!visibleTabs().some((t) => t.id === state.tab)) state.tab = "inicio";
  state.menuOpen = false;
  document.body.classList.remove("menu-open");
  const salonName = (state.salon && state.salon.name) || "Meu salão";
  const plan = currentPlan();
  const navBtn = (t) => '<button data-action="tab" data-tab="' + t.id + '"' + (state.tab === t.id ? ' aria-current="page"' : "") + '><span class="ic" aria-hidden="true">' + t.icon + "</span>" + esc(t.label) +
    (t.id === "conversas" && !featureEnabled("agente_24h") ? '<span class="nav-lock">Superior</span>' : "") + "</button>";
  const bottomTabs = visibleTabs().filter((t) => ["inicio", "agenda", "clientes", "servicos", "planos"].includes(t.id));
  appEl().innerHTML =
    '<div class="shell">' +
    '<div class="menu-overlay" id="menu-overlay" data-action="menu-overlay" hidden></div>' +
    '<aside class="side drawer" id="app-drawer" aria-label="Menu do painel" aria-hidden="true" inert>' +
    '<div class="brand">' + logoHtml(state.salon, "sm") + '<div class="grow"><b>Salão Agenda</b><span>' + esc(salonName) + "</span>" +
    (plan ? '<span class="badge gold-badge">Plano ' + esc(plan.name) + "</span>" : "") + "</div>" +
    '<button class="icon-btn drawer-close" data-action="menu-close" aria-label="Fechar menu">✕</button></div>' +
    "<nav aria-label=\"Navegação principal\">" + visibleTabs().map(navBtn).join("") + "</nav>" +
    '<div class="spacer"></div><div class="who">' + esc((state.user && state.user.name) || "") + "<br>" + esc((state.user && state.user.email) || "") +
    '<br><button class="btn btn-sm mt" data-action="logout">Sair</button></div></aside>' +
    '<main class="main" id="conteudo">' +
    '<div class="topbar">' +
    '<button class="icon-btn menu-toggle" id="menu-toggle" data-action="menu-toggle" aria-expanded="false" aria-controls="app-drawer" aria-label="Abrir menu">' +
    '<span class="hamburger" aria-hidden="true"><span></span><span></span><span></span></span></button>' +
    logoHtml(state.salon, "sm") +
    '<div class="grow"><div class="salon-name">' + esc(salonName) + '</div><div class="user-line">' + esc((state.user && state.user.name) || "") +
    (plan ? " · Plano " + esc(plan.name) : "") + "</div></div>" +
    (canSettings() ? '<button class="btn btn-sm topbar-plan" data-action="tab" data-tab="planos">Meu plano</button>' : "") +
    '<button class="btn btn-sm" data-action="logout">Sair</button></div>' +
    subscriptionBanner() +
    '<div id="page">' + loadingHtml() + "</div></main>" +
    '<nav class="bottom-nav" aria-label="Atalhos">' + bottomTabs.map(navBtn).join("") + "</nav></div>";
  renderPage();
}
function subscriptionBanner() {
  const sub = currentSubscription();
  if (!sub) return "";
  const plan = currentPlan();
  const ends = maintenanceEndsAt(sub);
  const days = sub.maintenanceDaysLeft != null ? Number(sub.maintenanceDaysLeft) : sub.daysLeft != null ? Number(sub.daysLeft) : daysUntil(ends);
  const status = String(sub.status || "").toLowerCase();
  if (status === "expired" || status === "past_due" || status === "overdue" || (days != null && days < 0 && plan && plan.maintenanceCents > 0)) {
    return '<div class="alert bad sub-banner"><span><strong>' +
      (plan && plan.maintenanceCents > 0 ? "A manutenção do plano " + esc(plan.name) + " venceu." : "Seu plano venceu.") +
      "</strong> Seus dados ficam guardados; renove para reativar os serviços do plano.</span>" +
      (canSettings() ? '<button class="btn btn-rose btn-sm" data-action="checkout-plan" data-type="maintenance" data-plan="' + esc(plan ? plan.id : "basico") + '">Renovar agora</button>' : "") + "</div>";
  }
  if ((status === "active" || status === "maintenance_due") && !sub.legacy && days != null && days <= 7 && ends) {
    return '<div class="alert warn sub-banner"><span>' +
      (plan && plan.maintenanceCents > 0
        ? "A manutenção do plano <strong>" + esc(plan.name) + "</strong> vence em <strong>" + days + (days === 1 ? " dia" : " dias") + "</strong> (" + fmtDate(ends) + ")."
        : "Seu plano vence em <strong>" + days + (days === 1 ? " dia" : " dias") + "</strong> (" + fmtDate(ends) + ").") +
      "</span>" +
      (canSettings() ? '<button class="btn btn-sm" data-action="tab" data-tab="planos">Ver planos</button>' : "") + "</div>";
  }
  return "";
}
async function loadCatalog(force) {
  if (!force && state.services.length && state.professionals.length) return;
  const [s, p, c, prod] = await Promise.all([
    api("/api/services"), api("/api/professionals"), api("/api/clients"),
    api("/api/products").catch(() => ({ products: [] })),
  ]);
  state.services = pickList(s, ["services"]);
  state.professionals = pickList(p, ["professionals"]);
  state.clients = pickList(c, ["clients"]);
  state.products = pickList(prod, ["products"]);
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
    else if (state.tab === "conversas") await pageConversations(page);
    else if (state.tab === "planos") await pagePlans(page);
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
    cardSectionHtml() +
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
  wireCardSection();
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

/* ---------------- Catálogo: serviços + produtos ---------------- */
const productById = (id) => state.products.find((p) => String(p.id) === String(id));
function catalogItemHtml(item, kind) {
  const isProduct = kind === "produto";
  const stock = item.stockQty != null ? item.stockQty : item.stock != null ? item.stock : item.quantity != null ? item.quantity : item.estoque;
  return '<article class="item catalog-item"><div class="main">' +
    '<div class="title">' + esc(item.name) +
    (item.active === false ? ' <span class="badge bad">Inativo</span>' : "") +
    (isProduct && stock != null && Number(stock) <= 0 ? ' <span class="badge warn">Sem estoque</span>' : "") + "</div>" +
    '<div class="meta">' + esc(item.category || "Geral") +
    (!isProduct && item.durationMin ? " · " + item.durationMin + " min" : "") +
    (isProduct && stock != null ? " · estoque: " + esc(stock) : "") +
    (!isProduct && item.professionalIds && item.professionalIds.length
      ? " · " + item.professionalIds.map((id) => esc((profById(id) || {}).name || "")).filter(Boolean).join(", ")
      : !isProduct ? " · toda a equipe" : "") +
    (item.description ? "<br>" + esc(item.description) : "") + "</div>" +
    '<div class="row mt"><button class="btn btn-sm" data-action="' + (isProduct ? "product-edit" : "service-edit") + '" data-id="' + item.id + '">Editar</button></div></div>' +
    '<strong class="catalog-price">' + money(item.priceCents) + "</strong></article>";
}
async function pageServices(page) {
  await loadCatalog(true);
  const q = state.catalogSearch.toLowerCase();
  const match = (item) => !q || (item.name + " " + (item.category || "") + " " + (item.description || "")).toLowerCase().includes(q);
  const services = state.services.filter(match);
  const products = state.products.filter(match);
  const group = (list) => {
    const byCat = {};
    list.forEach((s) => { const k = s.category || "Geral"; (byCat[k] = byCat[k] || []).push(s); });
    return byCat;
  };
  const grouped = (list, kind) => Object.keys(group(list)).sort().map((cat) =>
    '<section class="section"><h3 class="catalog-cat">' + esc(cat) + '</h3><div class="list">' +
    group(list)[cat].map((item) => catalogItemHtml(item, kind)).join("") + "</div></section>").join("");
  const view = state.catalogView;
  page.innerHTML = pageHead("Catálogo", "Serviços e produtos que aparecem na página pública do salão",
    '<div class="row"><button class="btn" data-action="product-new">+ Novo produto</button>' +
    '<button class="btn btn-rose" data-action="service-new">+ Novo serviço</button></div>') +
    '<div class="toolbar"><div class="seg" role="group" aria-label="Tipo de item do catálogo">' +
    [["servicos", "Serviços (" + state.services.length + ")"], ["produtos", "Produtos (" + state.products.length + ")"], ["todos", "Tudo"]]
      .map(([v, label]) => '<button data-action="catalog-view" data-view="' + v + '" aria-pressed="' + (view === v) + '">' + label + "</button>").join("") + "</div>" +
    '<input class="input" id="catalog-search" type="search" placeholder="Buscar no catálogo…" value="' + esc(state.catalogSearch) + '" aria-label="Buscar no catálogo"></div>' +
    ((view === "servicos" || view === "todos")
      ? '<h2 class="catalog-title">Serviços</h2>' + (services.length ? grouped(services, "servico")
        : emptyHtml("✂", q ? "Nenhum serviço encontrado" : "Nenhum serviço cadastrado", "Cadastre corte, coloração, manicure… para começar a agendar."))
      : "") +
    ((view === "produtos" || view === "todos")
      ? '<h2 class="catalog-title">Produtos</h2>' + (products.length ? grouped(products, "produto")
        : emptyHtml("✿", q ? "Nenhum produto encontrado" : "Nenhum produto cadastrado", "Cadastre shampoos, máscaras e kits para vender na página pública."))
      : "") +
    '<div class="alert info">O catálogo ativo aparece automaticamente no seu link público. Produto sem estoque continua visível com aviso, para a cliente perguntar pelo WhatsApp.</div>';
  const search = $("#catalog-search");
  search.addEventListener("input", () => {
    state.catalogSearch = search.value;
    clearTimeout(search._t);
    search._t = setTimeout(() => {
      const pos = search.selectionStart;
      pageServices(page).then(() => { const s2 = $("#catalog-search"); if (s2) { s2.focus(); s2.setSelectionRange(pos, pos); } });
    }, 350);
  });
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
    field("Descrição (aparece no catálogo público)", '<textarea class="input" name="description" maxlength="300" placeholder="Ex.: Inclui lavagem, corte e finalização.">' + esc(s.description || "") + "</textarea>") +
    '<div class="field"><label>Quem faz este serviço</label><div class="chips" id="svc-profs">' +
    state.professionals.map((p) => '<button type="button" class="chip" data-id="' + p.id + '" aria-pressed="' + ((s.professionalIds || []).map(String).includes(String(p.id))) + '">' + esc(p.name) + "</button>").join("") +
    '</div><span class="hint">Nenhuma marcada = toda a equipe faz.</span></div>' +
    '<label class="check"><input type="checkbox" name="active"' + (s.active === false ? "" : " checked") + "> Serviço ativo (aparece no agendamento e no catálogo)</label>" +
    '<div class="row mt" style="justify-content:space-between">' +
    (s.id ? '<button type="button" class="btn btn-danger" id="svc-delete">Excluir</button>' : "<span></span>") +
    '<span class="row"><button type="button" class="btn" data-action="modal-close">Cancelar</button><button class="btn btn-rose" type="submit">Salvar</button></span></div></form>');
  $$("#svc-profs .chip").forEach((chip) => chip.addEventListener("click", () => chip.setAttribute("aria-pressed", String(chip.getAttribute("aria-pressed") !== "true"))));
  if (s.id) $("#svc-delete").addEventListener("click", () => confirmModal("Excluir serviço?", '"' + s.name + '" será removido do catálogo.', "Excluir", async () => {
    await api("/api/services/" + s.id, { method: "DELETE" }); toast("Serviço excluído.", "ok"); renderPage();
  }, true));
  $("#form-service").addEventListener("submit", async (ev) => {
    ev.preventDefault(); setBusy(ev.target, true);
    try {
      const d = formData(ev.target);
      const payload = { name: d.name, category: d.category || "Geral", description: d.description || "", durationMin: Number(d.durationMin), priceCents: reaisToCents(d.price),
        professionalIds: $$("#svc-profs .chip[aria-pressed='true']").map((c) => c.dataset.id), active: !!ev.target.active.checked };
      if (s.id) await api("/api/services/" + s.id, { method: "PUT", body: payload });
      else await api("/api/services", { method: "POST", body: payload });
      closeModal(); toast("Serviço salvo!", "ok"); renderPage();
    } catch (e) { errToast(e); setBusy(ev.target, false); }
  });
}
function openProductModal(p) {
  p = p || {};
  const cats = Array.from(new Set(state.products.map((x) => x.category).filter(Boolean)));
  const stock = p.stockQty != null ? p.stockQty : p.stock != null ? p.stock : p.quantity != null ? p.quantity : "";
  openModal(p.id ? "Editar produto" : "Novo produto",
    '<form id="form-product">' +
    field("Nome do produto", input("name", 'required maxlength="100" placeholder="Ex.: Máscara de hidratação 300g" value="' + esc(p.name || "") + '"')) +
    '<div class="grid3">' +
    field("Categoria", input("category", 'maxlength="40" list="prod-cats" placeholder="Cuidados em casa" value="' + esc(p.category || "") + '"') + '<datalist id="prod-cats">' + cats.map((c) => '<option value="' + esc(c) + '">').join("") + "</datalist>") +
    field("Preço (R$)", input("price", 'inputmode="decimal" required value="' + centsToInput(p.priceCents || 0) + '"')) +
    field("Estoque", input("stock", 'type="number" min="0" step="1" placeholder="0" value="' + esc(stock) + '"')) + "</div>" +
    field("Descrição (aparece no catálogo público)", '<textarea class="input" name="description" maxlength="300" placeholder="Ex.: Para cabelos secos; retirada no salão ou reserva pelo WhatsApp.">' + esc(p.description || "") + "</textarea>") +
    '<label class="check"><input type="checkbox" name="active"' + (p.active === false ? "" : " checked") + "> Produto ativo (aparece no catálogo público)</label>" +
    '<div class="row mt" style="justify-content:space-between">' +
    (p.id ? '<button type="button" class="btn btn-danger" id="prod-delete">Excluir</button>' : "<span></span>") +
    '<span class="row"><button type="button" class="btn" data-action="modal-close">Cancelar</button><button class="btn btn-rose" type="submit">Salvar produto</button></span></div></form>');
  if (p.id) $("#prod-delete").addEventListener("click", () => confirmModal("Excluir produto?", '"' + p.name + '" será removido do catálogo.', "Excluir", async () => {
    await api("/api/products/" + p.id, { method: "DELETE" }); toast("Produto excluído.", "ok"); renderPage();
  }, true));
  $("#form-product").addEventListener("submit", async (ev) => {
    ev.preventDefault(); setBusy(ev.target, true);
    try {
      const d = formData(ev.target);
      const payload = { name: d.name, category: d.category || "Geral", description: d.description || "",
        priceCents: reaisToCents(d.price), stockQty: d.stock === "" ? null : Number(d.stock), active: !!ev.target.active.checked };
      if (p.id) await api("/api/products/" + p.id, { method: "PUT", body: payload });
      else await api("/api/products", { method: "POST", body: payload });
      closeModal(); toast("Produto salvo!", "ok"); state.catalogView = "produtos"; renderPage();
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
const DEFAULT_HOURS = {
  0: { closed: true, open: "09:00", close: "18:00", breakStart: "12:00", breakEnd: "13:00" },
  1: { closed: false, open: "09:00", close: "18:00", breakStart: "12:00", breakEnd: "13:00" },
  2: { closed: false, open: "09:00", close: "18:00", breakStart: "12:00", breakEnd: "13:00" },
  3: { closed: false, open: "09:00", close: "18:00", breakStart: "12:00", breakEnd: "13:00" },
  4: { closed: false, open: "09:00", close: "18:00", breakStart: "12:00", breakEnd: "13:00" },
  5: { closed: false, open: "09:00", close: "18:00", breakStart: "12:00", breakEnd: "13:00" },
  6: { closed: false, open: "09:00", close: "14:00", breakStart: "", breakEnd: "" },
};
function normClosedClient(v, fallback) {
  if (v === undefined || v === null || v === "") return !!fallback;
  if (typeof v === "string") return ["true", "1", "sim", "yes", "on"].includes(v.trim().toLowerCase());
  return !!v;
}
function hourValue(v, fallback) {
  if (typeof v === "number") return minToHHMM(v);
  return /^\d{1,2}:\d{2}$/.test(String(v || "")) ? String(v).padStart(5, "0") : fallback;
}
function normalizedHoursClient(hours) {
  const out = {};
  for (let day = 0; day <= 6; day++) {
    const raw = (hours && (hours[day] || hours[String(day)])) || {};
    const base = DEFAULT_HOURS[day];
    let closed;
    if (raw.closed !== undefined) closed = normClosedClient(raw.closed, base.closed);
    else if (raw.isOpen !== undefined) closed = !normClosedClient(raw.isOpen, !base.closed);
    else if (raw.openDay !== undefined) closed = !normClosedClient(raw.openDay, !base.closed);
    else if (raw.enabled !== undefined) closed = !normClosedClient(raw.enabled, !base.closed);
    else closed = base.closed;
    out[day] = {
      closed,
      open: hourValue(raw.open, base.open),
      close: hourValue(raw.close, base.close),
      breakStart: hourValue(raw.breakStart, ""),
      breakEnd: hourValue(raw.breakEnd, ""),
    };
  }
  return out;
}
function hoursDaySummary(h) {
  if (!h || h.closed) return "Fechado";
  return h.open + " às " + h.close + (h.breakStart && h.breakEnd ? " · intervalo " + h.breakStart + "–" + h.breakEnd : " · sem intervalo");
}
function hoursSummaryHtml(hours) {
  const h = normalizedHoursClient(hours);
  const groups = [];
  [1, 2, 3, 4, 5, 6, 0].forEach((day) => {
    const label = hoursDaySummary(h[day]);
    const last = groups[groups.length - 1];
    if (last && last.label === label && last.days[last.days.length - 1] === day - 1) last.days.push(day);
    else groups.push({ days: [day], label });
  });
  const short = ["dom", "seg", "ter", "qua", "qui", "sex", "sáb"];
  return groups.map((g) => {
    const when = g.days.length === 1 ? short[g.days[0]] : short[g.days[0]] + " a " + short[g.days[g.days.length - 1]];
    return "<strong>" + when + ":</strong> " + esc(g.label.toLowerCase());
  }).join(" · ");
}
function validateHoursClient(hours) {
  const h = normalizedHoursClient(hours);
  for (const day of [1, 2, 3, 4, 5, 6, 0]) {
    const d = h[day];
    if (d.closed) continue;
    if (!d.open || !d.close) return "Em " + DAY_NAMES[day] + ", informe a abertura e o fechamento.";
    if (hhmmToMin(d.close) <= hhmmToMin(d.open)) return "Em " + DAY_NAMES[day] + ", o fechamento precisa ser depois da abertura.";
    if ((d.breakStart && !d.breakEnd) || (!d.breakStart && d.breakEnd)) return "Em " + DAY_NAMES[day] + ", informe o início e o fim do intervalo, ou desmarque o intervalo.";
    if (d.breakStart && hhmmToMin(d.breakEnd) <= hhmmToMin(d.breakStart)) return "Em " + DAY_NAMES[day] + ", o fim do intervalo precisa ser depois do início.";
    if (d.breakStart && (hhmmToMin(d.breakStart) < hhmmToMin(d.open) || hhmmToMin(d.breakEnd) > hhmmToMin(d.close))) {
      return "Em " + DAY_NAMES[day] + ", o intervalo precisa ficar entre a abertura e o fechamento.";
    }
  }
  return "";
}
function hoursFieldsHtml(hours, prefix) {
  const normalized = normalizedHoursClient(hours);
  const rows = [1, 2, 3, 4, 5, 6, 0].map((day) => {
    const h = normalized[day];
    const isOpen = !h.closed;
    const hasBreak = !!(h.breakStart && h.breakEnd);
    const dis = isOpen ? "" : " disabled";
    const breakDis = isOpen && hasBreak ? "" : " disabled";
    return '<div class="hours-row' + (isOpen ? " is-open" : " is-closed") + '" data-hours-day="' + day + '">' +
      '<div class="hours-day-head"><div><strong>' + DAY_NAMES[day] + '</strong><span class="hours-status" data-hours-status>' + (isOpen ? "Aberto" : "Fechado") + "</span></div>" +
      '<label class="switch" aria-label="Abrir em ' + DAY_NAMES[day] + '"><input type="checkbox" role="switch" name="' + prefix + "-openDay-" + day + '" data-hours-open' + (isOpen ? " checked" : "") + '><span aria-hidden="true"></span></label></div>' +
      '<div class="hours-fields">' +
      '<label>Abre<input class="input" type="time" name="' + prefix + "-open-" + day + '" value="' + h.open + '"' + dis + "></label>" +
      '<label>Fecha<input class="input" type="time" name="' + prefix + "-close-" + day + '" value="' + h.close + '"' + dis + "></label>" +
      '<label class="hours-break-toggle"><span>Intervalo</span><span class="check-inline"><input type="checkbox" name="' + prefix + "-hasBreak-" + day + '" data-hours-break' + (hasBreak ? " checked" : "") + dis + "> almoço/pausa</span></label>" +
      '<label>Pausa início<input class="input" type="time" name="' + prefix + "-breakStart-" + day + '" value="' + (h.breakStart || "12:00") + '"' + breakDis + "></label>" +
      '<label>Pausa fim<input class="input" type="time" name="' + prefix + "-breakEnd-" + day + '" value="' + (h.breakEnd || "13:00") + '"' + breakDis + "></label>" +
      "</div>" +
      '<div class="hours-row-actions"><span data-hours-day-summary>' + esc(hoursDaySummary(h)) + '</span><span class="row">' +
      '<button type="button" class="linkbtn" data-hours-copy="weekdays" data-day="' + day + '">Copiar p/ seg–sex</button>' +
      '<button type="button" class="linkbtn" data-hours-copy="all" data-day="' + day + '">Copiar p/ todos</button></span></div></div>';
  }).join("");
  return '<div class="hours-editor" data-hours-editor="' + prefix + '">' +
    '<div class="hours-toolbar" aria-label="Atalhos de horários">' +
    '<button type="button" class="chip" data-hours-preset="padrao">Padrão: seg–sex 9h–18h, sáb 9h–14h</button>' +
    '<button type="button" class="chip" data-hours-preset="sem-interval">Seg–sex sem intervalo</button>' +
    '<button type="button" class="chip" data-hours-preset="todos">Todos os dias 9h–18h</button>' +
    '<button type="button" class="chip" data-hours-preset="fechar-fds">Fechar sábado e domingo</button></div>' +
    '<p class="small muted">Ligue o interruptor para abrir o dia. Desligado significa <strong>fechado</strong>. Depois clique em salvar.</p>' +
    rows +
    '<div class="hours-summary" data-hours-summary aria-live="polite"><strong>Resumo:</strong> ' + hoursSummaryHtml(normalized) + "</div>" +
    '<div class="alert bad" data-hours-error hidden></div></div>';
}
function readHours(form, prefix) {
  const hours = {};
  for (let day = 0; day <= 6; day++) {
    const get = (k) => { const el = form.elements[prefix + "-" + k + "-" + day]; return el ? el.value : ""; };
    const openEl = form.elements[prefix + "-openDay-" + day];
    const breakEl = form.elements[prefix + "-hasBreak-" + day];
    const hasBreak = !!(breakEl && breakEl.checked);
    hours[day] = {
      closed: !(openEl && openEl.checked),
      open: get("open") || "09:00",
      close: get("close") || "18:00",
      breakStart: hasBreak ? (get("breakStart") || null) : null,
      breakEnd: hasBreak ? (get("breakEnd") || null) : null,
    };
  }
  return hours;
}
function setHoursDay(form, prefix, day, value) {
  const h = normalizedHoursClient({ [day]: value })[day];
  const set = (k, v) => { const el = form.elements[prefix + "-" + k + "-" + day]; if (el) el.value = v; };
  const openEl = form.elements[prefix + "-openDay-" + day];
  const breakEl = form.elements[prefix + "-hasBreak-" + day];
  if (openEl) openEl.checked = !h.closed;
  if (breakEl) breakEl.checked = !!(h.breakStart && h.breakEnd);
  set("open", h.open); set("close", h.close);
  set("breakStart", h.breakStart || "12:00"); set("breakEnd", h.breakEnd || "13:00");
}
function refreshHoursEditor(form, prefix) {
  const root = $('[data-hours-editor="' + prefix + '"]', form);
  if (!root) return "";
  const hours = readHours(form, prefix);
  [1, 2, 3, 4, 5, 6, 0].forEach((day) => {
    const row = $('[data-hours-day="' + day + '"]', root);
    if (!row) return;
    const h = hours[day];
    const isOpen = !h.closed;
    const hasBreak = !!(h.breakStart && h.breakEnd);
    row.classList.toggle("is-open", isOpen);
    row.classList.toggle("is-closed", !isOpen);
    const status = $("[data-hours-status]", row);
    if (status) status.textContent = isOpen ? "Aberto" : "Fechado";
    ["open", "close", "hasBreak"].forEach((k) => {
      const el = form.elements[prefix + "-" + k + "-" + day];
      if (el) el.disabled = !isOpen;
    });
    ["breakStart", "breakEnd"].forEach((k) => {
      const el = form.elements[prefix + "-" + k + "-" + day];
      if (el) el.disabled = !(isOpen && hasBreak);
    });
    const summary = $("[data-hours-day-summary]", row);
    if (summary) summary.textContent = hoursDaySummary(h);
  });
  const summary = $("[data-hours-summary]", root);
  if (summary) summary.innerHTML = "<strong>Resumo:</strong> " + hoursSummaryHtml(hours);
  const error = validateHoursClient(hours);
  const errorBox = $("[data-hours-error]", root);
  if (errorBox) { errorBox.hidden = !error; errorBox.textContent = error; }
  return error;
}
function wireHoursEditor(form, prefix) {
  const root = $('[data-hours-editor="' + prefix + '"]', form);
  if (!root || root.dataset.wired) return;
  root.dataset.wired = "1";
  const changed = () => refreshHoursEditor(form, prefix);
  root.addEventListener("change", changed);
  root.addEventListener("input", changed);
  root.addEventListener("click", (ev) => {
    const copy = ev.target.closest("[data-hours-copy]");
    const preset = ev.target.closest("[data-hours-preset]");
    if (copy) {
      const sourceDay = Number(copy.dataset.day);
      const source = readHours(form, prefix)[sourceDay];
      const targets = copy.dataset.hoursCopy === "all" ? [0, 1, 2, 3, 4, 5, 6] : [1, 2, 3, 4, 5];
      targets.forEach((day) => setHoursDay(form, prefix, day, source));
      changed();
      toast(copy.dataset.hoursCopy === "all" ? "Horário copiado para todos os dias. Salve para confirmar." : "Horário copiado para segunda a sexta. Salve para confirmar.", "ok");
      return;
    }
    if (!preset) return;
    const kind = preset.dataset.hoursPreset;
    if (kind === "padrao") {
      for (let day = 0; day <= 6; day++) setHoursDay(form, prefix, day, DEFAULT_HOURS[day]);
    } else if (kind === "sem-interval") {
      [1, 2, 3, 4, 5].forEach((day) => setHoursDay(form, prefix, day, { closed: false, open: "09:00", close: "18:00", breakStart: "", breakEnd: "" }));
    } else if (kind === "todos") {
      for (let day = 0; day <= 6; day++) setHoursDay(form, prefix, day, { closed: false, open: "09:00", close: "18:00", breakStart: "12:00", breakEnd: "13:00" });
    } else if (kind === "fechar-fds") {
      [0, 6].forEach((day) => {
        const current = readHours(form, prefix)[day];
        setHoursDay(form, prefix, day, Object.assign({}, current, { closed: true }));
      });
    }
    changed();
    toast("Horários ajustados na tela. Clique em salvar para confirmar.", "ok");
  });
  refreshHoursEditor(form, prefix);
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
    '<div class="field"><label>Horários de trabalho</label>' +
    '<label class="check"><input type="checkbox" name="useSalonHours" id="prof-use-salon-hours"' + (!p.hours ? " checked" : "") + '> Usar os horários do salão</label>' +
    '<div id="prof-hours-editor"' + (!p.hours ? ' hidden' : '') + '>' + hoursFieldsHtml(p.hours || (state.salon && state.salon.hours), "ph") + '</div>' +
    '<span class="hint">Desmarque para definir dias/horários próprios ou folga semanal. Folgas pontuais: use “Bloquear / folga” na Agenda.</span></div>' +
    '<label class="check"><input type="checkbox" name="active"' + (p.active === false ? "" : " checked") + "> Profissional ativa</label>" +
    '<div class="row mt" style="justify-content:space-between">' +
    (p.id ? '<button type="button" class="btn btn-danger" id="prof-delete">Excluir</button>' : "<span></span>") +
    '<span class="row"><button type="button" class="btn" data-action="modal-close">Cancelar</button><button class="btn btn-rose" type="submit">Salvar</button></span></div></form>');
  $$("#prof-services .chip").forEach((chip) => chip.addEventListener("click", () => chip.setAttribute("aria-pressed", String(chip.getAttribute("aria-pressed") !== "true"))));
  wireHoursEditor($("#form-prof"), "ph");
  $("#prof-use-salon-hours").addEventListener("change", (ev) => { $("#prof-hours-editor").hidden = ev.target.checked; if (!ev.target.checked) refreshHoursEditor($("#form-prof"), "ph"); });
  if (p.id) $("#prof-delete").addEventListener("click", () => confirmModal("Excluir profissional?", '"' + p.name + '" será removida da equipe.', "Excluir", async () => {
    await api("/api/professionals/" + p.id, { method: "DELETE" }); toast("Profissional excluída.", "ok"); renderPage();
  }, true));
  $("#form-prof").addEventListener("submit", async (ev) => {
    ev.preventDefault(); setBusy(ev.target, true);
    try {
      const d = formData(ev.target);
      const payload = { name: d.name, specialties: d.specialties || "", commissionPct: Number(d.commissionPct) || 0, color: d.color,
        serviceIds: $$("#prof-services .chip[aria-pressed='true']").map((c) => c.dataset.id),
        hours: ev.target.useSalonHours.checked ? null : readHours(ev.target, "ph"), active: !!ev.target.active.checked };
      if (payload.hours) { const hoursError = validateHoursClient(payload.hours); if (hoursError) throw new Error(hoursError); }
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

/* ---------------- Automação de WhatsApp (com prévia, sem envio automático) ---------------- */
const WA_FLOWS = [
  { type: "confirmacao", title: "Confirmação do agendamento", when: "Logo depois de agendar", steps: ["Cliente agenda pelo link", "Você gera a confirmação aqui", "Confere a prévia e envia no WhatsApp"] },
  { type: "lembrete", title: "Lembrete do horário", when: "Na véspera ou no dia", steps: ["Veja os próximos agendamentos", "Gere o lembrete com data e hora", "Envie com um toque, sem digitar tudo"] },
  { type: "remarcacao", title: "Remarcação sem atrito", when: "Quando o horário muda", steps: ["Remarque na agenda", "Gere a mensagem com o novo horário", "Cliente confirma pelo WhatsApp"] },
  { type: "retorno", title: "Retorno de quem sumiu", when: "Clientes há tempos sem voltar", steps: ["Identifique quem está devendo uma visita", "Gere o convite de retorno", "Envie só para quem você escolher"] },
  { type: "aniversario", title: "Aniversário", when: "No mês do aniversário", steps: ["Veja aniversariantes no início", "Gere a mensagem de parabéns", "Convide para um cuidado especial"] },
];
async function pageMessages(page, preset) {
  await loadCatalog(true);
  const from = addDaysISO(todayISO(), -7), to = addDaysISO(todayISO(), 30);
  const appts = cacheAppts(await fetchAppointments(from, to));
  const active = appts.filter((a) => !["cancelado"].includes(a.status));
  const soon = active.filter((a) => ["agendado", "confirmado"].includes(a.status) && a.date >= todayISO()).slice(0, 8);
  page.innerHTML = pageHead("Automação de WhatsApp", "Templates, fluxos e lembretes prontos — você confere a prévia e envia. Nada é automático sem você ver.") +
    '<div class="alert info"><strong>Sem envio automático:</strong> o Salão Agenda monta a mensagem com nome, serviço, data e hora. Quem toca em enviar é você, no seu WhatsApp.</div>' +
    '<section class="section"><h2>Fluxos prontos</h2><div class="flow-grid">' +
    WA_FLOWS.map((f) => '<article class="card flow-card"><span class="badge rose">' + esc(f.when) + "</span><h3>" + esc(f.title) + "</h3>" +
      "<ol>" + f.steps.map((s) => "<li>" + esc(s) + "</li>").join("") + "</ol>" +
      '<button class="btn btn-sm btn-primary" data-action="msg-flow" data-type="' + f.type + '">Usar este fluxo</button></article>').join("") +
    "</div></section>" +
    '<section class="section"><h2>Lembretes próximos</h2>' +
    (soon.length ? '<div class="list">' + soon.map((a) =>
      '<article class="item"><div class="appt-time">' + minToHHMM(a.startMin) + "<small>" + esc(fmtDate(a.date)) + '</small></div><div class="main">' +
      '<div class="title">' + esc(a.clientName || "Cliente") + " " + statusBadge(a.status) + '</div><div class="meta">' +
      esc(a.serviceName || "Serviço") + " · " + esc(a.professionalName || "") + "</div>" +
      '<div class="row mt"><button class="btn btn-sm" data-action="msg-appt" data-id="' + a.id + '" data-type="lembrete">Gerar lembrete</button>' +
      '<button class="btn btn-sm" data-action="msg-appt" data-id="' + a.id + '" data-type="confirmacao">Confirmar</button></div></div></article>').join("") + "</div>"
      : emptyHtml("✉", "Nenhum lembrete próximo", "Quando houver agendamentos futuros, eles aparecem aqui.")) + "</section>" +
    '<section class="section card" id="msg-generator"><h2>Gerador de mensagens</h2>' +
    '<p class="small muted">Escolha o template, o agendamento ou a cliente, e edite a prévia antes de copiar ou abrir no WhatsApp.</p>' +
    '<form id="form-msg">' +
    field("Template", '<div class="chips" id="msg-types">' +
      Object.keys(MSG_TYPES).map((t, i) => '<button type="button" class="chip" data-type="' + t + '" aria-pressed="' + ((preset && preset.type ? preset.type === t : i === 0)) + '">' + MSG_TYPES[t] + "</button>").join("") + "</div>") +
    '<div class="grid2">' +
    field("Agendamento", '<select class="input" id="msg-appt"><option value="">— nenhum —</option>' +
      active.map((a) => '<option value="' + a.id + '"' + (preset && String(preset.appointmentId) === String(a.id) ? " selected" : "") + ">" + esc(fmtDate(a.date)) + " " + minToHHMM(a.startMin) + " · " + esc(a.clientName || "") + " · " + esc(a.serviceName || "") + "</option>").join("") + "</select>") +
    field("Cliente", '<select class="input" id="msg-client"><option value="">— nenhuma —</option>' +
      state.clients.map((c) => '<option value="' + c.id + '"' + (preset && String(preset.clientId) === String(c.id) ? " selected" : "") + ">" + esc(c.name) + "</option>").join("") + "</select>") + "</div>" +
    '<button class="btn btn-primary" type="submit">Gerar mensagem</button></form>' +
    '<div id="msg-result" class="mt"></div></section>';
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
  else if (preset && preset.type) {
    const gen = $("#msg-generator");
    if (gen) gen.scrollIntoView({ behavior: "smooth", block: "start" });
  }
}

/* ---------------- Painel de planos + cartão compartilhável ---------------- */
function planPanelCardHtml(plan, currentId) {
  const isCurrent = plan.id === currentId;
  const current = planById(currentId);
  const isUpgrade = current && plan.rank > current.rank;
  const isDowngrade = current && plan.rank < current.rank;
  let cta;
  if (isCurrent && plan.maintenanceCents > 0)
    cta = '<button class="btn btn-rose btn-block" data-action="checkout-plan" data-type="maintenance" data-plan="' + plan.id + '">Renovar manutenção — ' + money(plan.maintenanceCents) + "/mês</button>";
  else if (isCurrent)
    cta = '<button class="btn btn-block" disabled aria-disabled="true">Plano atual ativo</button>';
  else if (isUpgrade)
    cta = '<button class="btn ' + (plan.id === "empresarial" ? "btn-rose" : "btn-primary") + ' btn-block" data-action="checkout-plan" data-type="upgrade" data-plan="' + plan.id + '">Fazer upgrade — diferença de ' + money(plan.activationCents - current.activationCents) + "</button>" +
      '<p class="small muted plan-note">Upgrade paga só a diferença de ativação, com os primeiros 30 dias de manutenção incluídos.</p>';
  else if (isDowngrade)
    cta = '<button class="btn btn-block" disabled aria-disabled="true">Plano menor que o atual</button>' +
      '<p class="small muted plan-note">Para mudar para um plano menor, fale com o suporte.</p>';
  else
    cta = '<button class="btn btn-rose btn-block" data-action="checkout-plan" data-plan="' + plan.id + '">Ativar ' + esc(plan.name) + "</button>";
  return '<article class="plan-option' + (plan.id === "empresarial" ? " featured" : "") + (isCurrent ? " selected" : "") + '">' +
    (isCurrent ? '<span class="plan-flag current">Seu plano atual</span>' : plan.id === "empresarial" ? '<span class="plan-flag">Mais escolhido</span>' : "") +
    '<p class="plan-kicker">Plano</p><h3>' + esc(plan.name) + "</h3>" +
    '<p class="plan-tagline">' + esc(plan.tagline) + "</p>" +
    '<div class="plan-amount"><strong>' + money(plan.activationCents) + "</strong><span>" + esc(plan.activationLabel) + "</span></div>" +
    (plan.maintenanceCents > 0
      ? '<p class="plan-maintenance">+ <strong>' + money(plan.maintenanceCents) + "/mês</strong> de manutenção</p>"
      : '<p class="plan-maintenance"><strong>Sem mensalidade</strong> de manutenção</p>') +
    '<ul class="plan-features">' + plan.highlights.map((h) => "<li>" + esc(h) + "</li>").join("") + "</ul>" + cta + "</article>";
}
function deploymentSectionHtml(data) {
  const dep = deploymentOf(data);
  const items = [
    { title: "Domínio próprio", icon: "◎", key: "dominio", value: dep.domain, hint: "Endereço profissional do seu salão." },
    { title: "Site do salão", icon: "▦", key: "site", value: dep.site, hint: "Página profissional ligada à agenda e ao catálogo." },
    { title: "SEO no Google", icon: "⌕", key: "seo", value: dep.seo, hint: "Estrutura para aparecer nas buscas locais." },
  ];
  return '<section class="section card"><div class="row between"><div><h2>Implantação: domínio, site e SEO</h2>' +
    '<p class="small muted">Acompanhe o andamento sem precisar perguntar. Quando algo ficar pronto, o status muda aqui.</p></div>' +
    (featureEnabled("site") ? "" : '<button class="btn btn-sm btn-primary" data-action="checkout-plan" data-type="upgrade" data-plan="empresarial">Conhecer o Empresarial</button>') + "</div>" +
    '<div class="deploy-grid">' + items.map((item) => {
      const st = deploymentItem(item.value, item.key);
      return '<article class="deploy-card"><span class="benefit-ic" aria-hidden="true">' + item.icon + "</span><h3>" + esc(item.title) + "</h3>" +
        '<p class="small muted">' + esc(item.hint) + '</p><span class="badge ' + st.cls + '">' + esc(st.label) + "</span>" +
        (st.detail ? '<p class="small deploy-detail">' + (st.url ? '<a href="' + esc(st.url) + '" target="_blank" rel="noopener">' + esc(st.detail) + "</a>" : esc(st.detail)) + "</p>" : "") +
        "</article>";
    }).join("") + "</div></section>";
}
async function pagePlans(page) {
  const [data, ordersData] = await Promise.all([
    api("/api/subscription").catch(() => ({})),
    api("/api/orders").catch(() => ({ orders: [] })),
    loadPlans(),
  ]);
  if (data.subscription) state.subscription = data.subscription;
  if (data.deployment) state.deployment = data.deployment;
  const sub = currentSubscription() || {};
  const plan = currentPlan();
  const status = subStatus(sub);
  const ends = maintenanceEndsAt(sub);
  const days = sub.maintenanceDaysLeft != null ? Number(sub.maintenanceDaysLeft) : sub.daysLeft != null ? Number(sub.daysLeft) : daysUntil(ends);
  const orders = pickList(ordersData, ["orders"]);
  const maintenanceAlert = (() => {
    if (!plan || plan.maintenanceCents <= 0) {
      if (plan) return '<div class="alert ok">Plano <strong>' + esc(plan.name) + "</strong> sem mensalidade de manutenção. Você não recebe cobrança mensal por ele.</div>";
      return '<div class="alert warn">Nenhum plano ativo identificado. Escolha um plano abaixo para ativar.</div>';
    }
    if (days != null && days < 0)
      return '<div class="alert bad"><strong>Manutenção vencida há ' + Math.abs(days) + (Math.abs(days) === 1 ? " dia" : " dias") + "</strong> (venceu em " + fmtDate(ends) + "). Renove para reativar agente, domínio, site e SEO. Agenda, catálogo e WhatsApp continuam funcionando.</div>";
    if (days != null && days <= 7)
      return '<div class="alert warn"><strong>Manutenção vence em ' + days + (days === 1 ? " dia" : " dias") + "</strong> (" + fmtDate(ends) + ", " + money(plan.maintenanceCents) + "/mês). Renove antes para não pausar os serviços contínuos.</div>";
    if (ends)
      return '<div class="alert ok">Manutenção em dia: próxima cobrança/vencimento em <strong>' + fmtDate(ends) + "</strong>" + (days != null ? " (" + days + " dias)" : "") + ".</div>";
    return '<div class="alert info">Manutenção de <strong>' + money(plan.maintenanceCents) + "/mês</strong>. Assim que a data de vencimento for registrada, ela aparece aqui com alerta antecipado.</div>";
  })();
  page.innerHTML = pageHead("Planos", "Seu plano, manutenção, recursos liberados e implantação") +
    '<section class="section card plan-card current-plan"><div class="row between"><div>' +
    '<p class="plan-kicker">Plano atual</p><h2>' + esc(plan ? plan.name : "Sem plano ativo") + ' <span class="badge ' + status.cls + '">' + esc(status.label) + "</span></h2>" +
    '<p class="muted">' + esc(plan ? plan.tagline : "Ative um plano para liberar agenda, catálogo e link público.") + "</p>" +
    (ends ? '<p class="small">Manutenção/vencimento: <strong>' + fmtDate(ends) + "</strong>" + (days != null ? " · " + (days >= 0 ? days + (days === 1 ? " dia restante" : " dias restantes") : "vencido há " + Math.abs(days) + " dias") : "") + "</p>" : "") +
    (sub.legacy ? '<p class="small muted">Sua conta é anterior aos planos atuais e continua ativa; ao fazer upgrade, passa a valer o novo plano.</p>' : "") +
    '</div><div class="plan-price"><strong>' + esc(plan ? planShortPrice(plan) : "—") + "</strong><span>" +
    esc(plan ? (plan.maintenanceCents > 0 ? "ativação + manutenção" : "pagamento único") : "") + "</span></div></div>" +
    maintenanceAlert +
    (Array.isArray(sub.alerts) && sub.alerts.length
      ? sub.alerts.filter((a) => a && a.message).map((a) =>
          '<div class="alert ' + (a.level === "critical" ? "bad" : a.level === "warning" ? "warn" : "info") + '">' + esc(a.message) + "</div>").join("")
      : "") +
    '<div class="row">' +
    (plan && plan.maintenanceCents > 0 ? '<button class="btn btn-rose" data-action="checkout-plan" data-type="maintenance" data-plan="' + plan.id + '">Renovar manutenção — ' + money(plan.maintenanceCents) + "/mês</button>" : "") +
    (plan && plan.rank < 3 ? '<button class="btn btn-primary" data-action="checkout-plan" data-type="upgrade" data-plan="' + (plan.rank === 1 ? "empresarial" : "enterprise") + '">Fazer upgrade para ' + (plan.rank === 1 ? "Empresarial" : "Enterprise") + " — diferença de " + money((plan.rank === 1 ? 30000 : 60000) - plan.activationCents) + "</button>" : "") +
    '<span class="small muted">Pagamento via checkout seguro da InfinitePay (Pix ou cartão).</span></div></section>' +
    '<section class="section"><div class="section-head left"><h2>Comparar e mudar de plano</h2>' +
    '<p class="muted">Básico R$ 100,00 único · Empresarial R$ 300,00 + R$ 99,00/mês · Enterprise R$ 600,00 + R$ 197,00/mês.</p></div>' +
    '<div class="plans-grid">' + state.plans.map((p) => planPanelCardHtml(p, plan ? plan.id : "")).join("") + "</div>" +
    planComparisonHtml() + "</section>" +
    '<section class="section card"><h2>Recursos do seu plano</h2><div class="feature-grid">' +
    FEATURE_CATALOG.map((f) => {
      const on = featureEnabled(f.key);
      const needed = state.plans.find((p) => p.rank === f.minRank);
      return '<article class="feature-item ' + (on ? "on" : "off") + '"><span class="feature-state" aria-hidden="true">' + (on ? "✓" : "🔒") + "</span><div>" +
        "<strong>" + esc(f.label) + '</strong><p class="small muted">' + esc(f.desc) + "</p>" +
        (on ? '<span class="badge ok">Liberado</span>'
          : '<span class="badge">Bloqueado</span> ' + (needed ? '<button class="linkbtn" data-action="checkout-plan" data-type="upgrade" data-plan="' + needed.id + '">Liberar no ' + esc(needed.name) + "</button>" : "")) +
        "</div></article>";
    }).join("") + "</div></section>" +
    deploymentSectionHtml(data) +
    cardSectionHtml() +
    '<section class="section card"><h2>Histórico de pagamentos</h2>' +
    (orders.length
      ? '<div class="list">' + orders.map((o) => {
          const oPlan = planById(o.planId || o.plan_id || "");
          return '<div class="item"><div class="main"><div class="title">' + money(o.amountCents) + " · " +
            esc({ paid: "Pago", pending: "Aguardando", payment_not_confirmed: "Não confirmado", refunded: "Estornado", canceled: "Cancelado", checkout_error: "Checkout não abriu" }[o.status] || "Atualizando") +
            (oPlan ? ' <span class="badge rose">Plano ' + esc(oPlan.name) + "</span>" : "") +
            '</div><div class="meta">' + fmtDate(o.paidAt || o.createdAt) + (o.order_nsu ? " · pedido " + esc(o.order_nsu) : "") + "</div></div></div>";
        }).join("") + "</div>"
      : emptyHtml("◆", "Nenhum pagamento ainda", "Quando você ativar, renovar ou fazer upgrade, o histórico aparece aqui.")) +
    "</section>";
  wireCardSection();
}

/* ---------------- Conversas do agente 24h ---------------- */
function conversationMessages(c) {
  const raw = c.messages || c.history || c.turns || [];
  if (Array.isArray(raw) && raw.length) return raw.map((m) => ({
    role: String(m.role || m.from || m.sender || "").toLowerCase(),
    text: m.text || m.message || m.content || "",
    at: m.createdAt || m.at || m.time || "",
  })).filter((m) => m.text);
  const out = [];
  if (c.question || c.lastQuestion || c.message) out.push({ role: "user", text: c.question || c.lastQuestion || c.message, at: c.createdAt || "" });
  if (c.answer || c.reply || c.lastAnswer) out.push({ role: "assistant", text: c.answer || c.reply || c.lastAnswer, at: c.answeredAt || "" });
  return out;
}
const conversationUnanswered = (c) =>
  c.unanswered === true || c.needsReply === true || c.answered === false ||
  ["unanswered", "pending", "sem_resposta", "aguardando"].includes(String(c.status || "").toLowerCase()) ||
  !conversationMessages(c).some((m) => ["assistant", "agent", "bot", "agente"].includes(m.role));
async function pageConversations(page) {
  if (!featureEnabled("agente_24h")) {
    page.innerHTML = pageHead("Conversas do agente", "Atendimento 24h no link público") +
      '<section class="card locked-card"><span class="benefit-ic" aria-hidden="true">◐</span>' +
      "<h2>Agente 24h é dos planos superiores</h2>" +
      '<p class="muted">No seu plano atual, o link público agenda e mostra o catálogo, mas não conversa sozinho. ' +
      "Nos planos <strong>Empresarial</strong> e <strong>Enterprise</strong>, o agente responde dúvidas a qualquer hora e as conversas — inclusive perguntas sem resposta — aparecem aqui.</p>" +
      '<div class="row"><button class="btn btn-rose" data-action="checkout-plan" data-type="upgrade" data-plan="empresarial">Ativar Empresarial — R$ 300,00 + R$ 99,00/mês</button>' +
      '<button class="btn" data-action="tab" data-tab="planos">Comparar planos</button></div></section>';
    return;
  }
  let data = null, loadError = null;
  for (const path of ["/api/agent/conversations", "/api/conversations"]) {
    try { data = await api(path); break; }
    catch (e) { loadError = e; if (e.status !== 404) break; }
  }
  const conversations = data ? pickList(data, ["conversations", "items"]) : [];
  const explicitUnanswered = data ? pickList(data.unanswered || data.pendingQuestions || data.questions, ["questions", "items"]) : [];
  const unanswered = explicitUnanswered.length ? explicitUnanswered : conversations.filter(conversationUnanswered);
  const answered = conversations.filter((c) => !conversationUnanswered(c));
  const convHtml = (c) => {
    const msgs = conversationMessages(c);
    const name = c.clientName || c.name || c.visitorName || "Visitante do link público";
    const phone = c.whatsapp || c.phone || c.clientWhatsapp || "";
    const when = c.updatedAt || c.lastMessageAt || c.createdAt || "";
    const firstQuestion = (msgs.find((m) => ["user", "client", "cliente", "visitor"].includes(m.role)) || msgs[0] || {}).text || c.question || "";
    return '<article class="item conversation"><div class="avatar" aria-hidden="true">' + esc(initials(name)) + '</div><div class="main">' +
      '<div class="title">' + esc(name) + " " + (conversationUnanswered(c) ? '<span class="badge warn">Sem resposta</span>' : '<span class="badge ok">Respondida</span>') + "</div>" +
      '<div class="meta">' + (when ? esc(fmtDate(when)) + " · " : "") + esc(firstQuestion) + "</div>" +
      (msgs.length ? '<details class="conv-details"><summary>Ver conversa (' + msgs.length + (msgs.length === 1 ? " mensagem" : " mensagens") + ')</summary><div class="conv-thread">' +
        msgs.map((m) => {
          const mine = ["assistant", "agent", "bot", "agente"].includes(m.role);
          return '<div class="conv-msg ' + (mine ? "agent" : "client") + '"><span>' + (mine ? "Agente" : "Cliente") + "</span><p>" + esc(m.text) + "</p></div>";
        }).join("") + "</div></details>" : "") +
      '<div class="row mt">' +
      (phone ? '<a class="btn btn-sm btn-rose" href="' + waLink(phone, "Olá! Vi sua pergunta no nosso link e já te respondo: " + firstQuestion) + '" target="_blank" rel="noopener">Responder no WhatsApp</a>' : "") +
      (firstQuestion ? '<button class="btn btn-sm" data-action="copy-text" data-text="' + esc(firstQuestion) + '">Copiar pergunta</button>' : "") +
      "</div></div></article>";
  };
  page.innerHTML = pageHead("Conversas do agente", "O que perguntaram no link público — e o que ficou sem resposta",
    '<button class="btn" data-action="retry">Atualizar</button>') +
    '<div class="kpi-grid mb">' +
    '<div class="kpi"><div class="label">Conversas</div><div class="value">' + conversations.length + '</div><div class="sub">registradas pelo agente</div></div>' +
    '<div class="kpi"><div class="label">Sem resposta</div><div class="value">' + unanswered.length + '</div><div class="sub">precisam da sua atenção</div></div>' +
    '<div class="kpi"><div class="label">Respondidas</div><div class="value">' + answered.length + '</div><div class="sub">pelo agente 24h</div></div></div>' +
    (loadError && !data ? '<div class="alert info">O registro de conversas ainda não está disponível nesta conta. Assim que o agente receber perguntas no link público, elas aparecem aqui — inclusive as que ele não souber responder.</div>' : "") +
    '<section class="section"><h2>Perguntas sem resposta</h2>' +
    (unanswered.length ? '<div class="list">' + unanswered.map(convHtml).join("") + "</div>"
      : emptyHtml("✓", "Nenhuma pergunta sem resposta", "O agente está dando conta das dúvidas do link público.")) + "</section>" +
    '<section class="section"><h2>Todas as conversas</h2>' +
    (conversations.length ? '<div class="list">' + conversations.map(convHtml).join("") + "</div>"
      : emptyHtml("◐", "Nenhuma conversa ainda", "Compartilhe seu link público: quando alguém perguntar ao agente, a conversa aparece aqui.")) + "</section>";
}

function cardSectionHtml() {
  const s = state.salon || {};
  const publicUrl = location.origin + "/agendar/" + (s.slug || "");
  return '<section class="section card"><h2>Cartão da sua agenda</h2>' +
    '<p class="small muted">Envie o cartão com capa, logo, suas cores e QR Code, ou cole o link no WhatsApp/redes: a prévia aparece em formato de cartão. Nada é enviado automaticamente — você escolhe a conversa e confirma o envio.</p>' +
    '<div class="card-preview' + (s.coverDataUrl ? " has-cover" : "") + '" id="card-preview" style="' + themeStyle(s.theme) + '">' +
    (s.coverDataUrl ? '<img class="card-cover" src="' + s.coverDataUrl + '" alt="">' : "") + logoHtml(s) +
    "<strong>" + esc(s.name || "Meu salão") + "</strong><span>Agende seu horário</span>" +
    '<span class="card-url">' + esc(publicUrl.replace(/^https?:\/\//, "")) + "</span></div>" +
    '<div class="copy-row mt"><input class="input" id="public-url" readonly value="' + esc(publicUrl) + '" aria-label="Link público">' +
    '<button class="btn btn-primary" id="copy-public">Copiar link</button></div>' +
    '<div class="row mt"><button class="btn btn-rose" id="card-share">Enviar cartão da agenda</button>' +
    '<button class="btn" id="card-download">Baixar cartão PNG</button>' +
    '<button class="btn" id="card-copy-text">Copiar texto do convite</button>' +
    '<a class="btn" id="card-wa" target="_blank" rel="noopener">WhatsApp (só texto)</a>' +
    '<a class="btn btn-sm" href="' + esc(publicUrl) + '" target="_blank" rel="noopener">Abrir página do salão</a></div>' +
    '<div id="card-share-help" class="alert info mt" hidden></div></section>';
}

// Sem cache: capa, logo, cores, nome, slug e WhatsApp podem ter acabado de
// mudar; baixar/compartilhar sempre busca os dados atuais do cartão.
async function fetchCardData() {
  return api("/api/salon/card", { cache: "no-store" });
}
function loadImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = reject;
    img.src = src;
  });
}
function wrapText(ctx, text, x, y, maxWidth, lineHeight, maxLines) {
  const words = String(text || "").split(/\s+/);
  const lines = [];
  let line = "";
  for (const w of words) {
    const test = line ? line + " " + w : w;
    if (ctx.measureText(test).width > maxWidth && line) { lines.push(line); line = w; }
    else line = test;
    if (lines.length >= maxLines) break;
  }
  if (line && lines.length < maxLines) lines.push(line);
  lines.forEach((l, i) => ctx.fillText(l, x, y + i * lineHeight));
  return y + lines.length * lineHeight;
}
// Cartão PNG 1080x1350 (formato de post/story) com logo, QR e link.
async function generateCardPng(cardData) {
  const data = cardData || await fetchCardData();
  const salon = data.salon || {};
  const W = 1080, H = 1350;
  const canvas = document.createElement("canvas");
  canvas.width = W; canvas.height = H;
  const ctx = canvas.getContext("2d");
  const theme = themeOf(salon.theme);
  const grad = ctx.createLinearGradient(0, 0, W, H);
  grad.addColorStop(0, theme.primary); grad.addColorStop(0.6, mixHex(theme.primary, theme.accent, 0.45)); grad.addColorStop(1, mixHex(theme.primary, theme.accent, 0.75));
  ctx.fillStyle = grad; ctx.fillRect(0, 0, W, H);
  const hasCover = Boolean(salon.coverDataUrl);
  if (hasCover) {
    try {
      const coverImg = await loadImage(salon.coverDataUrl);
      const bannerH = 400;
      const scale = Math.max(W / coverImg.naturalWidth, bannerH / coverImg.naturalHeight);
      const w = coverImg.naturalWidth * scale, h = coverImg.naturalHeight * scale;
      ctx.save(); ctx.beginPath(); ctx.rect(0, 0, W, bannerH); ctx.clip();
      ctx.drawImage(coverImg, (W - w) / 2, (bannerH - h) / 2, w, h);
      const shade = ctx.createLinearGradient(0, 0, 0, bannerH);
      shade.addColorStop(0, "rgba(0,0,0,0.08)"); shade.addColorStop(1, "rgba(0,0,0,0.42)");
      ctx.fillStyle = shade; ctx.fillRect(0, 0, W, bannerH);
      ctx.restore();
    } catch (e) { /* sem capa legível, segue só com as cores */ }
  }
  ctx.strokeStyle = mixHex(theme.accent, "#ffffff", 0.38); ctx.lineWidth = 6;
  ctx.strokeRect(36, 36, W - 72, H - 72);
  ctx.textAlign = "center";
  // Logo circular ou inicial (sobre a capa, quando houver)
  const cx = W / 2, cy = hasCover ? 400 : 250, r = hasCover ? 108 : 130;
  ctx.save();
  ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.closePath(); ctx.clip();
  let logoImg = null;
  if (salon.logoDataUrl) {
    try { logoImg = await loadImage(salon.logoDataUrl); } catch (e) { logoImg = null; }
  }
  if (logoImg) {
    const scale = Math.max((r * 2) / logoImg.naturalWidth, (r * 2) / logoImg.naturalHeight);
    const w = logoImg.naturalWidth * scale, h = logoImg.naturalHeight * scale;
    ctx.drawImage(logoImg, cx - w / 2, cy - h / 2, w, h);
  } else {
    ctx.fillStyle = theme.background; ctx.fillRect(cx - r, cy - r, r * 2, r * 2);
    ctx.fillStyle = theme.primary;
    ctx.font = "150px Georgia, serif";
    ctx.textBaseline = "middle";
    ctx.fillText(initials(salon.name || "S").slice(0, 1), cx, cy + 8);
  }
  ctx.restore();
  ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.strokeStyle = mixHex(theme.accent, "#ffffff", 0.38); ctx.lineWidth = 5; ctx.stroke();
  ctx.textBaseline = "alphabetic";
  ctx.fillStyle = theme.onPrimary;
  ctx.font = "bold 76px Georgia, serif";
  let y = wrapText(ctx, salon.name || "Meu salão", cx, hasCover ? 600 : 500, W - 180, 88, 2);
  ctx.fillStyle = mixHex(theme.onPrimary, theme.accent, 0.45);
  ctx.font = "52px Georgia, serif";
  ctx.fillText("Agende seu horário", cx, y + 30);
  // QR em caixa branca; tamanho dinâmico para nome em 2 linhas + capa +
  // URL + WhatsApp caberem sem cortar o rodapé do cartão 1080x1350.
  const qrY = y + (hasCover ? 70 : 90);
  const footerReserve = salon.whatsapp ? 230 : 165;
  const qrSize = Math.max(260, Math.min(hasCover ? 350 : 430, H - footerReserve - qrY));
  const qrX = cx - qrSize / 2;
  ctx.fillStyle = "#ffffff";
  const rad = 36;
  ctx.beginPath();
  ctx.roundRect(qrX - 28, qrY - 28, qrSize + 56, qrSize + 56, rad);
  ctx.fill();
  if (!data.qrSvg || !data.publicUrl) throw new Error("Não foi possível gerar o QR Code do cartão agora. Tente de novo em instantes.");
  const qrImg = await loadImage("data:image/svg+xml;charset=utf-8," + encodeURIComponent(data.qrSvg));
  ctx.drawImage(qrImg, qrX, qrY, qrSize, qrSize);
  ctx.fillStyle = theme.onPrimary;
  ctx.font = "bold 38px Arial, sans-serif";
  wrapText(ctx, String(data.publicUrl).replace(/^https?:\/\//, ""), cx, qrY + qrSize + 96, W - 160, 46, 2);
  if (salon.whatsapp) {
    ctx.fillStyle = mixHex(theme.onPrimary, theme.accent, 0.3);
    ctx.font = "38px Arial, sans-serif";
    const d = digits(salon.whatsapp);
    const label = d.length >= 10 ? "(" + d.slice(-11, -9) + ") " + d.slice(-9, -4) + "-" + d.slice(-4) : d;
    ctx.fillText("WhatsApp " + label, cx, H - 90);
  }
  return new Promise((resolve) => canvas.toBlob(resolve, "image/png"));
}
function downloadCardBlob(blob, fileName) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = fileName;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 3000);
}
function wireCardSection() {
  const copyBtn = $("#copy-public");
  if (copyBtn) copyBtn.addEventListener("click", () => copyText($("#public-url").value, "Link copiado! Cole no WhatsApp: a prévia vai em formato de cartão."));
  const wa = $("#card-wa");
  if (wa) {
    fetchCardData().then((d) => { wa.href = d.whatsappShareUrl; }).catch(() => { wa.remove(); });
  }
  const copyTextBtn = $("#card-copy-text");
  if (copyTextBtn) copyTextBtn.addEventListener("click", async () => {
    copyTextBtn.disabled = true;
    try {
      const data = await fetchCardData();
      await copyText(data.shareText, "Texto do convite copiado!");
    } catch (e) { errToast(e); } finally { copyTextBtn.disabled = false; }
  });
  const download = $("#card-download");
  if (download) download.addEventListener("click", async () => {
    download.disabled = true;
    try {
      const data = await fetchCardData();
      const blob = await generateCardPng(data);
      downloadCardBlob(blob, (data.share && data.share.fileName) || ("cartao-" + ((data.salon && data.salon.slug) || "salao") + ".png"));
      toast("Cartão baixado! Compartilhe onde quiser ✿", "ok");
    } catch (e) { errToast(e); } finally { download.disabled = false; }
  });
  const share = $("#card-share");
  if (share) share.addEventListener("click", async () => {
    share.disabled = true;
    const help = $("#card-share-help");
    try {
      const data = await fetchCardData();
      const blob = await generateCardPng(data);
      const fileName = (data.share && data.share.fileName) || ("cartao-" + ((data.salon && data.salon.slug) || "salao") + ".png");
      const file = new File([blob], fileName, { type: "image/png" });
      const payload = { files: [file], title: (data.share && data.share.title) || data.salon.name, text: data.shareText };
      if (navigator.canShare && navigator.canShare({ files: [file] }) && navigator.share) {
        await navigator.share(payload);
        toast("Cartão pronto para enviar ✿", "ok");
      } else {
        // Sem compartilhamento de arquivo (comum no computador): baixa o
        // PNG, copia o texto e explica o passo manual. Sem envio automático.
        downloadCardBlob(blob, fileName);
        await copyText(data.shareText, "Cartão baixado e texto copiado!");
        if (help) {
          help.hidden = false;
          help.innerHTML = "<strong>Seu aparelho não compartilha imagem direto daqui.</strong> Baixei o cartão PNG e copiei o texto do convite. Abra o WhatsApp, escolha a conversa, anexe o PNG baixado e cole o texto. Ou cole só o link: a prévia aparece em formato de cartão.";
        }
      }
    } catch (e) { if (!e || e.name !== "AbortError") errToast(e); }
    finally { share.disabled = false; }
  });
}

/* ---------------- Configurações ---------------- */
async function pageSettings(page) {
  const salon = await api("/api/salon");
  state.salon = Object.assign({}, state.salon, salon.salon || salon);
  const s = state.salon;
  const settingsIdentityDraft = { coverDataUrl: s.coverDataUrl || "", theme: themeOf(s.theme), coverTouched: false, themeTouched: false };
  const publicUrl = location.origin + "/agendar/" + (s.slug || "");
  page.innerHTML = pageHead("Configurações", "Identidade visual, dados do salão, horários, regras e equipe") +
    cardSectionHtml() +
    '<section class="section card"><h2>Identidade visual</h2>' +
    '<p class="small muted">Logo, foto de capa e cores aparecem no link público, no catálogo, no agente 24h e no cartão. Confira a prévia e salve.</p>' +
    '<div class="logo-upload"><div id="settings-logo-preview">' + logoHtml(s) + "</div><div>" +
    field("Trocar logo", '<input class="input" type="file" id="settings-logo" accept="image/png,image/jpeg,image/webp">', "Aparece no painel, na página pública e no cartão. A gente redimensiona para você.") +
    (s.logoDataUrl ? '<button class="btn btn-sm btn-danger" id="logo-remove" type="button">Remover logo</button>' : "") +
    "</div></div>" +
    identityEditorHtml("settings", settingsIdentityDraft, s.name, s.logoDataUrl) +
    '<button class="btn btn-rose mt" type="button" id="identity-save">Salvar capa e cores</button></section>' +
    '<form id="form-salon"><section class="section card"><h2>Dados do salão</h2>' +
    '<div class="grid2">' + field("Nome do salão", input("name", 'required maxlength="80" value="' + esc(s.name || "") + '"')) +
    field("Link (slug)", input("slug", 'maxlength="50" value="' + esc(s.slug || "") + '"'), "Mudar o link quebra o endereço antigo já compartilhado.") + "</div>" +
    field("Endereço", input("address", 'maxlength="160" placeholder="Rua, número, bairro, cidade" value="' + esc(s.address || "") + '"')) +
    '<div class="grid2">' + field("WhatsApp do salão", input("whatsapp", 'type="tel" inputmode="tel" placeholder="(92) 99999-9999" value="' + esc(s.whatsapp || "") + '"')) +
    field("Instagram", input("instagram", 'maxlength="60" placeholder="@seusalao" value="' + esc(s.instagram || "") + '"')) + "</div></section>" +
    '<section class="section card"><h2>Horários de funcionamento</h2>' + hoursFieldsHtml(s.hours, "sh") + '<button class="btn btn-rose mt" type="submit">Salvar horários</button></section>' +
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

  wireCardSection();
  wireIdentityEditor("settings", settingsIdentityDraft, {
    name: () => s.name || "Seu salão",
    logo: () => s.logoDataUrl || "",
  });
  $("#identity-save").addEventListener("click", async (ev) => {
    ev.target.disabled = true;
    try {
      const payload = { theme: validateThemeClient(settingsIdentityDraft.theme) };
      if (settingsIdentityDraft.coverTouched) payload.coverDataUrl = settingsIdentityDraft.coverDataUrl || "";
      const saved = await api("/api/salon", { method: "PUT", body: payload });
      state.salon = Object.assign({}, state.salon, saved.salon || saved);
      toast("Identidade visual salva! Capa e cores já estão no seu link e no cartão.", "ok");
      renderApp();
    } catch (e) { errToast(e); ev.target.disabled = false; }
  });
  const settingsLogoDraft = { logoDataUrl: "" };
  wireLogoInput("settings-logo", "settings-logo-preview", settingsLogoDraft, () => {
    s.logoDataUrl = settingsLogoDraft.logoDataUrl;
    if (settingsIdentityDraft.refreshIdentity) settingsIdentityDraft.refreshIdentity();
  });
  $("#settings-logo").addEventListener("change", async () => {
    // wireLogoInput já processou; espera um tick e salva se gerou imagem.
    setTimeout(async () => {
      if (!settingsLogoDraft.logoDataUrl) return;
      try {
        const saved = await api("/api/salon/logo", { method: "POST", body: { logoDataUrl: settingsLogoDraft.logoDataUrl } });
        state.salon = Object.assign({}, state.salon, saved.salon || saved);
          toast("Logo atualizada!", "ok"); renderApp();
      } catch (e) { errToast(e); }
    }, 60);
  });
  const logoRemove = $("#logo-remove");
  if (logoRemove) logoRemove.addEventListener("click", async () => {
    try {
      const saved = await api("/api/salon/logo", { method: "DELETE" });
      state.salon = Object.assign({}, state.salon, saved.salon || saved);
      toast("Logo removida.", "ok"); renderApp();
    } catch (e) { errToast(e); }
  });
  wireHoursEditor($("#form-salon"), "sh");
  $("#form-salon").addEventListener("submit", async (ev) => {
    ev.preventDefault(); setBusy(ev.target, true);
    try {
      const d = formData(ev.target);
      const hoursError = refreshHoursEditor(ev.target, "sh");
      if (hoursError) throw new Error(hoursError);
      const payload = { name: d.name, slug: slugify(d.slug), address: d.address || "", whatsapp: d.whatsapp || "", instagram: d.instagram || "",
        hours: readHours(ev.target, "sh"), minAdvanceHours: Number(d.minAdvanceHours), maxAdvanceDays: Number(d.maxAdvanceDays),
        cancelHours: Number(d.cancelHours), slotStepMin: Number(d.slotStepMin) };
      const saved = await api("/api/salon", { method: "PUT", body: payload });
      state.salon = Object.assign({}, state.salon, saved.salon || saved);
      toast("Horários e configurações salvos!", "ok"); renderApp();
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

/* ---------------- Página pública: catálogo + agendamento + agente ---------------- */
function publicAgentEnabled(data) {
  const salon = (data && data.salon) || {};
  if (data && data.agentEnabled === false) return false;
  if (salon.agentEnabled === false) return false;
  if (data && data.agent && data.agent.enabled === false) return false;
  if (data && (data.agentEnabled === true || (data.agent && data.agent.enabled === true))) return true;
  const sub = (data && data.subscription) || salon.subscription || null;
  const featSource = (data && data.features) || salon.features || (sub && sub.features);
  if (featSource) {
    const feats = featuresFrom({ features: featSource });
    if (feats) {
      for (const k of ["agente_24h", "agente", "agent", "agente24h", "chat_agente", "atendimento_24h", "ai_agent"])
        if (k in feats) return !!feats[k];
    }
  }
  const planId = String((data && data.planId) || salon.planId || subscriptionPlanId(sub) || "").toLowerCase();
  if (PLAN_ORDER[planId]) return PLAN_ORDER[planId] >= 2;
  return false; // sem confirmação de plano superior, não promete agente
}
async function renderPublic(slug) {
  appEl().innerHTML = '<main class="public-wrap" id="conteudo">' + loadingHtml("Carregando o salão…") + "</main>";
  let data;
  try { data = await api("/api/public/" + encodeURIComponent(slug), { noAuthRedirect: true }); }
  catch (e) {
    appEl().innerHTML = '<main class="public-wrap" id="conteudo"><div class="public-hero"><div class="logo-mark" aria-hidden="true">S</div><h1>Salão Agenda</h1></div>' +
      '<div class="alert bad">' + esc(e.status === 404 ? "Este salão não foi encontrado. Confira o link recebido." : e.message) + "</div></main>";
    return;
  }
  if (data.paused) {
    const s = data.salon || {};
    document.title = (s.name || "Salão") + " — agendamento online";
    appEl().innerHTML = '<main class="public-wrap" id="conteudo" style="' + themeStyle(s.theme) + '">' +
      publicHeroHtml(s, data.pausedMessage || "Nosso agendamento online está pausado no momento.",
        (s.whatsapp ? '<a class="btn btn-rose" href="' + waLink(s.whatsapp, "Olá! Quero marcar um horário.") + '" target="_blank" rel="noopener">Chamar no WhatsApp</a>' : "") +
        (s.address ? '<span class="badge">📍 ' + esc(s.address) + "</span>" : "")) + publicHoursHtml(s) +
      '<p class="small muted" style="text-align:center;margin-top:34px">Agendamento online com <strong>Salão Agenda</strong></p></main>';
    return;
  }
  state.pub = {
    slug, salon: data.salon || {}, services: pickList(data.services, ["services"]),
    products: pickList(data.products, ["products"]),
    professionals: pickList(data.professionals, ["professionals"]),
    agentEnabled: publicAgentEnabled(data),
    agentEndpoint: (data.agent && typeof data.agent.endpoint === "string" && data.agent.endpoint.startsWith("/api/public/"))
      ? data.agent.endpoint : "/api/public/" + encodeURIComponent(slug) + "/agent",
    catalogView: "servicos",
    step: 1, serviceId: null, professionalId: "", date: todayISO(), startMin: null, slotProfessionalId: null, result: null,
    chat: { open: false, messages: [], conversationId: null, sending: false },
  };
  drawPublic();
}
function publicHeroHtml(s, sub, badges) {
  return '<header class="public-hero' + (s.coverDataUrl ? " has-cover" : "") + '">' +
    (s.coverDataUrl ? '<img class="cover-img" src="' + s.coverDataUrl + '" alt="Foto de capa de ' + esc(s.name || "salão") + '">' : "") +
    '<div class="cover-shade" aria-hidden="true"></div>' +
    '<div class="public-hero-content">' + logoHtml(s) +
    "<h1>" + esc(s.name || "Nosso salão") + "</h1>" +
    '<p class="sub">' + esc(sub) + "</p>" +
    (badges ? '<div class="row" style="justify-content:center;margin-top:14px">' + badges + "</div>" : "") +
    "</div></header>";
}
function publicOpeningStatus(s) {
  if (s && s.openingStatus && s.openingStatus.label) return s.openingStatus;
  const hours = normalizedHoursClient(s && s.hours);
  const now = new Date();
  const day = hours[now.getDay()];
  const nowMin = now.getHours() * 60 + now.getMinutes();
  let stateName = "closed", label = "Fechado hoje", isOpenNow = false;
  if (!day.closed) {
    if (nowMin < hhmmToMin(day.open)) { stateName = "opens_later"; label = "Abre hoje às " + day.open; }
    else if (day.breakStart && nowMin >= hhmmToMin(day.breakStart) && nowMin < hhmmToMin(day.breakEnd)) { stateName = "break"; label = "Em intervalo — volta às " + day.breakEnd; }
    else if (nowMin < hhmmToMin(day.close)) { stateName = "open"; isOpenNow = true; label = "Aberto agora · fecha às " + day.close; }
    else label = "Fechado agora";
  }
  return { state: stateName, isOpenNow, label, todayWeekday: now.getDay(), todayLabel: hoursDaySummary(day) };
}
function publicHoursHtml(s) {
  const status = publicOpeningStatus(s);
  const hours = normalizedHoursClient(s && s.hours);
  const today = status.todayWeekday != null ? status.todayWeekday : new Date().getDay();
  return '<section class="public-hours card" aria-label="Horários de funcionamento">' +
    '<div class="row between"><h2>Horários</h2><span class="badge ' + (status.isOpenNow ? "ok" : status.state === "break" || status.state === "opens_later" ? "warn" : "bad") + '">' + esc(status.label) + "</span></div>" +
    '<p class="small muted">Hoje: <strong>' + esc(status.todayLabel || hoursDaySummary(hours[today])) + "</strong></p>" +
    '<ul class="public-hours-list">' + [1, 2, 3, 4, 5, 6, 0].map((day) =>
      '<li' + (day === today ? ' class="today"' : "") + "><span>" + DAY_NAMES[day] + (day === today ? " · hoje" : "") + "</span><strong>" + esc(hoursDaySummary(hours[day])) + "</strong></li>").join("") +
    "</ul></section>";
}
function publicHero() {
  const p = state.pub, s = p.salon;
  const insta = s.instagram ? String(s.instagram).replace(/^@/, "") : "";
  document.title = (s.name || "Salão") + " — agende seu horário online";
  const badges =
    (s.address ? '<span class="badge">📍 ' + esc(s.address) + "</span>" : "") +
    (insta ? '<a class="badge" href="https://instagram.com/' + esc(insta) + '" target="_blank" rel="noopener">@' + esc(insta) + "</a>" : "") +
    (s.whatsapp ? '<a class="badge" href="' + waLink(s.whatsapp, "Olá! Vim pelo link de agendamento.") + '" target="_blank" rel="noopener">WhatsApp do salão</a>' : "") +
    '<span class="badge ' + (publicOpeningStatus(s).isOpenNow ? "ok" : "warn") + '">' + esc(publicOpeningStatus(s).label) + '</span>' +
    (p.agentEnabled ? '<span class="badge agent-badge">◐ Atendimento 24h disponível</span>' : "");
  return publicHeroHtml(s, "Agende seu horário online em menos de um minuto ✿", badges);
}
function publicProductsHtml() {
  const p = state.pub;
  const products = p.products.filter((x) => x.active !== false);
  if (!products.length) return emptyHtml("✿", "Nenhum produto no catálogo no momento", "Veja os serviços ou fale com o salão pelo WhatsApp.");
  const byCat = {};
  products.forEach((x) => { const k = x.category || "Produtos"; (byCat[k] = byCat[k] || []).push(x); });
  return Object.keys(byCat).sort().map((cat) =>
    '<h3 class="mt">' + esc(cat) + '</h3><div class="product-grid">' + byCat[cat].map((x) => {
      const stock = x.stockQty != null ? x.stockQty : x.stock != null ? x.stock : x.quantity;
      const out = stock != null && Number(stock) <= 0;
      const wa = p.salon.whatsapp ? waLink(p.salon.whatsapp, "Olá! Tenho interesse no produto " + x.name + " (" + money(x.priceCents) + ") que vi no catálogo.") : "";
      return '<article class="product-card"><div class="row between"><strong>' + esc(x.name) + "</strong>" +
        (out ? '<span class="badge warn">Sem estoque</span>' : stock != null ? '<span class="badge ok">Em estoque</span>' : "") + "</div>" +
        (x.description ? '<p class="small muted">' + esc(x.description) + "</p>" : "") +
        '<div class="row between mt"><strong class="catalog-price">' + money(x.priceCents) + "</strong>" +
        (wa ? '<a class="btn btn-sm ' + (out ? "" : "btn-rose") + '" href="' + wa + '" target="_blank" rel="noopener">' + (out ? "Perguntar no WhatsApp" : "Reservar no WhatsApp") + "</a>" : "") +
        "</div></article>";
    }).join("") + "</div>").join("");
}
function agentChatHtml() {
  const p = state.pub;
  if (!p.agentEnabled) return "";
  const chat = p.chat;
  const salonName = p.salon.name || "o salão";
  const suggestions = ["Quais serviços vocês têm?", "Quanto custa?", "Vocês têm horário hoje?", "Onde vocês ficam?"];
  if (!chat.open) {
    return '<button class="agent-fab" data-action="agent-open" aria-expanded="false" aria-controls="agent-panel">' +
      '<span class="agent-fab-ic" aria-hidden="true">◐</span><span><strong>Pergunte ao salão</strong><small>Atendimento 24h</small></span></button>';
  }
  return '<section class="agent-panel" id="agent-panel" role="dialog" aria-label="Atendimento 24h de ' + esc(salonName) + '">' +
    '<header class="agent-head">' + logoHtml(p.salon, "sm") +
    '<div class="grow"><strong>' + esc(salonName) + '</strong><span><i class="online-dot" aria-hidden="true"></i> Agente de atendimento · 24h</span></div>' +
    '<button class="icon-btn" data-action="agent-close" aria-label="Fechar atendimento">✕</button></header>' +
    '<div class="agent-messages" id="agent-messages" aria-live="polite">' +
    '<div class="agent-msg agent"><p>Olá! Sou o agente de atendimento do ' + esc(salonName) + ". Posso ajudar com serviços, produtos, preços e horários. O que você quer saber?</p></div>" +
    chat.messages.map((m) => '<div class="agent-msg ' + (m.role === "user" ? "user" : "agent") + '"><p>' + esc(m.text) + "</p></div>").join("") +
    (chat.sending ? '<div class="agent-msg agent typing"><p><span class="spinner" aria-hidden="true"></span> Respondendo…</p></div>' : "") +
    "</div>" +
    '<div class="agent-suggestions" aria-label="Perguntas rápidas">' +
    suggestions.map((s) => '<button type="button" class="chip" data-action="agent-suggestion" data-text="' + esc(s) + '">' + esc(s) + "</button>").join("") + "</div>" +
    '<form id="form-agent" class="agent-form">' +
    '<label class="sr-only" for="agent-input">Sua pergunta</label>' +
    '<input class="input" id="agent-input" name="message" maxlength="500" autocomplete="off" placeholder="Digite sua pergunta…" ' + (chat.sending ? "disabled" : "") + ">" +
    '<button class="btn btn-rose" type="submit" ' + (chat.sending ? "disabled" : "") + ">Enviar</button></form>" +
    '<p class="agent-note">Respostas automáticas com base no catálogo do salão. Para falar com uma pessoa, use o WhatsApp do salão.</p></section>';
}
function scrollAgentToEnd() {
  const box = $("#agent-messages");
  if (box) box.scrollTop = box.scrollHeight;
}
async function sendAgentMessage(text) {
  const p = state.pub;
  const message = String(text || "").trim();
  if (!message || p.chat.sending) return;
  p.chat.messages.push({ role: "user", text: message });
  p.chat.sending = true;
  drawPublic(); scrollAgentToEnd();
  try {
    const body = { message };
    if (p.chat.conversationId) body.conversationId = p.chat.conversationId;
    const data = await api(p.agentEndpoint || ("/api/public/" + encodeURIComponent(p.slug) + "/agent"), { method: "POST", noAuthRedirect: true, body });
    const reply = data.reply || data.message || data.text || data.answer || (data.agent && data.agent.reply) || "";
    if (data.conversationId || data.conversation_id) p.chat.conversationId = data.conversationId || data.conversation_id;
    p.chat.messages.push({
      role: "agent",
      text: reply || "Recebi sua pergunta e registrei para o salão responder. Se for urgente, chama a gente no WhatsApp.",
    });
  } catch (e) {
    const wa = p.salon.whatsapp ? " Você pode falar direto com o salão no WhatsApp: " + p.salon.whatsapp + "." : "";
    p.chat.messages.push({
      role: "agent",
      text: "Não consegui responder agora — o atendimento automático está indisponível neste momento." + wa + " Você também pode agendar pelo passo a passo desta página.",
    });
  } finally {
    p.chat.sending = false;
    drawPublic(); scrollAgentToEnd();
    const inputEl = $("#agent-input");
    if (inputEl) inputEl.focus();
  }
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
    const hasProducts = p.products.some((x) => x.active !== false);
    body = "<h2>Catálogo do salão</h2>" +
      (hasProducts ? '<div class="seg mb" role="group" aria-label="Catálogo">' +
        [["servicos", "Serviços"], ["produtos", "Produtos"]].map(([v, label]) =>
          '<button data-action="pub-catalog" data-view="' + v + '" aria-pressed="' + (p.catalogView === v) + '">' + label + "</button>").join("") + "</div>" : "") +
      (p.catalogView === "produtos" && hasProducts
        ? publicProductsHtml() + '<div class="row mt"><button class="btn btn-rose" data-action="pub-catalog" data-view="servicos">Ver serviços e agendar</button></div>'
        : "<h3>1. Escolha o serviço</h3>" + (p.services.length
          ? Object.keys(byCat).sort().map((cat) => '<h3 class="mt catalog-cat">' + esc(cat) + '</h3><div class="pick">' + byCat[cat].map((s) =>
              '<button class="pick-btn" data-action="pub-service" data-id="' + s.id + '" aria-pressed="' + (String(p.serviceId) === String(s.id)) + '">' +
              '<span class="main"><span class="title">' + esc(s.name) + '</span><br><span class="meta">' + s.durationMin + " min" +
              (s.description ? " · " + esc(s.description) : "") + "</span></span>" +
              "<strong>" + money(s.priceCents) + "</strong></button>").join("") + "</div>").join("")
          : emptyHtml("✂", "Nenhum serviço disponível no momento", "Fale com o salão pelo WhatsApp.")));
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
  appEl().innerHTML = '<main class="public-wrap" id="conteudo" style="' + themeStyle(p.salon.theme) + '">' + publicHero() + publicHoursHtml(p.salon) + (p.step <= 4 ? stepsBar : "") + body +
    '<p class="small muted" style="text-align:center;margin-top:34px">Agendamento online com <strong>Salão Agenda</strong></p>' +
    agentChatHtml() + "</main>";
  if (p.step === 3) {
    $("#pub-date").addEventListener("change", (e) => { p.date = e.target.value || todayISO(); p.startMin = null; loadPublicSlots(); });
    loadPublicSlots();
  }
  const agentForm = $("#form-agent");
  if (agentForm) agentForm.addEventListener("submit", (ev) => {
    ev.preventDefault();
    const value = $("#agent-input").value;
    $("#agent-input").value = "";
    sendAgentMessage(value);
  });
  scrollAgentToEnd();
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
    if (!slots.length) { const dh = data.dayHours; box.innerHTML = emptyHtml("▦", dh && dh.closed ? "Salão fechado neste dia" : "Sem horários livres neste dia", dh ? "Funcionamento: " + dh.label + ". Tente outro dia ou outra profissional." : "Tente outro dia ou outra profissional."); return; }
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
    if (action === "menu-toggle") toggleMenu(el);
    else if (action === "menu-close") closeMenu();
    else if (action === "menu-overlay") closeMenu();
    else if (action === "plan-select") selectSalesPlan(el.dataset.plan, true);
    else if (action === "plan-pick") selectSalesPlan(el.dataset.plan, false);
    else if (action === "pending-plan") { salesDraft.planId = el.dataset.plan; renderPending(); }
    else if (action === "checkout-plan") await startCheckout(el, el.dataset.plan, el.dataset.type || undefined);
    else if (action === "catalog-view") { state.catalogView = el.dataset.view; renderPage(); }
    else if (action === "product-new") openProductModal(null);
    else if (action === "product-edit") openProductModal(productById(id));
    else if (action === "msg-flow") { state.tab = "mensagens"; state.msgPreset = { type: el.dataset.type }; renderApp(); }
    else if (action === "copy-text") await copyText(el.dataset.text || "", "Copiado!");
    else if (action === "agent-open") { state.pub.chat.open = true; drawPublic(); const i = $("#agent-input"); if (i) i.focus(); }
    else if (action === "agent-close") { state.pub.chat.open = false; drawPublic(); const f = $(".agent-fab"); if (f) f.focus(); }
    else if (action === "agent-suggestion") await sendAgentMessage(el.dataset.text || "");
    else if (action === "pub-catalog") { state.pub.catalogView = el.dataset.view; drawPublic(); }
    else if (action === "goto-login") renderAuth("login");
    else if (action === "login-with-email") {
      renderAuth("login", "Entre com a conta que você já tem para ativar ou renovar sua agenda.", el.dataset.email || "");
      const pw = $('#form-login input[name="password"]'); if (pw) setTimeout(() => pw.focus(), 30);
    }
    else if (action === "goto-sales") renderSales();
    else if (action === "checkout") await startCheckout(el, el.dataset.plan || undefined, el.dataset.type || undefined);
    else if (action === "return-check") { if (window.__returnCheck) window.__returnCheck(); }
    else if (action === "goto-panel") {
      try {
        const me = await api("/api/me", { noAuthRedirect: true });
        state.user = me.user; state.salon = me.salon; state.subscription = me.subscription;
        history.replaceState(null, "", "/");
        if (state.subscription && state.subscription.status === "pending") renderPending();
        else { state.tab = "planos"; renderApp(); }
      } catch (e) { renderAuth("login", "Pagamento conferido! Entre para ver sua agenda."); }
    }
    else if (action === "modal-close") closeModal();
    else if (action === "modal-back") { if (ev.target === el) closeModal(); }
    else if (action === "auth") renderAuth(el.dataset.mode);
    else if (action === "tab") { closeMenu({ returnFocus: false }); closeModal(); state.tab = el.dataset.tab; renderApp(); window.scrollTo(0, 0); }
    else if (action === "retry") renderPage();
    else if (action === "logout") {
      try { await api("/api/auth/logout", { method: "POST", body: {} }); } catch (e) { /* sai mesmo assim */ }
      state.user = null; state.salon = null; state.subscription = null; state.services = []; state.products = []; state.professionals = []; state.clients = []; state.menuOpen = false;
      document.body.classList.remove("menu-open");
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
      closeMenu({ returnFocus: false }); closeModal(); state.tab = "mensagens";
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
  const handled = ["form-login", "form-sales-register", "form-pending-data", "form-invite", "form-recovery", "form-book"];
  if (!handled.includes(form.id)) return;
  ev.preventDefault(); setBusy(form, true);
  try {
    const d = formData(form);
    if (form.id === "form-login") {
      await afterAuth(await api("/api/auth/login", { method: "POST", body: { email: d.email, password: d.password }, noAuthRedirect: true }));
      toast("Bem-vinda! ✿", "ok");
    } else if (form.id === "form-sales-register") {
      const data = await api("/api/auth/register", { method: "POST", noAuthRedirect: true, body: {
        planId: d.planId || salesDraft.planId, salonName: d.salonName, slug: d.slug ? slugify(d.slug) : undefined, name: d.name,
        email: d.email, password: d.password, whatsapp: d.whatsapp || undefined,
        address: d.address || undefined, instagram: d.instagram || undefined,
        logoDataUrl: salesDraft.logoDataUrl || undefined,
        coverDataUrl: salesDraft.coverDataUrl || undefined,
        theme: validateThemeClient(salesDraft.theme) } });
      state.user = data.user; state.salon = data.salon; state.subscription = data.subscription;
      const goCheckout = () => { renderPending(); startCheckout($('[data-action="checkout"]'), d.planId || salesDraft.planId, "activation"); };
      if (data.recoveryCodes && data.recoveryCodes.length) {
        renderPending();
        showRecoveryCodes(data.recoveryCodes, goCheckout);
        const okBtn = $("#codes-ok");
        if (okBtn) okBtn.textContent = "Já guardei — ir para o pagamento";
      } else goCheckout();
    } else if (form.id === "form-pending-data") {
      const payload = { whatsapp: d.whatsapp || "", instagram: d.instagram || "", address: d.address || "" };
      if (salesDraft.logoDataUrl) payload.logoDataUrl = salesDraft.logoDataUrl;
      if (pendingDraft.coverTouched) payload.coverDataUrl = pendingDraft.coverDataUrl || "";
      payload.theme = validateThemeClient(pendingDraft.theme);
      const saved = await api("/api/salon", { method: "PUT", body: payload });
      state.salon = Object.assign({}, state.salon, saved.salon || saved);
      salesDraft.logoDataUrl = "";
      pendingDraft.coverTouched = false;
      pendingDraft.themeTouched = false;
      toast("Dados e identidade visual salvos! Agora é só ativar ✿", "ok");
      renderPending();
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
  } catch (e) {
    setBusy(form, false);
    const emailInput = form.querySelector('input[name="email"]');
    if (e && e.code === "email_taken" && emailInput) {
      let box = form.querySelector(".form-error");
      if (!box) {
        box = document.createElement("div");
        box.className = "alert bad form-error";
        const submitBtn = form.querySelector('button[type="submit"]');
        if (submitBtn) form.insertBefore(box, submitBtn); else form.appendChild(box);
      }
      box.innerHTML = esc(e.message) +
        '<div style="margin-top:10px"><button type="button" class="btn btn-primary" data-action="login-with-email" data-email="' +
        esc(emailInput.value.trim()) + '">Entrar com este e-mail</button></div>';
      box.scrollIntoView({ behavior: "smooth", block: "center" });
    } else errToast(e);
  }
});

document.addEventListener("keydown", (ev) => {
  if (ev.key === "Escape") {
    if (state.menuOpen) { closeMenu(); return; }
    if (state.pub && state.pub.chat && state.pub.chat.open) { state.pub.chat.open = false; drawPublic(); return; }
    closeModal();
    return;
  }
  if (ev.key === "Tab" && state.menuOpen) {
    const drawer = $("#app-drawer");
    if (!drawer) return;
    const focusables = $$("button, a[href], input, select, textarea, [tabindex]:not([tabindex='-1'])", drawer)
      .filter((el) => !el.disabled && el.offsetParent !== null);
    if (!focusables.length) return;
    const first = focusables[0], last = focusables[focusables.length - 1];
    if (ev.shiftKey && document.activeElement === first) { ev.preventDefault(); last.focus(); }
    else if (!ev.shiftKey && document.activeElement === last) { ev.preventDefault(); first.focus(); }
  }
});
document.addEventListener("click", (ev) => {
  if (!state.menuOpen) return;
  const drawer = $("#app-drawer"), toggle = $("#menu-toggle");
  if (drawer && !drawer.contains(ev.target) && toggle && !toggle.contains(ev.target)) closeMenu({ returnFocus: false });
});


let started=false;
export function startSalaoAgenda(){ if(started) return; started=true; boot(); }
