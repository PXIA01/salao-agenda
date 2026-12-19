'use strict';
/**
 * Salão Agenda — API JSON (sem framework).
 * createApp({ store, now, env, rateLimit, publicRateLimit }) -> { handle(req) }
 * req  = { method, path, query, headers, body, ip }
 * resp = { status, headers, body }  (body objeto; string só no CSV)
 * Sessão em cookie HttpOnly; mutações autenticadas exigem JSON e Origin
 * da mesma origem (CSRF). Isolamento total por salonId.
 */
const crypto = require('node:crypto');
const { hashPassword, verifyPassword, sha256, randomToken, randomCode, hashCode, id } = require('./security');
const { createStoreFromEnv } = require('./store');

const SESSION_COOKIE = 'salao_session';
const SESSION_DAYS = 30;
const ROLES = ['dono', 'gerente', 'profissional', 'recepcao'];
const STATUSES = ['agendado', 'confirmado', 'chegou', 'em_atendimento', 'concluido', 'cancelado', 'faltou'];
const ACTIVE_STATUSES = ['agendado', 'confirmado', 'chegou', 'em_atendimento', 'concluido'];
const PAY_METHODS = ['pix', 'dinheiro', 'cartao', 'outro'];
const PAY_KINDS = ['sinal', 'pagamento'];
const MSG_TYPES = ['confirmacao', 'lembrete', 'remarcacao', 'aniversario', 'retorno'];
// Plano pago único: R$ 100,00 por 30 dias de agenda ativa. Sem renovação
// automática e sem promessa de ilimitado: renovar é um novo checkout que
// soma 30 dias ao vencimento atual (sem perder dias restantes).
const PLAN = { id: 'agenda-30', label: 'Agenda ativa — 30 dias', priceCents: 10000, days: 30 };
const LOGO_MAX_BYTES = 300 * 1024;

class HttpError extends Error {
  constructor(status, message, code, opts = {}) {
    super(message);
    this.status = status;
    this.code = code || 'error';
    if (opts.persist) this.persist = true;
    if (opts.data) this.data = opts.data;
  }
}
const bad = (m, c) => new HttpError(400, m, c || 'validation');
const unauthorized = () => new HttpError(401, 'Sessão inválida ou expirada. Faça login de novo.', 'unauthorized');
const forbidden = (m) => new HttpError(403, m || 'Você não tem permissão para isso.', 'forbidden');
const notFound = (m) => new HttpError(404, m || 'Não encontrado.', 'not_found');
const conflict = (m, c) => new HttpError(409, m, c || 'conflict');

/* ---------------- validação / normalização ---------------- */
const FIELD_LABELS = {
  name: 'o nome', salonName: 'o nome do salão', email: 'o e-mail', password: 'a senha',
  whatsapp: 'o WhatsApp', address: 'o endereço', instagram: 'o Instagram', slug: 'o endereço do link',
  priceCents: 'o preço', durationMin: 'a duração', commissionPct: 'a comissão',
  amountCents: 'o valor', date: 'a data', startMin: 'o horário', endMin: 'o horário de término',
  serviceId: 'o serviço', professionalId: 'a profissional', clientId: 'a cliente',
  appointmentId: 'o agendamento', code: 'o código', newPassword: 'a nova senha',
  minAdvanceHours: 'a antecedência mínima', maxAdvanceDays: 'o prazo máximo de agendamento',
  slotStepMin: 'o passo da grade de horários', serviceIds: 'os serviços', professionalIds: 'as profissionais',
};
const fieldLabel = (field) => FIELD_LABELS[field] || 'esse campo';

function reqStr(input, field, label, max = 200) {
  const v = input ? input[field] : undefined;
  if (typeof v !== 'string' || !v.trim()) throw bad(`Informe ${label || fieldLabel(field)}.`);
  return v.trim().slice(0, max);
}
function optStr(input, field, fallback = '', max = 500) {
  const v = input ? input[field] : undefined;
  if (v === undefined || v === null) return fallback;
  return String(v).trim().slice(0, max);
}
function num(v, field, { min = -Infinity, max = Infinity, integer = false, fallback } = {}) {
  if (v === undefined || v === null || v === '') {
    if (fallback !== undefined) return fallback;
    throw bad(`Informe ${fieldLabel(field)}.`);
  }
  const n = Number(v);
  if (!Number.isFinite(n) || n < min || n > max) throw bad(`Confira ${fieldLabel(field)}: o valor informado não é válido.`);
  return integer ? Math.round(n) : n;
}
function bool(v, fallback = false) {
  if (v === undefined || v === null) return fallback;
  return v === true || v === 'true' || v === 1;
}
function idList(v, field) {
  if (v === undefined || v === null) return [];
  if (!Array.isArray(v)) throw bad(`Confira ${fieldLabel(field)} e tente de novo.`);
  return [...new Set(v.map((x) => String(x)).filter(Boolean))].slice(0, 200);
}
function normEmail(v) {
  const email = String(v || '').trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw bad('Informe um e-mail válido.');
  return email;
}
function checkPassword(v) {
  const p = String(v || '');
  if (p.length < 8) throw bad('A senha precisa ter pelo menos 8 caracteres.');
  return p;
}
function slugify(v) {
  return String(v || '')
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60);
}
function digits(v) { return String(v || '').replace(/\D/g, ''); }
function normWhatsapp(v, required = false) {
  const d = digits(v);
  if (!d) { if (required) throw bad('Informe o WhatsApp.'); return ''; }
  if (d.length < 10 || d.length > 13) throw bad('WhatsApp inválido (use DDD + número).');
  return d;
}
// Logo do salão: data URL PNG/JPEG/WebP (SVG é recusado por segurança),
// no máximo 300 KB já comprimida pelo navegador. Confere os magic bytes
// para não guardar qualquer arquivo disfarçado de imagem.
function validateLogo(value) {
  if (value === undefined || value === null || value === '') return '';
  const s = String(value).trim();
  const m = /^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/=\s]+)$/.exec(s);
  if (!m) throw bad('Logo inválida: envie uma imagem PNG, JPG ou WebP.');
  const buf = Buffer.from(m[2].replace(/\s/g, ''), 'base64');
  if (!buf.length || buf.length > LOGO_MAX_BYTES) {
    throw bad('Logo muito grande: depois de comprimida ela pode ter no máximo 300 KB.');
  }
  const kind = m[1];
  const magicOk = (kind === 'png' && buf.length > 8 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47)
    || (kind === 'jpeg' && buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff)
    || (kind === 'webp' && buf.length > 12 && buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP');
  if (!magicOk) throw bad('Logo inválida: o arquivo não é uma imagem PNG, JPG ou WebP de verdade.');
  return `data:image/${kind};base64,${buf.toString('base64')}`;
}
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
function checkDate(v, field = 'a data') {
  field = { from: 'a data inicial', to: 'a data final', 'aniversário': 'o aniversário' }[field] || field;
  const s = String(v || '');
  if (!DATE_RE.test(s)) throw bad(`Informe ${field} corretamente.`);
  const [y, m, d] = s.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) {
    throw bad(`A data informada não é válida. Confira ${field} e tente de novo.`);
  }
  return s;
}
function optDate(v, field) {
  if (v === undefined || v === null || v === '') return '';
  return checkDate(v, field);
}
function weekday(dateStr) {
  const [y, m, d] = dateStr.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay(); // 0=domingo
}
function addDays(dateStr, n) {
  const [y, m, d] = dateStr.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}
function diffDays(a, b) { // a - b em dias
  const pa = a.split('-').map(Number); const pb = b.split('-').map(Number);
  return Math.round((Date.UTC(pa[0], pa[1] - 1, pa[2]) - Date.UTC(pb[0], pb[1] - 1, pb[2])) / 86400000);
}
function fmtDateBR(dateStr) {
  const [y, m, d] = String(dateStr).split('-');
  return `${d}/${m}/${y}`;
}
function minToLabel(min) {
  const h = Math.floor(min / 60); const m = min % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}
function parseHHMM(v, field) {
  const s = String(v || '');
  const m = /^(\d{1,2}):(\d{2})$/.exec(s);
  if (!m) throw bad('Horário inválido. Confira o horário e tente de novo.');
  const h = Number(m[1]); const min = Number(m[2]);
  if (h > 23 || min > 59) throw bad('Horário inválido. Confira o horário e tente de novo.');
  return `${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}`;
}
function hhmmToMin(s) {
  const [h, m] = String(s).split(':').map(Number);
  return h * 60 + m;
}
function defaultHours() {
  const day = (closed, open, close, breakStart, breakEnd) => ({ closed, open, close, breakStart, breakEnd });
  return {
    0: day(true, '09:00', '18:00', '12:00', '13:00'),
    1: day(false, '09:00', '18:00', '12:00', '13:00'),
    2: day(false, '09:00', '18:00', '12:00', '13:00'),
    3: day(false, '09:00', '18:00', '12:00', '13:00'),
    4: day(false, '09:00', '18:00', '12:00', '13:00'),
    5: day(false, '09:00', '18:00', '12:00', '13:00'),
    6: day(false, '09:00', '14:00', '', ''),
  };
}
function normHours(input, fallback) {
  if (input === undefined || input === null) return fallback;
  if (typeof input !== 'object' || Array.isArray(input)) throw bad('Confira os horários de funcionamento e tente de novo.');
  const out = {};
  for (let d = 0; d <= 6; d += 1) {
    const raw = input[d] !== undefined ? input[d] : input[String(d)];
    const base = (fallback && fallback[d]) || defaultHours()[d];
    if (raw === undefined || raw === null) { out[d] = { ...base }; continue; }
    const closed = bool(raw.closed, false);
    const open = raw.open ? parseHHMM(raw.open, `hours.${d}.open`) : base.open;
    const close = raw.close ? parseHHMM(raw.close, `hours.${d}.close`) : base.close;
    const breakStart = raw.breakStart ? parseHHMM(raw.breakStart, `hours.${d}.breakStart`) : '';
    const breakEnd = raw.breakEnd ? parseHHMM(raw.breakEnd, `hours.${d}.breakEnd`) : '';
    if (!closed && hhmmToMin(close) <= hhmmToMin(open)) throw bad(`No dia ${d}, o fechamento precisa ser depois da abertura.`);
    if ((breakStart && !breakEnd) || (!breakStart && breakEnd)) throw bad(`No dia ${d}, informe início e fim do intervalo.`);
    if (breakStart && hhmmToMin(breakEnd) <= hhmmToMin(breakStart)) throw bad(`No dia ${d}, o fim do intervalo precisa ser depois do início.`);
    out[d] = { closed, open, close, breakStart, breakEnd };
  }
  return out;
}
function money(v, field, fallback) {
  return num(v, field, { min: 0, max: 100000000, integer: true, fallback });
}

function createApp(options = {}) {
  const env = options.env || process.env;
  const store = options.store || createStoreFromEnv(env);
  const nowFn = options.now || (() => new Date());
  const timeZone = options.timeZone || env.TZ_NAME || 'America/Boa_Vista';
  const rateCfg = { max: 10, windowMs: 15 * 60 * 1000, ...(options.rateLimit || {}) };
  const publicRateCfg = { max: 5, windowMs: 60 * 60 * 1000, ...(options.publicRateLimit || {}) };
  const allowedOrigins = (env.ALLOWED_ORIGINS || '').split(',').map((s) => s.trim()).filter(Boolean);
  const secureCookie = options.secureCookie !== undefined
    ? options.secureCookie
    : (env.COOKIE_SECURE === '1' || env.NODE_ENV === 'production');
  // Checkout InfinitePay (padrão provado Detector/Prestanista, sem chave API).
  // fetchImpl é injetável para testes com mock; em produção é o fetch global.
  const fetchImpl = options.fetchImpl || ((...args) => fetch(...args));
  const infinitePayHandle = () => String(env.INFINITEPAY_HANDLE || 'arantedev').trim().slice(0, 80) || 'arantedev';
  const infinitePayApiBase = () => String(env.INFINITEPAY_API_BASE || 'https://api.checkout.infinitepay.io').replace(/\/+$/, '');
  function publicBaseUrl(req) {
    const configured = String(env.PUBLIC_URL || '').trim().replace(/\/+$/, '');
    if (configured) return configured;
    if (env.NETLIFY === 'true' || env.NODE_ENV === 'production') return 'https://salao-agenda-pxia01.netlify.app';
    const host = req && req.headers && req.headers.host;
    return host ? `http://${host}` : 'https://salao-agenda-pxia01.netlify.app';
  }
  async function infinitePay(pathname, payload) {
    const res = await fetchImpl(infinitePayApiBase() + pathname, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: typeof AbortSignal !== 'undefined' && AbortSignal.timeout ? AbortSignal.timeout(15000) : undefined,
    });
    const text = await res.text();
    let data = {};
    try { data = JSON.parse(text); } catch { data = { raw: text }; }
    return { status: res.status, ok: res.ok, data };
  }

  const now = () => nowFn();
  const nowIso = () => now().toISOString();
  const nowMs = () => now().getTime();

  function todayStr() {
    try {
      return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now());
    } catch { return now().toISOString().slice(0, 10); }
  }
  function nowMinutes() {
    try {
      const parts = new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(now());
      const h = Number(parts.find((p) => p.type === 'hour').value) % 24;
      const m = Number(parts.find((p) => p.type === 'minute').value);
      return h * 60 + m;
    } catch { return now().getUTCHours() * 60 + now().getUTCMinutes(); }
  }
  // Minutos de (date,startMin) em relação a agora, no fuso do salão.
  function minutesFromNow(date, startMin) {
    return diffDays(date, todayStr()) * 1440 + startMin - nowMinutes();
  }

  function json(status, body, headers = {}) {
    return { status, headers: { 'content-type': 'application/json; charset=utf-8', ...headers }, body };
  }
  function sessionCookie(token, req) {
    const secure = secureCookie || (req.headers && req.headers['x-forwarded-proto'] === 'https');
    return `${SESSION_COOKIE}=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${SESSION_DAYS * 86400}${secure ? '; Secure' : ''}`;
  }
  function clearCookie() {
    return `${SESSION_COOKIE}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0`;
  }
  function cookieToken(req) {
    const header = (req.headers && req.headers.cookie) || '';
    for (const part of String(header).split(';')) {
      const [k, ...rest] = part.trim().split('=');
      if (k === SESSION_COOKIE) return rest.join('=');
    }
    return null;
  }
  function checkCsrf(req) {
    if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return;
    const ct = (req.headers && req.headers['content-type']) || '';
    const hasBody = req.body !== undefined && req.body !== null && req.body !== '';
    if (hasBody && !ct.includes('application/json')) {
      throw new HttpError(415, 'Não conseguimos ler esse envio. Recarregue a página e tente de novo.', 'unsupported_media_type');
    }
    if (cookieToken(req)) {
      const origin = req.headers && req.headers.origin;
      if (origin) {
        let originHost = null;
        try { originHost = new URL(origin).host; } catch { /* inválida abaixo */ }
        const host = req.headers.host;
        if (!allowedOrigins.includes(origin) && (!originHost || (host && originHost !== host))) {
          throw new HttpError(403, 'Por segurança, recarregue a página e tente de novo.', 'csrf');
        }
      }
    }
  }
  function rateLimit(state, key, cfg = rateCfg) {
    const t = nowMs();
    state.rateLimits = state.rateLimits.filter((r) => t - r.windowStart < cfg.windowMs);
    let entry = state.rateLimits.find((r) => r.key === key);
    if (!entry) { entry = { key, count: 0, windowStart: t }; state.rateLimits.push(entry); }
    if (entry.count >= cfg.max) {
      throw new HttpError(429, 'Muitas tentativas. Aguarde alguns minutos e tente de novo.', 'rate_limited', { persist: true });
    }
    entry.count += 1;
  }
  function rateLimitClear(state, key) {
    state.rateLimits = state.rateLimits.filter((r) => r.key !== key);
  }

  /* ---------------- sessão / auth ---------------- */
  function createSession(state, user) {
    const token = randomToken();
    const t = nowMs();
    state.sessions = state.sessions.filter((s) => new Date(s.expiresAt).getTime() > t);
    state.sessions.push({
      id: id('ses'), userId: user.id, salonId: user.salonId,
      tokenHash: sha256(token), createdAt: nowIso(),
      expiresAt: new Date(t + SESSION_DAYS * 86400 * 1000).toISOString(),
    });
    return token;
  }
  function authContext(state, req) {
    const token = cookieToken(req);
    if (!token) return null;
    const session = state.sessions.find((s) => s.tokenHash === sha256(token));
    if (!session || new Date(session.expiresAt).getTime() <= nowMs()) return null;
    const user = state.users.find((u) => u.id === session.userId);
    if (!user || !user.active) return null;
    const salon = state.salons.find((s) => s.id === user.salonId);
    if (!salon) return null;
    return { user, salon, session };
  }
  function requireAuth(state, req) {
    const ctx = authContext(state, req);
    if (!ctx) throw unauthorized();
    return ctx;
  }
  function requireRole(ctx, roles) {
    if (!roles.includes(ctx.user.role)) throw forbidden();
  }
  function makeRecoveryCodes(user) {
    const codes = Array.from({ length: 8 }, () => randomCode(3, 4));
    user.recoveryCodes = codes.map((code) => ({ hash: hashCode(code), usedAt: null, createdAt: nowIso() }));
    return codes;
  }
  const rows = (state, key, salonId) => state[key].filter((r) => r.salonId === salonId);
  const findRow = (state, key, salonId, rowId) => state[key].find((r) => r.salonId === salonId && r.id === rowId);

  /* ---------------- views ---------------- */
  function userView(u) {
    return { id: u.id, name: u.name, email: u.email, role: u.role, salonId: u.salonId, professionalId: u.professionalId || null };
  }
  /* ---------------- assinatura paga (R$ 100 / 30 dias) ---------------- */
  // Migração: salão criado ANTES da versão paga não tem `subscription` e é
  // tratado como legado ativo (não quebra a conta de teste já publicada nem
  // pausa o link dela). Ao renovar pelo checkout, vira assinatura normal
  // com vencimento. Salão novo nasce 'pending' até o pagamento confirmar.
  function subscriptionStatus(salon) {
    const base = { plan: PLAN.id, planLabel: PLAN.label, priceCents: PLAN.priceCents, days: PLAN.days };
    const sub = salon.subscription;
    if (!sub) {
      return { ...base, status: 'active', legacy: true, planEndsAt: null, daysLeft: null, activatedAt: null };
    }
    const endsMs = sub.planEndsAt ? Date.parse(sub.planEndsAt) : null;
    if (endsMs && endsMs > nowMs()) {
      return {
        ...base, status: 'active', legacy: false, planEndsAt: sub.planEndsAt,
        daysLeft: Math.ceil((endsMs - nowMs()) / 86400000), activatedAt: sub.activatedAt || null,
      };
    }
    if (endsMs) {
      return {
        ...base, status: 'expired', legacy: false, planEndsAt: sub.planEndsAt,
        daysLeft: 0, activatedAt: sub.activatedAt || null,
      };
    }
    return { ...base, status: 'pending', legacy: false, planEndsAt: null, daysLeft: 0, activatedAt: null };
  }
  function activateSalon(salon, order, source) {
    const sub = salon.subscription && typeof salon.subscription === 'object'
      ? salon.subscription : { history: [] };
    const previousMs = sub.planEndsAt ? Date.parse(sub.planEndsAt) : null;
    const baseMs = Math.max(nowMs(), previousMs || 0);
    const endsMs = baseMs + PLAN.days * 86400000;
    order.previousEndsAt = previousMs ? new Date(previousMs).toISOString() : null;
    order.activatedEndsAt = new Date(endsMs).toISOString();
    salon.subscription = {
      ...sub, status: 'active', legacy: false,
      planEndsAt: order.activatedEndsAt, activatedAt: nowIso(), lastOrderNsu: order.order_nsu,
      history: [...(sub.history || []), {
        type: 'activation', source, order_nsu: order.order_nsu, amountCents: order.amountCents,
        previousEndsAt: order.previousEndsAt, newEndsAt: order.activatedEndsAt, at: nowIso(),
      }],
    };
    salon.updatedAt = nowIso();
    return subscriptionStatus(salon);
  }
  function refundSalon(salon, order) {
    const sub = salon.subscription;
    if (!sub || !sub.planEndsAt) return subscriptionStatus(salon);
    const floorMs = order.previousEndsAt ? Date.parse(order.previousEndsAt) : null;
    let endsMs = Date.parse(sub.planEndsAt) - PLAN.days * 86400000;
    if (floorMs) endsMs = Math.max(floorMs, endsMs);
    const history = [...(sub.history || []), {
      type: 'refund', source: 'infinitepay_refund', order_nsu: order.order_nsu,
      amountCents: order.amountCents, previousEndsAt: sub.planEndsAt,
      newEndsAt: endsMs > 0 ? new Date(endsMs).toISOString() : null, at: nowIso(),
    }];
    if (!floorMs && endsMs <= nowMs()) {
      // Primeira compra estornada: volta a aguardando pagamento.
      salon.subscription = { ...sub, status: 'pending', planEndsAt: null, history };
    } else {
      salon.subscription = { ...sub, planEndsAt: new Date(endsMs).toISOString(), history };
    }
    salon.updatedAt = nowIso();
    return subscriptionStatus(salon);
  }
  function publicOrder(order) {
    return {
      order_nsu: order.order_nsu, plan: order.plan, amountCents: order.amountCents,
      status: order.status, createdAt: order.createdAt, paidAt: order.paidAt || null,
      refundedAt: order.refundedAt || null,
    };
  }
  function salonView(s) {
    return {
      id: s.id, name: s.name, slug: s.slug, address: s.address || '', whatsapp: s.whatsapp || '',
      instagram: s.instagram || '', hours: s.hours, minAdvanceHours: s.minAdvanceHours,
      maxAdvanceDays: s.maxAdvanceDays, cancelHours: s.cancelHours, slotStepMin: s.slotStepMin,
      logoDataUrl: s.logoDataUrl || '', hasLogo: Boolean(s.logoDataUrl),
      subscription: subscriptionStatus(s),
      createdAt: s.createdAt,
    };
  }
  function serviceView(s) {
    return {
      id: s.id, name: s.name, category: s.category || '', durationMin: s.durationMin,
      priceCents: s.priceCents, professionalIds: s.professionalIds || [], active: s.active !== false,
      demo: Boolean(s.demo), createdAt: s.createdAt, updatedAt: s.updatedAt,
    };
  }
  function professionalView(p) {
    return {
      id: p.id, name: p.name, specialties: p.specialties || '', serviceIds: p.serviceIds || [],
      commissionPct: p.commissionPct || 0, hours: p.hours || null, color: p.color || '#7c3aed',
      active: p.active !== false, userId: p.userId || null, demo: Boolean(p.demo),
      createdAt: p.createdAt, updatedAt: p.updatedAt,
    };
  }
  function clientStats(state, salonId, clientId) {
    const appts = rows(state, 'appointments', salonId).filter((a) => a.clientId === clientId);
    const done = appts.filter((a) => a.status === 'concluido');
    const paid = rows(state, 'payments', salonId)
      .filter((p) => p.clientId === clientId)
      .reduce((sum, p) => sum + p.amountCents + (p.tipCents || 0) - (p.discountCents || 0), 0);
    const last = done.map((a) => a.date).sort().pop() || null;
    return {
      visits: done.length,
      noShows: appts.filter((a) => a.status === 'faltou').length,
      totalSpentCents: paid,
      lastVisit: last,
    };
  }
  function clientView(state, c) {
    return {
      id: c.id, name: c.name, whatsapp: c.whatsapp || '', birthday: c.birthday || '',
      notes: c.notes || '', preferences: c.preferences || '', archived: Boolean(c.archived),
      demo: Boolean(c.demo), stats: clientStats(state, c.salonId, c.id),
      createdAt: c.createdAt, updatedAt: c.updatedAt,
    };
  }
  function appointmentView(state, a) {
    const client = findRow(state, 'clients', a.salonId, a.clientId);
    const service = findRow(state, 'services', a.salonId, a.serviceId);
    const prof = findRow(state, 'professionals', a.salonId, a.professionalId);
    return {
      id: a.id, clientId: a.clientId, professionalId: a.professionalId, serviceId: a.serviceId,
      date: a.date, startMin: a.startMin, endMin: a.startMin + a.durationMin, durationMin: a.durationMin,
      status: a.status, notes: a.notes || '', fitIn: Boolean(a.fitIn), source: a.source || 'equipe',
      priceCents: a.priceCents, demo: Boolean(a.demo),
      clientName: client ? client.name : '', clientWhatsapp: client ? client.whatsapp : '',
      serviceName: service ? service.name : '',
      professionalName: prof ? prof.name : '', professionalColor: prof ? (prof.color || '#7c3aed') : '#7c3aed',
      createdAt: a.createdAt, updatedAt: a.updatedAt,
    };
  }
  function paymentView(state, p) {
    const prof = findRow(state, 'professionals', p.salonId, p.professionalId);
    const service = findRow(state, 'services', p.salonId, p.serviceId);
    const client = findRow(state, 'clients', p.salonId, p.clientId);
    return {
      id: p.id, appointmentId: p.appointmentId, professionalId: p.professionalId,
      serviceId: p.serviceId, clientId: p.clientId, date: p.date,
      amountCents: p.amountCents, method: p.method, kind: p.kind,
      discountCents: p.discountCents || 0, tipCents: p.tipCents || 0,
      commissionCents: p.commissionCents || 0, note: p.note || '',
      professionalName: prof ? prof.name : '', serviceName: service ? service.name : '',
      clientName: client ? client.name : '', createdAt: p.createdAt,
    };
  }
  function blockView(b) {
    return {
      id: b.id, professionalId: b.professionalId || null, date: b.date,
      startMin: b.startMin, endMin: b.endMin, reason: b.reason || '', createdAt: b.createdAt,
    };
  }

  /* ---------------- agenda: horários, conflito, disponibilidade ---------------- */
  function executes(prof, service) {
    const sList = service.professionalIds || [];
    const pList = prof.serviceIds || [];
    if (sList.includes(prof.id) || pList.includes(service.id)) return true;
    return sList.length === 0 && pList.length === 0;
  }
  // Janela efetiva do dia: interseção salão x profissional (se tiver hours).
  function dayWindow(salon, prof, date) {
    const wd = weekday(date);
    const s = (salon.hours || {})[wd];
    if (!s || s.closed) return null;
    let open = hhmmToMin(s.open); let close = hhmmToMin(s.close);
    const breaks = [];
    if (s.breakStart && s.breakEnd) breaks.push([hhmmToMin(s.breakStart), hhmmToMin(s.breakEnd)]);
    if (prof && prof.hours) {
      const p = prof.hours[wd];
      if (p) {
        if (p.closed) return null;
        open = Math.max(open, hhmmToMin(p.open));
        close = Math.min(close, hhmmToMin(p.close));
        if (p.breakStart && p.breakEnd) breaks.push([hhmmToMin(p.breakStart), hhmmToMin(p.breakEnd)]);
      }
    }
    if (close <= open) return null;
    return { open, close, breaks };
  }
  const overlaps = (aStart, aEnd, bStart, bEnd) => aStart < bEnd && bStart < aEnd;

  function checkSlot(state, salon, prof, service, date, startMin, { fitIn = false, ignoreId = null } = {}) {
    const endMin = startMin + service.durationMin;
    const win = dayWindow(salon, prof, date);
    if (!win) throw conflict('O salão (ou o profissional) não atende nesse dia.', 'closed');
    if (startMin < win.open || endMin > win.close) {
      throw conflict(`Fora do horário de atendimento (${minToLabel(win.open)} às ${minToLabel(win.close)}).`, 'closed');
    }
    for (const [bs, be] of win.breaks) {
      if (overlaps(startMin, endMin, bs, be)) throw conflict('Esse horário cai no intervalo.', 'break');
    }
    for (const b of rows(state, 'blocks', salon.id)) {
      if (b.date !== date) continue;
      if (b.professionalId && b.professionalId !== prof.id) continue;
      if (overlaps(startMin, endMin, b.startMin, b.endMin)) {
        throw conflict(b.reason ? `Horário bloqueado: ${b.reason}` : 'Horário bloqueado.', 'blocked');
      }
    }
    if (!fitIn) {
      const clash = rows(state, 'appointments', salon.id).find((a) => a.id !== ignoreId
        && a.professionalId === prof.id && a.date === date
        && ACTIVE_STATUSES.includes(a.status)
        && overlaps(startMin, endMin, a.startMin, a.startMin + a.durationMin));
      if (clash) throw conflict('Já existe um agendamento nesse horário para esse profissional.', 'slot_taken');
    }
    return endMin;
  }
  function isFree(state, salon, prof, service, date, startMin) {
    try { checkSlot(state, salon, prof, service, date, startMin); return true; } catch { return false; }
  }
  function availability(state, salon, service, date, professionalId) {
    let profs = rows(state, 'professionals', salon.id)
      .filter((p) => p.active !== false && executes(p, service));
    if (professionalId && professionalId !== 'any') {
      profs = profs.filter((p) => p.id === professionalId);
    }
    const step = salon.slotStepMin || 30;
    const slots = [];
    for (const prof of profs) {
      const win = dayWindow(salon, prof, date);
      if (!win) continue;
      for (let start = win.open; start + service.durationMin <= win.close; start += step) {
        if (isFree(state, salon, prof, service, date, start)) {
          slots.push({
            startMin: start, endMin: start + service.durationMin,
            label: minToLabel(start), professionalId: prof.id, professionalName: prof.name,
          });
        }
      }
    }
    slots.sort((a, b) => a.startMin - b.startMin || a.professionalName.localeCompare(b.professionalName));
    return slots;
  }
  function checkAdvance(salon, date, startMin) {
    const mins = minutesFromNow(date, startMin);
    if (mins < (salon.minAdvanceHours || 0) * 60) {
      throw conflict(`Agende com pelo menos ${salon.minAdvanceHours}h de antecedência.`, 'too_soon');
    }
    if (diffDays(date, todayStr()) > (salon.maxAdvanceDays || 60)) {
      throw conflict(`Só aceitamos agendamentos até ${salon.maxAdvanceDays} dias à frente.`, 'too_far');
    }
  }
  function assertOwnAgenda(ctx, professionalId) {
    if (ctx.user.role === 'profissional' && ctx.user.professionalId !== professionalId) {
      throw forbidden('Profissional só acessa a própria agenda.');
    }
  }

  function createAppointment(state, salon, input, { source = 'equipe', fitIn = false, client } = {}) {
    const service = findRow(state, 'services', salon.id, String(input.serviceId || ''));
    if (!service || service.active === false) throw notFound('Serviço não encontrado.');
    const date = checkDate(input.date);
    const startMin = num(input.startMin, 'startMin', { min: 0, max: 1439, integer: true });
    let prof = null;
    const wanted = input.professionalId ? String(input.professionalId) : '';
    if (wanted && wanted !== 'any') {
      prof = findRow(state, 'professionals', salon.id, wanted);
      if (!prof || prof.active === false) throw notFound('Profissional não encontrado.');
      if (!executes(prof, service)) throw bad('Esse profissional não executa esse serviço.');
    } else {
      prof = rows(state, 'professionals', salon.id)
        .filter((p) => p.active !== false && executes(p, service))
        .find((p) => isFree(state, salon, p, service, date, startMin)) || null;
      if (!prof) throw conflict('Nenhum profissional livre nesse horário.', 'slot_taken');
    }
    checkSlot(state, salon, prof, service, date, startMin, { fitIn });
    const appt = {
      id: id('apt'), salonId: salon.id, clientId: client.id, professionalId: prof.id,
      serviceId: service.id, date, startMin, durationMin: service.durationMin,
      status: 'agendado', notes: optStr(input, 'notes'), fitIn: Boolean(fitIn), source,
      priceCents: service.priceCents, demo: Boolean(input.demo),
      createdAt: nowIso(), updatedAt: nowIso(),
    };
    state.appointments.push(appt);
    return appt;
  }
  function resolveClient(state, salon, input, { required = true } = {}) {
    if (input.clientId) {
      const c = findRow(state, 'clients', salon.id, String(input.clientId));
      if (!c) throw notFound('Cliente não encontrado.');
      return c;
    }
    const name = optStr(input, 'clientName') || optStr(input, 'name');
    const whatsapp = normWhatsapp(input.clientWhatsapp || input.whatsapp, false);
    if (!name && !whatsapp) {
      if (required) throw bad('Informe a cliente ou o nome e o WhatsApp dela.');
      return null;
    }
    if (!name) throw bad('Informe o nome do cliente.');
    if (whatsapp) {
      const existing = rows(state, 'clients', salon.id).find((c) => digits(c.whatsapp) === whatsapp);
      if (existing) { existing.archived = false; existing.updatedAt = nowIso(); return existing; }
    }
    const client = {
      id: id('cli'), salonId: salon.id, name, whatsapp, birthday: '', notes: '',
      preferences: '', archived: false, demo: Boolean(input.demo),
      createdAt: nowIso(), updatedAt: nowIso(),
    };
    state.clients.push(client);
    return client;
  }

  /* ---------------- builders CRUD ---------------- */
  function buildService(state, salon, input, existing) {
    const s = existing || { id: id('svc'), salonId: salon.id, createdAt: nowIso(), demo: Boolean(input.demo), active: true };
    if (!existing || input.name !== undefined) s.name = reqStr(input, 'name', 'o nome do serviço');
    if (!existing || input.category !== undefined) s.category = optStr(input, 'category');
    if (!existing || input.durationMin !== undefined) {
      s.durationMin = num(input.durationMin, 'durationMin', { min: 5, max: 720, integer: true, fallback: existing ? undefined : 60 });
    }
    if (!existing || input.priceCents !== undefined) s.priceCents = money(input.priceCents, 'priceCents', existing ? undefined : 0);
    if (!existing || input.professionalIds !== undefined) {
      s.professionalIds = idList(input.professionalIds, 'professionalIds')
        .filter((pid) => findRow(state, 'professionals', salon.id, pid));
    }
    if (input.active !== undefined) s.active = bool(input.active, true);
    s.updatedAt = nowIso();
    return s;
  }
  function buildProfessional(state, salon, input, existing) {
    const p = existing || { id: id('pro'), salonId: salon.id, createdAt: nowIso(), demo: Boolean(input.demo), active: true, userId: null };
    if (!existing || input.name !== undefined) p.name = reqStr(input, 'name', 'o nome do profissional');
    if (!existing || input.specialties !== undefined) p.specialties = optStr(input, 'specialties');
    if (!existing || input.serviceIds !== undefined) {
      p.serviceIds = idList(input.serviceIds, 'serviceIds')
        .filter((sid) => findRow(state, 'services', salon.id, sid));
    }
    if (!existing || input.commissionPct !== undefined) {
      p.commissionPct = num(input.commissionPct, 'commissionPct', { min: 0, max: 100, fallback: existing ? undefined : 0 });
    }
    if (input.hours !== undefined) p.hours = input.hours === null ? null : normHours(input.hours, p.hours || salon.hours);
    else if (!existing) p.hours = null;
    if (!existing || input.color !== undefined) {
      const color = optStr(input, 'color', '#7c3aed');
      p.color = /^#[0-9a-fA-F]{6}$/.test(color) ? color : '#7c3aed';
    }
    if (input.active !== undefined) p.active = bool(input.active, true);
    if (input.userId !== undefined) {
      p.userId = input.userId ? String(input.userId) : null;
      if (p.userId && !state.users.find((u) => u.id === p.userId && u.salonId === salon.id)) {
        throw bad('Usuário não encontrado neste salão.');
      }
    }
    p.updatedAt = nowIso();
    return p;
  }
  function buildClient(state, salon, input, existing) {
    const c = existing || { id: id('cli'), salonId: salon.id, createdAt: nowIso(), demo: Boolean(input.demo), archived: false };
    if (!existing || input.name !== undefined) c.name = reqStr(input, 'name', 'o nome do cliente');
    if (!existing || input.whatsapp !== undefined) c.whatsapp = normWhatsapp(input.whatsapp, false);
    if (!existing || input.birthday !== undefined) {
      const b = optStr(input, 'birthday');
      if (b && !DATE_RE.test(b) && !/^\d{2}-\d{2}$/.test(b)) throw bad('Informe o aniversário corretamente (dia e mês).');
      if (DATE_RE.test(b)) checkDate(b, 'aniversário');
      c.birthday = b;
    }
    if (!existing || input.notes !== undefined) c.notes = optStr(input, 'notes', '', 1000);
    if (!existing || input.preferences !== undefined) c.preferences = optStr(input, 'preferences', '', 1000);
    if (input.archived !== undefined) c.archived = bool(input.archived, false);
    c.updatedAt = nowIso();
    return c;
  }
  function crudRoutes(state, ctx, req, kind) {
    // kind: services | professionals | clients
    const { salon, user } = ctx;
    const seg = req.segments; // ['api', kind, id?]
    const builders = { services: buildService, professionals: buildProfessional, clients: buildClient };
    const views = {
      services: (r) => serviceView(r),
      professionals: (r) => professionalView(r),
      clients: (r) => clientView(state, r),
    };
    const singular = { services: 'service', professionals: 'professional', clients: 'client' }[kind];
    const writeRoles = kind === 'clients' ? ['dono', 'gerente', 'recepcao'] : ['dono', 'gerente'];
    if (req.method === 'GET' && seg.length === 2) {
      let list = rows(state, kind, salon.id);
      if (kind === 'clients' && req.query.archived !== '1' && req.query.includeArchived !== '1') {
        list = list.filter((c) => !c.archived);
      }
      if (req.query.active === '1') list = list.filter((r) => r.active !== false);
      list.sort((a, b) => String(a.name).localeCompare(String(b.name)));
      return json(200, { [kind]: list.map(views[kind]) });
    }
    if (req.method === 'GET' && seg.length === 3) {
      const row = findRow(state, kind, salon.id, seg[2]);
      if (!row) throw notFound('Não encontrado.');
      return json(200, { [singular]: views[kind](row) });
    }
    if (req.method === 'POST' && seg.length === 2) {
      requireRole(ctx, writeRoles);
      const row = builders[kind](state, salon, req.body, null);
      state[kind].push(row);
      return json(201, { [singular]: views[kind](row) });
    }
    if (req.method === 'PUT' && seg.length === 3) {
      requireRole(ctx, writeRoles);
      const row = findRow(state, kind, salon.id, seg[2]);
      if (!row) throw notFound('Não encontrado.');
      builders[kind](state, salon, req.body, row);
      return json(200, { [singular]: views[kind](row) });
    }
    if (req.method === 'DELETE' && seg.length === 3) {
      requireRole(ctx, writeRoles);
      const row = findRow(state, kind, salon.id, seg[2]);
      if (!row) throw notFound('Não encontrado.');
      if (kind === 'clients') row.archived = true; else row.active = false;
      row.updatedAt = nowIso();
      return json(200, { ok: true, [singular]: views[kind](row) });
    }
    throw notFound('Rota não encontrada.');
  }

  /* ---------------- financeiro ---------------- */
  function inRange(date, from, to) {
    if (from && date < from) return false;
    if (to && date > to) return false;
    return true;
  }
  function financeScope(ctx) {
    if (ctx.user.role === 'recepcao') throw forbidden('Recepção não acessa o financeiro.');
    return ctx.user.role === 'profissional' ? ctx.user.professionalId : null; // null = tudo
  }
  function scopedPayments(state, ctx, from, to) {
    const onlyProf = financeScope(ctx);
    return rows(state, 'payments', ctx.salon.id)
      .filter((p) => inRange(p.date, from, to))
      .filter((p) => !onlyProf || p.professionalId === onlyProf)
      .sort((a, b) => a.date.localeCompare(b.date) || String(a.createdAt).localeCompare(String(b.createdAt)));
  }
  function receivableList(state, ctx, from, to) {
    const onlyProf = financeScope(ctx);
    const today = todayStr();
    const out = [];
    for (const a of rows(state, 'appointments', ctx.salon.id)) {
      if (onlyProf && a.professionalId !== onlyProf) continue;
      if (!inRange(a.date, from, to)) continue;
      const past = a.date < today || (a.date === today && a.startMin + a.durationMin <= nowMinutes());
      const eligible = a.status === 'concluido'
        || (past && ['agendado', 'confirmado', 'chegou', 'em_atendimento'].includes(a.status));
      if (!eligible) continue;
      const paid = rows(state, 'payments', ctx.salon.id)
        .filter((p) => p.appointmentId === a.id)
        .reduce((s, p) => s + p.amountCents, 0);
      const due = a.priceCents - paid;
      if (due > 0) out.push({ ...appointmentView(state, a), paidCents: paid, dueCents: due });
    }
    out.sort((a, b) => a.date.localeCompare(b.date) || a.startMin - b.startMin);
    return out;
  }
  function financeSummary(state, ctx, from, to) {
    const payments = scopedPayments(state, ctx, from, to);
    const sum = (fn) => payments.reduce((s, p) => s + fn(p), 0);
    const byMethod = {};
    for (const m of PAY_METHODS) byMethod[m] = { method: m, count: 0, totalCents: 0 };
    const byProf = new Map(); const byService = new Map();
    for (const p of payments) {
      byMethod[p.method].count += 1;
      byMethod[p.method].totalCents += p.amountCents;
      const pv = paymentView(state, p);
      if (!byProf.has(p.professionalId)) {
        byProf.set(p.professionalId, { professionalId: p.professionalId, professionalName: pv.professionalName, count: 0, totalCents: 0, commissionCents: 0 });
      }
      const bp = byProf.get(p.professionalId);
      bp.count += 1; bp.totalCents += p.amountCents; bp.commissionCents += p.commissionCents || 0;
      if (!byService.has(p.serviceId)) {
        byService.set(p.serviceId, { serviceId: p.serviceId, serviceName: pv.serviceName, count: 0, totalCents: 0 });
      }
      const bs = byService.get(p.serviceId);
      bs.count += 1; bs.totalCents += p.amountCents;
    }
    const receivable = receivableList(state, ctx, from, to);
    const day = to || todayStr();
    const dayPayments = scopedPayments(state, ctx, day, day);
    const dayByMethod = {};
    for (const p of dayPayments) dayByMethod[p.method] = (dayByMethod[p.method] || 0) + p.amountCents;
    return {
      from: from || null, to: to || null,
      totals: {
        count: payments.length,
        grossCents: sum((p) => p.amountCents),
        discountCents: sum((p) => p.discountCents || 0),
        tipCents: sum((p) => p.tipCents || 0),
        commissionCents: sum((p) => p.commissionCents || 0),
        netCents: sum((p) => p.amountCents + (p.tipCents || 0) - (p.discountCents || 0)),
      },
      byMethod: Object.values(byMethod),
      byProfessional: [...byProf.values()].sort((a, b) => b.totalCents - a.totalCents),
      byService: [...byService.values()].sort((a, b) => b.totalCents - a.totalCents),
      receivable: { totalCents: receivable.reduce((s, r) => s + r.dueCents, 0), items: receivable },
      dayClosing: {
        date: day, count: dayPayments.length,
        totalCents: dayPayments.reduce((s, p) => s + p.amountCents, 0),
        commissionCents: dayPayments.reduce((s, p) => s + (p.commissionCents || 0), 0),
        byMethod: dayByMethod,
      },
    };
  }
  function csvEscape(v) {
    const s = String(v === undefined || v === null ? '' : v);
    return /[";\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  }
  function paymentsCsv(state, payments) {
    const header = ['data', 'cliente', 'profissional', 'servico', 'tipo', 'metodo', 'valor_centavos', 'desconto_centavos', 'gorjeta_centavos', 'comissao_centavos', 'observacao'];
    const lines = [header.join(';')];
    for (const p of payments) {
      const v = paymentView(state, p);
      lines.push([p.date, v.clientName, v.professionalName, v.serviceName, p.kind, p.method,
        p.amountCents, p.discountCents || 0, p.tipCents || 0, p.commissionCents || 0, p.note || '']
        .map(csvEscape).join(';'));
    }
    return `﻿${lines.join('\r\n')}\r\n`;
  }

  /* ---------------- mensagens ---------------- */
  function waLink(whatsapp, text) {
    const d = digits(whatsapp);
    const full = d.length <= 11 ? `55${d}` : d;
    return `https://wa.me/${full}?text=${encodeURIComponent(text)}`;
  }
  function buildMessage(state, ctx, input) {
    const type = String(input.type || '');
    if (!MSG_TYPES.includes(type)) throw bad('Tipo de mensagem inválido. Escolha um dos tipos da lista.');
    let appt = null; let client = null;
    if (input.appointmentId) {
      appt = findRow(state, 'appointments', ctx.salon.id, String(input.appointmentId));
      if (!appt) throw notFound('Agendamento não encontrado.');
      assertOwnAgenda(ctx, appt.professionalId);
      client = findRow(state, 'clients', ctx.salon.id, appt.clientId);
    }
    if (input.clientId) {
      client = findRow(state, 'clients', ctx.salon.id, String(input.clientId));
      if (!client) throw notFound('Cliente não encontrado.');
    }
    if (!client) throw bad('Escolha um agendamento ou uma cliente para montar a mensagem.');
    const first = String(client.name || '').split(' ')[0];
    const salonName = ctx.salon.name;
    const av = appt ? appointmentView(state, appt) : null;
    const when = av ? `${fmtDateBR(av.date)} às ${minToLabel(av.startMin)}` : '';
    let text;
    if (type === 'confirmacao') {
      if (!av) throw bad('Confirmação precisa de um agendamento.');
      text = `Oi, ${first}! Aqui é do ${salonName}. Seu horário de ${av.serviceName} com ${av.professionalName} está confirmado para ${when}. Qualquer imprevisto, me avisa por aqui. Te esperamos!`;
    } else if (type === 'lembrete') {
      if (!av) throw bad('Lembrete precisa de um agendamento.');
      text = `Oi, ${first}! Passando para lembrar do seu horário no ${salonName}: ${av.serviceName} com ${av.professionalName}, ${when}. Se precisar remarcar, é só responder aqui.`;
    } else if (type === 'remarcacao') {
      if (!av) throw bad('Remarcação precisa de um agendamento.');
      text = `Oi, ${first}! Aqui é do ${salonName}. Seu horário de ${av.serviceName} com ${av.professionalName} foi remarcado para ${when}. Confirma pra gente? Obrigado(a)!`;
    } else if (type === 'aniversario') {
      text = `Parabéns, ${first}! 🎉 A equipe do ${salonName} deseja um dia lindo pra você. Que tal comemorar com um cuidado especial? Chama a gente e garante seu horário com carinho.`;
    } else {
      text = `Oi, ${first}! Sentimos sua falta aqui no ${salonName}. Faz um tempinho da sua última visita — que tal agendar um horário essa semana? Responde aqui que a gente encaixa você.`;
    }
    state.messages.push({
      id: id('msg'), salonId: ctx.salon.id, type, clientId: client.id,
      appointmentId: appt ? appt.id : null, byUserId: ctx.user.id, text, createdAt: nowIso(),
    });
    return { type, text, whatsapp: client.whatsapp || '', waLink: client.whatsapp ? waLink(client.whatsapp, text) : '' };
  }

  /* ---------------- dashboard / seed ---------------- */
  function dashboard(state, ctx, date) {
    const { salon, user } = ctx;
    const onlyProf = user.role === 'profissional' ? user.professionalId : null;
    const all = rows(state, 'appointments', salon.id).filter((a) => !onlyProf || a.professionalId === onlyProf);
    const dayAppts = all.filter((a) => a.date === date)
      .sort((a, b) => a.startMin - b.startMin);
    const counts = {};
    for (const s of STATUSES) counts[s] = dayAppts.filter((a) => a.status === s).length;
    const isToday = date === todayStr();
    const upcoming = all
      .filter((a) => ['agendado', 'confirmado', 'chegou', 'em_atendimento'].includes(a.status))
      .filter((a) => a.date > date || (a.date === date && (!isToday || a.startMin >= nowMinutes())))
      .sort((a, b) => a.date.localeCompare(b.date) || a.startMin - b.startMin)
      .slice(0, 8)
      .map((a) => appointmentView(state, a));
    const canFinance = user.role !== 'recepcao';
    const pays = canFinance ? rows(state, 'payments', salon.id).filter((p) => !onlyProf || p.professionalId === onlyProf) : [];
    const monthPrefix = date.slice(0, 7);
    const revenueDay = canFinance ? pays.filter((p) => p.date === date).reduce((s, p) => s + p.amountCents, 0) : null;
    const revenueMonth = canFinance ? pays.filter((p) => p.date.startsWith(monthPrefix)).reduce((s, p) => s + p.amountCents, 0) : null;
    // Ocupação: minutos agendados / minutos disponíveis dos profissionais no dia.
    const profs = rows(state, 'professionals', salon.id)
      .filter((p) => p.active !== false && (!onlyProf || p.id === onlyProf));
    let available = 0;
    for (const prof of profs) {
      const win = dayWindow(salon, prof, date);
      if (!win) continue;
      let mins = win.close - win.open;
      for (const [bs, be] of win.breaks) mins -= Math.max(0, Math.min(be, win.close) - Math.max(bs, win.open));
      available += Math.max(0, mins);
    }
    const booked = dayAppts.filter((a) => ACTIVE_STATUSES.includes(a.status))
      .reduce((s, a) => s + a.durationMin, 0);
    const occupancyPct = available > 0 ? Math.min(100, Math.round((booked / available) * 100)) : 0;
    const monthAppts = all.filter((a) => a.date.startsWith(monthPrefix));
    const topMap = new Map();
    for (const a of monthAppts) {
      if (['cancelado', 'faltou'].includes(a.status)) continue;
      if (!topMap.has(a.serviceId)) topMap.set(a.serviceId, { serviceId: a.serviceId, count: 0, totalCents: 0 });
      const t = topMap.get(a.serviceId);
      t.count += 1; t.totalCents += a.priceCents;
    }
    const topServices = [...topMap.values()]
      .map((t) => ({ ...t, serviceName: (findRow(state, 'services', salon.id, t.serviceId) || {}).name || '' }))
      .sort((a, b) => b.count - a.count).slice(0, 5);
    const mmdd = date.slice(5);
    const clients = rows(state, 'clients', salon.id).filter((c) => !c.archived);
    const birthdays = clients
      .filter((c) => c.birthday && c.birthday.slice(-5) === mmdd)
      .map((c) => clientView(state, c));
    const returnClients = clients
      .map((c) => ({ client: c, stats: clientStats(state, salon.id, c.id) }))
      .filter(({ stats }) => stats.lastVisit && diffDays(date, stats.lastVisit) >= 45)
      .sort((a, b) => a.stats.lastVisit.localeCompare(b.stats.lastVisit))
      .slice(0, 20)
      .map(({ client, stats }) => ({
        ...clientView(state, client),
        daysSinceLastVisit: diffDays(date, stats.lastVisit),
      }));
    return {
      date,
      today: { total: dayAppts.length, counts, appointments: dayAppts.map((a) => appointmentView(state, a)) },
      upcoming,
      revenueDayCents: revenueDay,
      revenueMonthCents: revenueMonth,
      occupancyPct,
      bookedMinutes: booked,
      availableMinutes: available,
      noShows: counts.faltou,
      cancellations: counts.cancelado,
      monthNoShows: monthAppts.filter((a) => a.status === 'faltou').length,
      monthCancellations: monthAppts.filter((a) => a.status === 'cancelado').length,
      topServices,
      birthdays,
      returnClients,
    };
  }

  function seedDemo(state, salon) {
    const already = rows(state, 'services', salon.id).some((s) => s.demo);
    if (already) {
      return {
        seeded: false,
        counts: {
          services: rows(state, 'services', salon.id).filter((s) => s.demo).length,
          professionals: rows(state, 'professionals', salon.id).filter((p) => p.demo).length,
          clients: rows(state, 'clients', salon.id).filter((c) => c.demo).length,
          appointments: rows(state, 'appointments', salon.id).filter((a) => a.demo).length,
        },
      };
    }
    const svcDefs = [
      { name: 'Corte feminino', category: 'Cabelo', durationMin: 60, priceCents: 8000 },
      { name: 'Escova', category: 'Cabelo', durationMin: 45, priceCents: 6000 },
      { name: 'Manicure', category: 'Unhas', durationMin: 60, priceCents: 4500 },
      { name: 'Design de sobrancelha', category: 'Estética', durationMin: 30, priceCents: 4000 },
    ];
    const services = svcDefs.map((d) => buildService(state, salon, { ...d, demo: true }, null));
    services.forEach((s) => state.services.push(s));
    const profDefs = [
      { name: 'Ana (demo)', specialties: 'Cabelo', commissionPct: 40, color: '#db2777', serviceIdx: [0, 1] },
      { name: 'Beatriz (demo)', specialties: 'Unhas', commissionPct: 50, color: '#7c3aed', serviceIdx: [2] },
      { name: 'Carla (demo)', specialties: 'Estética', commissionPct: 45, color: '#059669', serviceIdx: [3, 1] },
    ];
    const profs = profDefs.map((d) => {
      const p = buildProfessional(state, salon, {
        name: d.name, specialties: d.specialties, commissionPct: d.commissionPct, color: d.color,
        serviceIds: d.serviceIdx.map((i) => services[i].id), demo: true,
      }, null);
      state.professionals.push(p);
      return p;
    });
    services.forEach((s) => {
      s.professionalIds = profs.filter((p) => p.serviceIds.includes(s.id)).map((p) => p.id);
    });
    const clientDefs = [
      { name: 'Maria Demo', whatsapp: '92999990001' },
      { name: 'Joana Demo', whatsapp: '92999990002' },
      { name: 'Fernanda Demo', whatsapp: '92999990003' },
      { name: 'Paula Demo', whatsapp: '92999990004' },
    ];
    const clients = clientDefs.map((d) => {
      const c = buildClient(state, salon, { ...d, demo: true }, null);
      state.clients.push(c);
      return c;
    });
    const today = todayStr();
    const plan = [
      { dayOffset: 0, svc: 0, prof: 0, cli: 0 },
      { dayOffset: 0, svc: 2, prof: 1, cli: 1 },
      { dayOffset: 0, svc: 3, prof: 2, cli: 2 },
      { dayOffset: 1, svc: 1, prof: 0, cli: 3 },
      { dayOffset: 1, svc: 2, prof: 1, cli: 0 },
    ];
    let created = 0;
    for (const item of plan) {
      const date = addDays(today, item.dayOffset);
      const service = services[item.svc]; const prof = profs[item.prof];
      const slots = availability(state, salon, service, date, prof.id);
      const slot = slots[Math.min(2, slots.length - 1)];
      const startMin = slot ? slot.startMin : 600;
      try {
        createAppointment(state, salon, {
          serviceId: service.id, professionalId: prof.id, date, startMin, demo: true,
          notes: 'Agendamento de demonstração',
        }, { client: clients[item.cli] });
        created += 1;
      } catch { /* dia fechado: pula sem quebrar o seed */ }
    }
    return {
      seeded: true,
      counts: { services: services.length, professionals: profs.length, clients: clients.length, appointments: created },
    };
  }

  /* ---------------- rotas ---------------- */
  async function route(state, req) {
    const seg = req.segments;
    const body = req.body || {};
    const ip = req.ip || 'unknown';

    /* ----- auth ----- */
    if (req.method === 'POST' && req.path === '/api/auth/register') {
      rateLimit(state, `register:${ip}`);
      const salonName = reqStr(body, 'salonName', 'o nome do salão');
      const name = reqStr(body, 'name', 'seu nome');
      const email = normEmail(body.email);
      const password = checkPassword(body.password);
      if (state.users.some((u) => u.email === email)) {
        throw conflict('Este e-mail já tem um salão cadastrado. Entre com sua conta ou use outro e-mail para criar um novo salão.', 'email_taken');
      }
      const logoDataUrl = validateLogo(body.logoDataUrl);
      let slug = slugify(body.slug || salonName);
      if (!slug) slug = 'salao';
      if (state.salons.some((s) => s.slug === slug)) {
        if (body.slug) throw conflict('Este endereço do link já está sendo usado por outro salão. Escolha outro endereço para o seu link.', 'slug_taken');
        let n = 2;
        while (state.salons.some((s) => s.slug === `${slug}-${n}`)) n += 1;
        slug = `${slug}-${n}`;
      }
      const salon = {
        id: id('sal'), name: salonName, slug, address: optStr(body, 'address'),
        whatsapp: normWhatsapp(body.whatsapp, false), instagram: optStr(body, 'instagram'),
        logoDataUrl, logoUpdatedAt: logoDataUrl ? nowIso() : null,
        // Nasce aguardando pagamento: acesso completo só após o checkout
        // InfinitePay confirmar R$ 100,00 (30 dias). Dados ficam guardados.
        subscription: { status: 'pending', planEndsAt: null, activatedAt: null, history: [] },
        hours: defaultHours(), minAdvanceHours: 2, maxAdvanceDays: 60,
        cancelHours: 4, slotStepMin: 30, createdAt: nowIso(), updatedAt: nowIso(),
      };
      state.salons.push(salon);
      const user = {
        id: id('usr'), salonId: salon.id, name, email, role: 'dono', professionalId: null,
        passwordHash: await hashPassword(password), active: true, createdAt: nowIso(),
      };
      const recoveryCodes = makeRecoveryCodes(user);
      state.users.push(user);
      const token = createSession(state, user);
      return json(201, {
        user: userView(user), salon: salonView(salon), recoveryCodes,
        subscription: subscriptionStatus(salon), plan: PLAN,
      }, { 'set-cookie': sessionCookie(token, req) });
    }
    if (req.method === 'POST' && req.path === '/api/auth/login') {
      const email = String(body.email || '').trim().toLowerCase();
      const key = `login:${ip}:${email}`;
      rateLimit(state, key);
      const user = state.users.find((u) => u.email === email && u.active);
      const ok = user && (await verifyPassword(String(body.password || ''), user.passwordHash));
      if (!ok) throw new HttpError(401, 'E-mail ou senha incorretos.', 'invalid_credentials', { persist: true });
      rateLimitClear(state, key);
      const salon = state.salons.find((s) => s.id === user.salonId);
      const token = createSession(state, user);
      return json(200, { user: userView(user), salon: salonView(salon), subscription: subscriptionStatus(salon) },
        { 'set-cookie': sessionCookie(token, req) });
    }
    if (req.method === 'POST' && req.path === '/api/auth/logout') {
      const token = cookieToken(req);
      if (token) state.sessions = state.sessions.filter((s) => s.tokenHash !== sha256(token));
      return json(200, { ok: true }, { 'set-cookie': clearCookie() });
    }
    if (req.method === 'POST' && req.path === '/api/auth/recovery/reset') {
      const email = String(body.email || '').trim().toLowerCase();
      rateLimit(state, `recovery:${ip}:${email}`);
      const newPassword = checkPassword(body.newPassword);
      const user = state.users.find((u) => u.email === email && u.active);
      const entry = user && (user.recoveryCodes || []).find((c) => !c.usedAt && c.hash === hashCode(body.code || ''));
      if (!user || !entry) {
        throw new HttpError(400, 'Código de recuperação inválido ou já usado.', 'invalid_code', { persist: true });
      }
      entry.usedAt = nowIso();
      user.passwordHash = await hashPassword(newPassword);
      state.sessions = state.sessions.filter((s) => s.userId !== user.id);
      return json(200, { ok: true });
    }
    if (req.method === 'POST' && req.path === '/api/auth/accept-invite') {
      rateLimit(state, `invite:${ip}`);
      const name = reqStr(body, 'name', 'seu nome');
      const email = normEmail(body.email);
      const password = checkPassword(body.password);
      const invite = state.invites.find((i) => !i.usedAt && i.codeHash === hashCode(body.code || ''));
      if (!invite || new Date(invite.expiresAt).getTime() <= nowMs()) {
        throw new HttpError(400, 'Convite inválido ou expirado.', 'invalid_invite', { persist: true });
      }
      if (invite.email && invite.email !== email) throw bad('Este convite foi feito para outro e-mail.');
      if (state.users.some((u) => u.email === email)) throw conflict('Este e-mail já tem um salão cadastrado. Entre com sua conta ou use outro e-mail para criar um novo salão.', 'email_taken');
      const salon = state.salons.find((s) => s.id === invite.salonId);
      if (!salon) throw bad('Convite inválido ou expirado.');
      if (subscriptionStatus(salon).status !== 'active') {
        throw new HttpError(402, 'A agenda deste salão está pausada. Peça para o dono ativar ou renovar.', 'subscription_inactive');
      }
      let professionalId = invite.professionalId || null;
      if (body.professionalId) {
        const prof = findRow(state, 'professionals', salon.id, String(body.professionalId));
        if (!prof) throw bad('Profissional não encontrado neste salão.');
        professionalId = prof.id;
      }
      if (professionalId && !findRow(state, 'professionals', salon.id, professionalId)) professionalId = null;
      const user = {
        id: id('usr'), salonId: salon.id, name, email, role: invite.role,
        professionalId: invite.role === 'profissional' ? professionalId : (professionalId || null),
        passwordHash: await hashPassword(password), active: true, createdAt: nowIso(),
      };
      const recoveryCodes = makeRecoveryCodes(user);
      state.users.push(user);
      invite.usedAt = nowIso();
      invite.usedByUserId = user.id;
      if (user.professionalId) {
        const prof = findRow(state, 'professionals', salon.id, user.professionalId);
        if (prof) { prof.userId = user.id; prof.updatedAt = nowIso(); }
      }
      const token = createSession(state, user);
      return json(201, { user: userView(user), salon: salonView(salon), recoveryCodes },
        { 'set-cookie': sessionCookie(token, req) });
    }

    if (req.method === 'GET' && req.path === '/api/plan') {
      return json(200, {
        plan: PLAN, priceCents: PLAN.priceCents, days: PLAN.days,
        priceLabel: 'R$ 100,00', renewal: 'manual',
        message: 'R$ 100,00 por 30 dias de agenda ativa. Sem renovação automática: para continuar, renove quando quiser e os dias somam ao vencimento.',
      });
    }

    /* ----- público (sem login) ----- */
    if (seg[1] === 'public' && seg[2]) {
      const salon = state.salons.find((s) => s.slug === slugify(decodeURIComponent(seg[2])));
      // Erro genérico: não vaza se o slug existe ou não além do 404 padrão.
      if (!salon) throw notFound('Página não encontrada.');
      const subStatus = subscriptionStatus(salon);
      const paused = subStatus.status !== 'active';
      const pausedMessage = 'Nosso agendamento online está pausado no momento. Fale com a gente pelo WhatsApp para marcar seu horário.';
      if (paused && seg.length === 4) {
        throw new HttpError(402, pausedMessage, 'subscription_inactive');
      }
      const pubServices = paused ? [] : rows(state, 'services', salon.id).filter((s) => s.active !== false);
      const pubProfs = paused ? [] : rows(state, 'professionals', salon.id).filter((p) => p.active !== false);
      if (req.method === 'GET' && seg.length === 3) {
        return json(200, {
          paused, pausedMessage: paused ? pausedMessage : '',
          salon: {
            name: salon.name, slug: salon.slug, address: salon.address || '',
            whatsapp: salon.whatsapp || '', instagram: salon.instagram || '',
            logoDataUrl: salon.logoDataUrl || '',
          },
          services: pubServices.map((s) => ({
            id: s.id, name: s.name, category: s.category || '', durationMin: s.durationMin,
            priceCents: s.priceCents, professionalIds: s.professionalIds || [],
          })),
          professionals: pubProfs.map((p) => ({
            id: p.id, name: p.name, specialties: p.specialties || '',
            color: p.color || '#7c3aed', serviceIds: p.serviceIds || [],
          })),
        });
      }
      if (req.method === 'GET' && seg.length === 4 && seg[3] === 'availability') {
        const service = pubServices.find((s) => s.id === String(req.query.serviceId || ''));
        if (!service) throw notFound('Serviço não encontrado.');
        const date = checkDate(req.query.date);
        let slots = availability(state, salon, service, date, req.query.professionalId || 'any');
        slots = slots.filter((s) => minutesFromNow(date, s.startMin) >= (salon.minAdvanceHours || 0) * 60)
          .filter(() => diffDays(date, todayStr()) <= (salon.maxAdvanceDays || 60));
        return json(200, { date, slots });
      }
      if (req.method === 'POST' && seg.length === 4 && seg[3] === 'book') {
        if (body.website) { // honeypot: finge sucesso, não cria nada
          return json(201, {
            appointment: null,
            salon: { name: salon.name, slug: salon.slug },
            message: 'Recebido! O salão confirma seu horário pelo WhatsApp.',
          });
        }
        const whatsapp = normWhatsapp(body.whatsapp, true);
        rateLimit(state, `pubbook-ip:${ip}:${salon.id}`, publicRateCfg);
        rateLimit(state, `pubbook-tel:${whatsapp}:${salon.id}`, publicRateCfg);
        const name = reqStr(body, 'name', 'seu nome');
        const date = checkDate(body.date);
        const startMin = num(body.startMin, 'startMin', { min: 0, max: 1439, integer: true });
        checkAdvance(salon, date, startMin);
        const client = resolveClient(state, salon, { name, whatsapp });
        let appt;
        try {
          appt = createAppointment(state, salon, {
            serviceId: body.serviceId, professionalId: body.professionalId || 'any',
            date, startMin, notes: optStr(body, 'notes'),
          }, { source: 'publico', client });
        } catch (err) {
          if (err instanceof HttpError && err.status === 409) {
            err.persist = true; // mantém o contador anti-spam
          }
          throw err;
        }
        const av = appointmentView(state, appt);
        return json(201, {
          appointment: av,
          salon: { name: salon.name, slug: salon.slug, whatsapp: salon.whatsapp || '', address: salon.address || '' },
          message: `Pronto, ${name.split(' ')[0]}! ${av.serviceName} com ${av.professionalName} em ${fmtDateBR(date)} às ${minToLabel(startMin)} no ${salon.name}. O salão confirma pelo WhatsApp.`,
        });
      }
      throw notFound('Rota não encontrada.');
    }

    /* ----- daqui em diante: autenticado ----- */
    const ctx = requireAuth(state, req);
    const { salon, user } = ctx;

    // Portão da assinatura: pendente só completa dados/logo e paga;
    // expirado consulta/exporta (GET) e renova. Dados nunca são apagados.
    const subNow = subscriptionStatus(salon);
    const alwaysAllowed = [
      'GET /api/me', 'GET /api/salon', 'PUT /api/salon',
      'POST /api/salon/logo', 'DELETE /api/salon/logo', 'GET /api/salon/card',
      'GET /api/subscription', 'GET /api/orders',
      'POST /api/auth/recovery/regenerate',
    ];
    if (subNow.status === 'pending' && !alwaysAllowed.includes(`${req.method} ${req.path}`)) {
      throw new HttpError(402,
        'Sua agenda ainda não está ativa. Ative por R$ 100,00 (30 dias) para liberar agenda, clientes e link público.',
        'payment_required', { data: { subscription: subNow, plan: PLAN } });
    }
    if (subNow.status === 'expired' && req.method !== 'GET'
      && !['POST /api/auth/recovery/regenerate', 'POST /api/salon/logo', 'DELETE /api/salon/logo'].includes(`${req.method} ${req.path}`)) {
      throw new HttpError(402,
        'Sua agenda venceu e está em modo leitura: você consulta e exporta tudo, e o link público fica pausado. Renove por R$ 100,00 (30 dias) para voltar a agendar.',
        'subscription_expired', { data: { subscription: subNow, plan: PLAN } });
    }

    if (req.method === 'GET' && req.path === '/api/me') {
      return json(200, { user: userView(user), salon: salonView(salon), subscription: subNow, plan: PLAN });
    }
    if (req.method === 'GET' && req.path === '/api/subscription') {
      return json(200, { subscription: subNow, plan: PLAN });
    }
    if (req.method === 'GET' && req.path === '/api/orders') {
      const orders = rows(state, 'orders', salon.id)
        .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))
        .slice(0, 20).map(publicOrder);
      return json(200, { orders, subscription: subNow, plan: PLAN });
    }
    if (req.method === 'POST' && req.path === '/api/salon/logo') {
      requireRole(ctx, ['dono', 'gerente']);
      salon.logoDataUrl = validateLogo(body.logoDataUrl);
      if (!salon.logoDataUrl) throw bad('Envie a foto/logo do salão.');
      salon.logoUpdatedAt = nowIso();
      salon.updatedAt = nowIso();
      return json(200, { salon: salonView(salon) });
    }
    if (req.method === 'DELETE' && req.path === '/api/salon/logo') {
      requireRole(ctx, ['dono', 'gerente']);
      salon.logoDataUrl = '';
      salon.logoUpdatedAt = null;
      salon.updatedAt = nowIso();
      return json(200, { salon: salonView(salon) });
    }
    if (req.method === 'GET' && req.path === '/api/salon/card') {
      // Dados do cartão compartilhável; QR gerado localmente, sem rede.
      const publicUrl = `${publicBaseUrl(req)}/agendar/${salon.slug}`;
      let qrSvg = '';
      try {
        const qrcode = require('qrcode-generator');
        const qr = qrcode(0, 'M');
        qr.addData(publicUrl, 'Byte');
        qr.make();
        qrSvg = qr.createSvgTag({ cellSize: 8, margin: 16, scalable: true });
      } catch { qrSvg = ''; }
      const shareText = `Agende seu horário no ${salon.name} pelo link: ${publicUrl}`;
      return json(200, {
        salon: {
          name: salon.name, slug: salon.slug, whatsapp: salon.whatsapp || '',
          instagram: salon.instagram || '', address: salon.address || '',
          logoDataUrl: salon.logoDataUrl || '',
        },
        publicUrl, qrSvg, shareText,
        whatsappShareUrl: `https://api.whatsapp.com/send?text=${encodeURIComponent(shareText)}`,
        subscription: subNow,
      });
    }
    if (req.method === 'POST' && req.path === '/api/auth/recovery/regenerate') {
      const ok = await verifyPassword(String(body.password || ''), user.passwordHash);
      if (!ok) throw new HttpError(401, 'Senha incorreta.', 'invalid_credentials');
      const recoveryCodes = makeRecoveryCodes(user);
      return json(200, { recoveryCodes });
    }
    if (req.method === 'POST' && req.path === '/api/invites') {
      requireRole(ctx, ['dono', 'gerente']);
      const role = String(body.role || '');
      if (!ROLES.includes(role)) throw bad('Perfil inválido. Escolha dono, gerente, profissional ou recepção.');
      if (user.role === 'gerente' && role === 'dono') throw forbidden('Gerente não convida dono.');
      const email = body.email ? normEmail(body.email) : '';
      let professionalId = null;
      if (body.professionalId) {
        const prof = findRow(state, 'professionals', salon.id, String(body.professionalId));
        if (!prof) throw bad('Profissional não encontrado neste salão.');
        professionalId = prof.id;
      }
      const code = randomCode(3, 4);
      const invite = {
        id: id('inv'), salonId: salon.id, role, email, professionalId,
        codeHash: hashCode(code), createdBy: user.id, createdAt: nowIso(),
        expiresAt: new Date(nowMs() + 7 * 86400 * 1000).toISOString(), usedAt: null,
      };
      state.invites.push(invite);
      return json(201, { code, role, email: email || null, professionalId, expiresAt: invite.expiresAt });
    }
    if (req.method === 'GET' && req.path === '/api/salon') {
      return json(200, { salon: salonView(salon) });
    }
    if (req.method === 'PUT' && req.path === '/api/salon') {
      requireRole(ctx, ['dono', 'gerente']);
      if (body.name !== undefined) salon.name = reqStr(body, 'name', 'o nome do salão');
      if (body.slug !== undefined) {
        const slug = slugify(body.slug);
        if (!slug) throw bad('Endereço do link inválido. Use letras, números e hífens.');
        if (state.salons.some((s) => s.id !== salon.id && s.slug === slug)) {
          throw conflict('Este endereço do link já está sendo usado por outro salão. Escolha outro endereço para o seu link.', 'slug_taken');
        }
        salon.slug = slug;
      }
      if (body.address !== undefined) salon.address = optStr(body, 'address');
      if (body.whatsapp !== undefined) salon.whatsapp = normWhatsapp(body.whatsapp, false);
      if (body.instagram !== undefined) salon.instagram = optStr(body, 'instagram');
      if (body.logoDataUrl !== undefined) {
        salon.logoDataUrl = validateLogo(body.logoDataUrl);
        salon.logoUpdatedAt = salon.logoDataUrl ? nowIso() : null;
      }
      if (body.hours !== undefined) salon.hours = normHours(body.hours, salon.hours);
      if (body.minAdvanceHours !== undefined) salon.minAdvanceHours = num(body.minAdvanceHours, 'minAdvanceHours', { min: 0, max: 720 });
      if (body.maxAdvanceDays !== undefined) salon.maxAdvanceDays = num(body.maxAdvanceDays, 'maxAdvanceDays', { min: 1, max: 365, integer: true });
      if (body.cancelHours !== undefined) salon.cancelHours = num(body.cancelHours, 'cancelHours', { min: 0, max: 720 });
      if (body.slotStepMin !== undefined) salon.slotStepMin = num(body.slotStepMin, 'slotStepMin', { min: 5, max: 240, integer: true });
      salon.updatedAt = nowIso();
      return json(200, { salon: salonView(salon) });
    }
    if (['services', 'professionals', 'clients'].includes(seg[1])) {
      return crudRoutes(state, ctx, req, seg[1]);
    }

    /* ----- agendamentos ----- */
    if (seg[1] === 'appointments') {
      if (req.method === 'GET' && seg.length === 2) {
        let list = rows(state, 'appointments', salon.id);
        if (user.role === 'profissional') list = list.filter((a) => a.professionalId === user.professionalId);
        const { from, to, professionalId, status } = req.query;
        if (from) list = list.filter((a) => a.date >= checkDate(from, 'from'));
        if (to) list = list.filter((a) => a.date <= checkDate(to, 'to'));
        if (professionalId) list = list.filter((a) => a.professionalId === professionalId);
        if (status) list = list.filter((a) => a.status === status);
        list.sort((a, b) => a.date.localeCompare(b.date) || a.startMin - b.startMin);
        return json(200, { appointments: list.map((a) => appointmentView(state, a)) });
      }
      if (req.method === 'POST' && seg.length === 2) {
        const fitIn = bool(body.fitIn, false);
        if (body.professionalId && body.professionalId !== 'any') assertOwnAgenda(ctx, String(body.professionalId));
        const client = resolveClient(state, salon, body);
        const appt = createAppointment(state, salon, body, { source: 'equipe', fitIn, client });
        assertOwnAgenda(ctx, appt.professionalId);
        return json(201, { appointment: appointmentView(state, appt) });
      }
      const appt = seg[2] ? findRow(state, 'appointments', salon.id, seg[2]) : null;
      if (seg.length >= 3 && !appt) throw notFound('Agendamento não encontrado.');
      if (appt) assertOwnAgenda(ctx, appt.professionalId);
      if (req.method === 'GET' && seg.length === 3) {
        return json(200, { appointment: appointmentView(state, appt) });
      }
      if (req.method === 'PUT' && seg.length === 3) {
        const serviceId = body.serviceId ? String(body.serviceId) : appt.serviceId;
        const service = findRow(state, 'services', salon.id, serviceId);
        if (!service) throw notFound('Serviço não encontrado.');
        const professionalId = body.professionalId ? String(body.professionalId) : appt.professionalId;
        assertOwnAgenda(ctx, professionalId);
        const prof = findRow(state, 'professionals', salon.id, professionalId);
        if (!prof) throw notFound('Profissional não encontrado.');
        if (!executes(prof, service)) throw bad('Esse profissional não executa esse serviço.');
        const date = body.date !== undefined ? checkDate(body.date) : appt.date;
        const startMin = body.startMin !== undefined
          ? num(body.startMin, 'startMin', { min: 0, max: 1439, integer: true }) : appt.startMin;
        const fitIn = body.fitIn !== undefined ? bool(body.fitIn, false) : appt.fitIn;
        if (ACTIVE_STATUSES.includes(appt.status)) {
          checkSlot(state, salon, prof, service, date, startMin, { fitIn, ignoreId: appt.id });
        }
        if (body.clientId) {
          const c = findRow(state, 'clients', salon.id, String(body.clientId));
          if (!c) throw notFound('Cliente não encontrado.');
          appt.clientId = c.id;
        }
        appt.serviceId = service.id;
        appt.professionalId = prof.id;
        appt.date = date;
        appt.startMin = startMin;
        appt.durationMin = service.durationMin;
        appt.priceCents = body.priceCents !== undefined ? money(body.priceCents, 'priceCents') : service.priceCents;
        if (body.notes !== undefined) appt.notes = optStr(body, 'notes');
        if (body.status !== undefined) {
          if (!STATUSES.includes(body.status)) throw bad('Situação inválida para esse agendamento.');
          appt.status = body.status;
        }
        appt.fitIn = fitIn;
        appt.updatedAt = nowIso();
        return json(200, { appointment: appointmentView(state, appt) });
      }
      if (req.method === 'POST' && seg.length === 4 && seg[3] === 'status') {
        const status = String(body.status || '');
        if (!STATUSES.includes(status)) throw bad('Situação inválida para esse agendamento.');
        appt.status = status;
        appt.updatedAt = nowIso();
        return json(200, { appointment: appointmentView(state, appt) });
      }
      if (req.method === 'POST' && seg.length === 4 && seg[3] === 'reschedule') {
        const date = checkDate(body.date);
        const startMin = num(body.startMin, 'startMin', { min: 0, max: 1439, integer: true });
        const professionalId = body.professionalId ? String(body.professionalId) : appt.professionalId;
        assertOwnAgenda(ctx, professionalId);
        const prof = findRow(state, 'professionals', salon.id, professionalId);
        if (!prof) throw notFound('Profissional não encontrado.');
        const service = findRow(state, 'services', salon.id, appt.serviceId);
        if (!service) throw notFound('Serviço não encontrado.');
        if (!executes(prof, service)) throw bad('Esse profissional não executa esse serviço.');
        checkSlot(state, salon, prof, service, date, startMin, { fitIn: appt.fitIn, ignoreId: appt.id });
        appt.date = date;
        appt.startMin = startMin;
        appt.professionalId = prof.id;
        if (['cancelado', 'faltou'].includes(appt.status)) appt.status = 'agendado';
        appt.updatedAt = nowIso();
        return json(200, { appointment: appointmentView(state, appt) });
      }
      if (req.method === 'DELETE' && seg.length === 3) {
        appt.status = 'cancelado';
        appt.updatedAt = nowIso();
        return json(200, { ok: true, appointment: appointmentView(state, appt) });
      }
      throw notFound('Rota não encontrada.');
    }

    /* ----- bloqueios ----- */
    if (seg[1] === 'blocks') {
      if (req.method === 'GET' && seg.length === 2) {
        let list = rows(state, 'blocks', salon.id);
        if (req.query.from) list = list.filter((b) => b.date >= checkDate(req.query.from, 'from'));
        if (req.query.to) list = list.filter((b) => b.date <= checkDate(req.query.to, 'to'));
        if (req.query.professionalId) list = list.filter((b) => !b.professionalId || b.professionalId === req.query.professionalId);
        list.sort((a, b) => a.date.localeCompare(b.date) || a.startMin - b.startMin);
        return json(200, { blocks: list.map(blockView) });
      }
      if (req.method === 'POST' && seg.length === 2) {
        const professionalId = body.professionalId ? String(body.professionalId) : null;
        if (user.role === 'profissional') {
          if (professionalId !== user.professionalId) throw forbidden('Profissional só bloqueia a própria agenda.');
        } else requireRole(ctx, ['dono', 'gerente', 'recepcao']);
        if (professionalId && !findRow(state, 'professionals', salon.id, professionalId)) {
          throw notFound('Profissional não encontrado.');
        }
        const date = checkDate(body.date);
        const startMin = num(body.startMin, 'startMin', { min: 0, max: 1439, integer: true });
        const endMin = num(body.endMin, 'endMin', { min: 1, max: 1440, integer: true });
        if (endMin <= startMin) throw bad('O fim do bloqueio precisa ser depois do início.');
        const block = {
          id: id('blk'), salonId: salon.id, professionalId, date, startMin, endMin,
          reason: optStr(body, 'reason'), createdAt: nowIso(),
        };
        state.blocks.push(block);
        return json(201, { block: blockView(block) });
      }
      if (req.method === 'DELETE' && seg.length === 3) {
        const block = findRow(state, 'blocks', salon.id, seg[2]);
        if (!block) throw notFound('Bloqueio não encontrado.');
        if (user.role === 'profissional') {
          if (block.professionalId !== user.professionalId) throw forbidden('Profissional só remove bloqueio da própria agenda.');
        } else requireRole(ctx, ['dono', 'gerente', 'recepcao']);
        state.blocks = state.blocks.filter((b) => b.id !== block.id);
        return json(200, { ok: true });
      }
      throw notFound('Rota não encontrada.');
    }

    /* ----- disponibilidade (equipe) ----- */
    if (req.method === 'GET' && req.path === '/api/availability') {
      const service = findRow(state, 'services', salon.id, String(req.query.serviceId || ''));
      if (!service) throw notFound('Serviço não encontrado.');
      const date = checkDate(req.query.date);
      const slots = availability(state, salon, service, date, req.query.professionalId || 'any');
      return json(200, { date, slots });
    }

    /* ----- financeiro ----- */
    if (req.method === 'POST' && req.path === '/api/payments') {
      requireRole(ctx, ['dono', 'gerente']);
      const appt = findRow(state, 'appointments', salon.id, String(body.appointmentId || ''));
      if (!appt) throw notFound('Agendamento não encontrado.');
      const amountCents = money(body.amountCents, 'amountCents');
      if (amountCents <= 0) throw bad('Informe um valor maior que zero.');
      const method = String(body.method || '');
      if (!PAY_METHODS.includes(method)) throw bad('Forma de pagamento inválida. Escolha Pix, cartão, dinheiro ou outro.');
      const kind = String(body.kind || 'pagamento');
      if (!PAY_KINDS.includes(kind)) throw bad('Tipo de pagamento inválido. Escolha pagamento ou sinal/entrada.');
      const prof = findRow(state, 'professionals', salon.id, appt.professionalId);
      const pct = prof ? (prof.commissionPct || 0) : 0;
      const payment = {
        id: id('pay'), salonId: salon.id, appointmentId: appt.id,
        professionalId: appt.professionalId, serviceId: appt.serviceId, clientId: appt.clientId,
        date: body.date ? checkDate(body.date) : todayStr(),
        amountCents, method, kind,
        discountCents: money(body.discountCents, 'discountCents', 0),
        tipCents: money(body.tipCents, 'tipCents', 0),
        commissionCents: Math.round((amountCents * pct) / 100),
        note: optStr(body, 'note'), createdBy: user.id, createdAt: nowIso(),
      };
      state.payments.push(payment);
      return json(201, { payment: paymentView(state, payment) });
    }
    if (req.method === 'GET' && req.path === '/api/payments') {
      const from = req.query.from ? checkDate(req.query.from, 'from') : null;
      const to = req.query.to ? checkDate(req.query.to, 'to') : null;
      const payments = scopedPayments(state, ctx, from, to);
      return json(200, { payments: payments.map((p) => paymentView(state, p)) });
    }
    if (req.method === 'GET' && req.path === '/api/finance/summary') {
      const from = req.query.from ? checkDate(req.query.from, 'from') : null;
      const to = req.query.to ? checkDate(req.query.to, 'to') : null;
      return json(200, financeSummary(state, ctx, from, to));
    }
    if (req.method === 'GET' && req.path === '/api/finance/export.csv') {
      const from = req.query.from ? checkDate(req.query.from, 'from') : null;
      const to = req.query.to ? checkDate(req.query.to, 'to') : null;
      const payments = scopedPayments(state, ctx, from, to);
      return {
        status: 200,
        headers: {
          'content-type': 'text/csv; charset=utf-8',
          'content-disposition': 'attachment; filename="financeiro-salao.csv"',
        },
        body: paymentsCsv(state, payments),
      };
    }

    /* ----- dashboard / mensagens / seed ----- */
    if (req.method === 'GET' && req.path === '/api/dashboard') {
      const date = req.query.date ? checkDate(req.query.date) : todayStr();
      return json(200, dashboard(state, ctx, date));
    }
    if (req.method === 'POST' && req.path === '/api/messages/generate') {
      return json(200, buildMessage(state, ctx, body));
    }
    if (req.method === 'POST' && req.path === '/api/seed') {
      requireRole(ctx, ['dono']);
      return json(200, seedDemo(state, salon));
    }

    throw notFound('Rota não encontrada.');
  }

  /* ----- checkout InfinitePay (fora da transação: rede não segura o banco) ----- */
  async function createCheckout(req) {
    const prepared = await store.transact((state) => {
      const ctx = requireAuth(state, req);
      requireRole(ctx, ['dono', 'gerente']);
      rateLimit(state, `checkout:${ctx.user.id}`, { max: 10, windowMs: 60 * 60 * 1000 });
      const order = {
        id: id('ord'),
        order_nsu: `SA-${nowMs().toString(36)}-${crypto.randomBytes(5).toString('hex')}`,
        salonId: ctx.salon.id, userId: ctx.user.id, plan: PLAN.id,
        amountCents: PLAN.priceCents, status: 'pending',
        slug: null, transaction_nsu: null, checkoutUrl: null,
        previousEndsAt: null, activatedEndsAt: null,
        createdAt: nowIso(), updatedAt: nowIso(), paidAt: null, refundedAt: null,
      };
      state.orders.push(order);
      return {
        order: { ...order },
        customer: { name: ctx.user.name, email: ctx.user.email },
        salonName: ctx.salon.name,
      };
    });
    const { order } = prepared;
    const base = publicBaseUrl(req);
    let result;
    try {
      result = await infinitePay('/links', {
        handle: infinitePayHandle(),
        items: [{ description: `Salão Agenda — agenda ativa por ${PLAN.days} dias`, price: PLAN.priceCents, quantity: 1 }],
        order_nsu: order.order_nsu,
        redirect_url: `${base}/pagamento/retorno?order_nsu=${encodeURIComponent(order.order_nsu)}`,
        webhook_url: `${base}/api/webhooks/infinitepay`,
        customer: prepared.customer,
      });
    } catch (err) {
      await store.transact((state) => {
        const o = state.orders.find((x) => x.order_nsu === order.order_nsu);
        if (o) { o.status = 'checkout_error'; o.updatedAt = nowIso(); }
      });
      console.error('[salao-agenda] checkout erro de rede:', err && err.message ? err.message : err);
      return json(502, { error: 'checkout_unavailable', message: 'Não foi possível abrir o checkout agora. Tente de novo em instantes.' });
    }
    const checkoutUrl = result.data.url || result.data.link || result.data.checkout_url || result.data.checkoutUrl;
    let validUrl = false;
    try { validUrl = new URL(checkoutUrl).protocol === 'https:'; } catch { validUrl = false; }
    if (!result.ok || !validUrl) {
      await store.transact((state) => {
        const o = state.orders.find((x) => x.order_nsu === order.order_nsu);
        if (o) { o.status = 'checkout_error'; o.updatedAt = nowIso(); }
      });
      console.error('[salao-agenda] checkout InfinitePay respondeu', result.status);
      return json(502, { error: 'checkout_unavailable', message: 'Não foi possível abrir o checkout agora. Tente de novo em instantes.' });
    }
    const saved = await store.transact((state) => {
      const o = state.orders.find((x) => x.order_nsu === order.order_nsu);
      o.slug = result.data.slug || result.data.invoice_slug || o.slug;
      o.checkoutUrl = checkoutUrl;
      o.updatedAt = nowIso();
      const salon = state.salons.find((s) => s.id === o.salonId);
      return { order: publicOrder(o), subscription: subscriptionStatus(salon) };
    });
    return json(201, { checkoutUrl, order: saved.order, subscription: saved.subscription, plan: PLAN });
  }

  // Confirma um pedido: webhook/retorno só avisam; ativa SOMENTE com
  // payment_check paid:true e valor exato de 10000 centavos. Idempotente:
  // pedido já pago nunca ativa de novo (webhook duplicado é inofensivo).
  async function confirmOrderFlow(orderNsu, { transaction_nsu, slug, salonId } = {}) {
    const snapshot = await store.transact((state) => {
      const order = state.orders.find((o) => o.order_nsu === orderNsu);
      if (!order || (salonId && order.salonId !== salonId)) {
        throw notFound('Pedido não encontrado.');
      }
      if (transaction_nsu) order.transaction_nsu = String(transaction_nsu).slice(0, 160);
      if (slug) order.slug = String(slug).slice(0, 200);
      order.updatedAt = nowIso();
      const salon = state.salons.find((s) => s.id === order.salonId);
      return { order: { ...order }, subscription: subscriptionStatus(salon) };
    });
    const { order } = snapshot;
    if (order.status === 'paid') {
      return { paid: true, already: true, order: publicOrder(order), subscription: snapshot.subscription };
    }
    if (order.status === 'refunded') {
      return { paid: false, refunded: true, order: publicOrder(order), subscription: snapshot.subscription };
    }
    if (!order.transaction_nsu || !order.slug) {
      return { paid: false, reason: 'missing_transaction', order: publicOrder(order), subscription: snapshot.subscription };
    }
    if (order.amountCents !== PLAN.priceCents) {
      return { paid: false, reason: 'invalid_order', order: publicOrder(order), subscription: snapshot.subscription };
    }
    const { ok, data } = await infinitePay('/payment_check', {
      handle: infinitePayHandle(),
      order_nsu: order.order_nsu,
      transaction_nsu: order.transaction_nsu,
      slug: order.slug,
    });
    const amount = Number(data.amount ?? data.paid_amount ?? 0);
    const paidAmount = Number(data.paid_amount ?? data.amount ?? 0);
    const confirmed = ok && data.success !== false && data.paid === true
      && amount === PLAN.priceCents && paidAmount === PLAN.priceCents;
    return store.transact((state) => {
      const o = state.orders.find((x) => x.order_nsu === orderNsu);
      const salon = state.salons.find((s) => s.id === o.salonId);
      if (o.status === 'paid') {
        return { paid: true, already: true, order: publicOrder(o), subscription: subscriptionStatus(salon) };
      }
      if (o.status === 'refunded') {
        return { paid: false, refunded: true, order: publicOrder(o), subscription: subscriptionStatus(salon) };
      }
      if (!confirmed) {
        if (data.paid === false) o.status = 'payment_not_confirmed';
        o.lastCheckAt = nowIso();
        o.updatedAt = nowIso();
        return {
          paid: false, reason: 'not_paid', order: publicOrder(o),
          subscription: subscriptionStatus(salon),
          check: { paid: data.paid === true, amount, paidAmount },
        };
      }
      const subscription = activateSalon(salon, o, 'infinitepay');
      o.status = 'paid';
      o.paidAt = nowIso();
      o.captureMethod = data.capture_method || null;
      o.updatedAt = nowIso();
      return { paid: true, already: false, order: publicOrder(o), subscription };
    });
  }

  async function handleWebhook(req) {
    const body = req.body || {};
    const orderNsu = String(body.order_nsu || body.orderNsu || '').slice(0, 120);
    const event = String(body.event || body.status || body.type || '').toLowerCase();
    const pre = await store.transact((state) => {
      rateLimit(state, `webhook:${req.ip || 'unknown'}`, { max: 120, windowMs: 15 * 60 * 1000 });
      const order = state.orders.find((o) => o.order_nsu === orderNsu);
      if (!order) throw new HttpError(400, 'Pedido desconhecido.', 'unknown_order', { persist: true });
      if (['refunded', 'chargeback', 'refund'].includes(event)) {
        if (order.status === 'paid') {
          const salon = state.salons.find((s) => s.id === order.salonId);
          order.status = 'refunded';
          order.refundedAt = nowIso();
          order.updatedAt = nowIso();
          refundSalon(salon, order);
        }
        return { done: true, body: { ok: true, paid: false, refunded: order.status === 'refunded', status: order.status } };
      }
      if (['canceled', 'cancelled', 'payment_failed'].includes(event) && order.status !== 'paid') {
        order.status = 'canceled';
        order.updatedAt = nowIso();
        return { done: true, body: { ok: true, paid: false, status: order.status } };
      }
      return { done: false };
    });
    if (pre.done) return json(200, pre.body);
    try {
      const result = await confirmOrderFlow(orderNsu, {
        transaction_nsu: body.transaction_nsu || body.transactionNsu,
        slug: body.invoice_slug || body.slug,
      });
      return json(200, { ok: true, paid: result.paid, status: result.order.status });
    } catch (err) {
      if (err instanceof HttpError) throw err;
      console.error('[salao-agenda] webhook erro ao confirmar:', err && err.message ? err.message : err);
      return json(400, { ok: false }); // InfinitePay reenvia em erro
    }
  }

  async function handle(rawReq) {
    const req = { ...rawReq };
    req.method = String(req.method || 'GET').toUpperCase();
    req.path = String(req.path || '/').split('?')[0];
    if (req.path.length > 1 && req.path.endsWith('/')) req.path = req.path.replace(/\/+$/, '');
    req.query = req.query && typeof req.query === 'object' ? req.query : {};
    req.headers = {};
    for (const [k, v] of Object.entries(rawReq.headers || {})) req.headers[k.toLowerCase()] = v;
    req.segments = req.path.split('/').filter(Boolean);
    try {
      checkCsrf(req); // antes do parse: corpo não-JSON em mutação = 415
    } catch (err) {
      if (err instanceof HttpError) return json(err.status, { error: err.code, message: err.message });
      throw err;
    }
    if (typeof req.body === 'string') {
      const text = req.body.trim();
      if (!text) req.body = {};
      else {
        try { req.body = JSON.parse(text); } catch {
          return json(400, { error: 'invalid_json', message: 'Não conseguimos ler esse envio. Recarregue a página e tente de novo.' });
        }
      }
    }
    if (!req.body || typeof req.body !== 'object') req.body = {};

    if (req.method === 'GET' && req.path === '/api/health') {
      try {
        await store.ping();
        return json(200, { ok: true, database: 'ok', timeZone, now: nowIso() });
      } catch {
        return json(503, { ok: false, error: 'database_unavailable', message: 'Estamos com uma instabilidade no servidor. Aguarde um instante e tente de novo.' });
      }
    }
    if (!req.path.startsWith('/api/')) return json(404, { error: 'not_found', message: 'Rota não encontrada.' });
    try {
      if (req.method === 'POST' && req.path === '/api/checkout') return await createCheckout(req);
      if (req.method === 'POST' && req.path === '/api/webhooks/infinitepay') return await handleWebhook(req);
      if (req.method === 'POST' && req.path === '/api/checkout/confirm') {
        const salonId = await store.transact((state) => requireAuth(state, req).salon.id);
        const result = await confirmOrderFlow(String(req.body.order_nsu || '').slice(0, 120), {
          transaction_nsu: req.body.transaction_nsu || req.query.transaction_nsu,
          slug: req.body.slug || req.body.invoice_slug || req.query.slug || req.query.invoice_slug,
          salonId,
        });
        return json(200, { ...result, plan: PLAN });
      }
      if (req.method === 'GET' && req.path === '/api/checkout/status') {
        // Retorno do checkout: status mínimo pelo order_nsu (unguessável);
        // com transaction/slug na URL, confirma de verdade no payment_check.
        const result = await confirmOrderFlow(String(req.query.order_nsu || '').slice(0, 120), {
          transaction_nsu: req.query.transaction_nsu,
          slug: req.query.slug || req.query.invoice_slug,
        });
        return json(200, { ...result, plan: PLAN });
      }
      return await store.transact((state) => route(state, req));
    } catch (err) {
      if (err instanceof HttpError) {
        return json(err.status, { error: err.code, message: err.message, ...(err.data || {}) });
      }
      console.error('[salao-agenda] erro interno:', err && err.message ? err.message : err);
      return json(500, { error: 'internal', message: 'Algo deu errado por aqui. Aguarde um instante e tente de novo.' });
    }
  }

  return { handle, store };
}

module.exports = { createApp, HttpError, slugify, ROLES, STATUSES, PLAN, validateLogo };
