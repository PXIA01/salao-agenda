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
const { renderSalonCardPng, WIDTH: CARD_WIDTH, HEIGHT: CARD_HEIGHT } = require('./card-image');

const SESSION_COOKIE = 'salao_session';
const SESSION_DAYS = 30;
const ROLES = ['dono', 'gerente', 'profissional', 'recepcao'];
const STATUSES = ['agendado', 'confirmado', 'chegou', 'em_atendimento', 'concluido', 'cancelado', 'faltou'];
const ACTIVE_STATUSES = ['agendado', 'confirmado', 'chegou', 'em_atendimento', 'concluido'];
const PAY_METHODS = ['pix', 'dinheiro', 'cartao', 'outro'];
const PAY_KINDS = ['sinal', 'pagamento'];
const MSG_TYPES = ['confirmacao', 'lembrete', 'remarcacao', 'aniversario', 'retorno'];
// Planos pagos (checkout InfinitePay, sem renovação automática):
//  - basico:      R$ 100,00 ÚNICO, sem mensalidade e sem expiração.
//                 Catálogo completo (serviços + produtos) e automação de
//                 WhatsApp (templates/lembretes com envio manual). Sem domínio.
//  - empresarial: R$ 300,00 de ativação + R$ 99,00 a cada 30 dias de
//                 manutenção (domínio próprio + agente público 24h).
//  - enterprise:  R$ 600,00 de ativação + R$ 197,00 a cada 30 dias de
//                 manutenção (tudo do empresarial + site oficial + SEO).
// Regra de manutenção (documentada também em /api/plan e no status):
// a ativação e o upgrade INCLUEM os primeiros 30 dias de manutenção do plano
// de destino, sem cobrança duplicada — se já houver manutenção paga vigente,
// o vencimento nunca encurta (vale o maior entre o vencimento atual e
// agora+30 dias). Depois disso, cada checkout de manutenção soma 30 dias ao
// vencimento (ou a partir de agora, se já venceu). Manutenção vencida NÃO
// bloqueia a agenda: os recursos do Básico continuam e só agente/domínio/
// site/SEO pausam até a manutenção ser paga de novo. Nada é apagado.
// Regra de upgrade: paga-se só a DIFERENÇA de ativação entre o plano atual e
// o de destino (ex.: Básico→Empresarial = R$ 200,00; Empresarial→Enterprise
// = R$ 300,00). Downgrade não é vendido pelo checkout.
const MAINTENANCE_DAYS = 30;
const PLANS = [
  {
    id: 'basico', label: 'Básico', name: 'Básico', rank: 1,
    description: 'Agenda, catálogo completo e automação de WhatsApp por pagamento único, sem mensalidade e sem expiração.',
    activationCents: 10000, maintenanceCents: 0, maintenanceDays: null, maintenanceIncludedDays: 0,
    features: {
      agenda: true, catalogoCompleto: true, servicos: true, produtos: true,
      automacaoWhatsapp: true, agente24h: false, dominio: false, siteOficial: false, seo: false,
    },
    featureList: [
      'Agenda online com link público em formato de cartão (prévia no WhatsApp/redes) e QR Code',
      'Catálogo completo: serviços e produtos com preço e estoque',
      'Identidade visual: foto de capa e cores do salão no link público e no cartão',
      'Automação de WhatsApp: templates, confirmações e lembretes (envio manual, sem envio automático)',
      'Pagamento único: sem mensalidade e sem expiração',
    ],
    excludes: ['Domínio próprio', 'Agente público 24h', 'Site oficial e SEO'],
  },
  {
    id: 'empresarial', label: 'Empresarial', name: 'Empresarial', rank: 2,
    description: 'Tudo do Básico, com domínio próprio e agente público 24h respondendo clientes com os dados reais do salão.',
    activationCents: 30000, maintenanceCents: 9900, maintenanceDays: MAINTENANCE_DAYS, maintenanceIncludedDays: MAINTENANCE_DAYS,
    features: {
      agenda: true, catalogoCompleto: true, servicos: true, produtos: true,
      automacaoWhatsapp: true, agente24h: true, dominio: true, siteOficial: false, seo: false,
    },
    featureList: [
      'Tudo do plano Básico',
      'Domínio próprio (implantação acompanhada pelo status no painel)',
      'Agente público 24h no link do salão, com conversas registradas no painel',
      'Primeiros 30 dias de manutenção incluídos na ativação',
    ],
    excludes: ['Site oficial e SEO'],
  },
  {
    id: 'enterprise', label: 'Enterprise', name: 'Enterprise', rank: 3,
    description: 'Tudo do Empresarial, com site oficial e SEO para o salão ser encontrado no Google.',
    activationCents: 60000, maintenanceCents: 19700, maintenanceDays: MAINTENANCE_DAYS, maintenanceIncludedDays: MAINTENANCE_DAYS,
    features: {
      agenda: true, catalogoCompleto: true, servicos: true, produtos: true,
      automacaoWhatsapp: true, agente24h: true, dominio: true, siteOficial: true, seo: true,
    },
    featureList: [
      'Tudo do plano Empresarial',
      'Site oficial do salão',
      'SEO: presença no Google acompanhada pelo status no painel',
      'Primeiros 30 dias de manutenção incluídos na ativação',
    ],
    excludes: [],
  },
];
const PLAN_BY_ID = Object.fromEntries(PLANS.map((p) => [p.id, p]));
// Compatibilidade: o plano antigo 'agenda-30' (R$ 100/30 dias) vira Básico
// ativo sem expiração; PLAN continua exportado como o plano de entrada.
const PLAN = PLAN_BY_ID.basico;
const UPGRADE_RULE = 'Upgrade paga só a diferença de ativação entre o plano atual e o de destino '
  + '(Básico→Empresarial: R$ 200,00; Básico→Enterprise: R$ 500,00; Empresarial→Enterprise: R$ 300,00). '
  + 'A manutenção do novo plano começa com 30 dias incluídos no upgrade, sem encurtar manutenção já paga e vigente; '
  + 'depois, cada manutenção soma 30 dias.';
const MAINTENANCE_RULE = 'Empresarial e Enterprise têm manutenção a cada 30 dias (R$ 99,00 e R$ 197,00), '
  + 'sem renovação automática: os primeiros 30 dias estão incluídos na ativação/upgrade e cada pagamento de '
  + 'manutenção soma 30 dias ao vencimento. Se a manutenção vencer, agenda, catálogo e WhatsApp do Básico '
  + 'continuam funcionando e só agente 24h, domínio, site e SEO pausam até pagar a manutenção de novo.';
function planById(v) {
  const id = String(v || '').trim().toLowerCase();
  if (id === 'agenda-30' || id === 'agenda') return PLAN_BY_ID.basico;
  return PLAN_BY_ID[id] || null;
}
function fmtBRL(cents) {
  const v = (Number(cents) || 0) / 100;
  return `R$ ${v.toFixed(2).replace('.', ',').replace(/\B(?=(\d{3})+(?!\d))/g, '.')}`;
}
function planView(plan) {
  return {
    id: plan.id, label: plan.label, name: plan.name, description: plan.description, rank: plan.rank,
    activationCents: plan.activationCents,
    // Compatibilidade com o frontend antigo, que lia priceCents/days do plano:
    priceCents: plan.activationCents,
    priceLabel: fmtBRL(plan.activationCents),
    activationLabel: fmtBRL(plan.activationCents),
    maintenanceCents: plan.maintenanceCents,
    maintenancePriceCents: plan.maintenanceCents,
    maintenanceLabel: plan.maintenanceCents ? `${fmtBRL(plan.maintenanceCents)}/mês` : 'Sem mensalidade',
    maintenanceDays: plan.maintenanceDays,
    maintenanceIncludedDays: plan.maintenanceIncludedDays,
    days: null, // nenhum plano expira: o Básico é único e os demais só pausam extras sem manutenção
    expires: false,
    billing: plan.maintenanceCents
      ? { type: 'activation_plus_maintenance', activationCents: plan.activationCents, maintenanceCents: plan.maintenanceCents, maintenanceDays: plan.maintenanceDays, autoRenew: false }
      : { type: 'one_time', activationCents: plan.activationCents, maintenanceCents: 0, maintenanceDays: null, autoRenew: false },
    features: { ...plan.features },
    featureList: [...plan.featureList],
    includes: [...plan.featureList],
    excludes: [...plan.excludes],
  };
}
const plansView = () => PLANS.map(planView);
const LOGO_MAX_BYTES = 300 * 1024;
const COVER_MAX_BYTES = 600 * 1024;
// Identidade visual: paletas prontas + cores personalizadas validadas.
// primary = cor principal (hero/botões), accent = destaque, background =
// fundo da página pública, text = texto sobre o fundo (contraste >= 4.5).
const THEME_PALETTES = [
  { id: 'ameixa', label: 'Ameixa & dourado', primary: '#33182a', accent: '#b0445c', background: '#faf6f1', text: '#2b1d24' },
  { id: 'rosa', label: 'Rosa suave', primary: '#7a2340', accent: '#c94f72', background: '#fff7f8', text: '#3a1a26' },
  { id: 'preto-dourado', label: 'Preto & dourado', primary: '#17130f', accent: '#a9762f', background: '#faf7f0', text: '#241d14' },
  { id: 'verde', label: 'Verde spa', primary: '#173f32', accent: '#2e7d5b', background: '#f4f8f4', text: '#1c2b23' },
  { id: 'azul', label: 'Azul sereno', primary: '#1d3557', accent: '#3a7ca5', background: '#f4f7fb', text: '#1b2635' },
  { id: 'terracota', label: 'Terracota', primary: '#5c2e1e', accent: '#c05f33', background: '#fbf5ef', text: '#33201a' },
];
const DEFAULT_THEME = { paletteId: 'ameixa', primary: '#33182a', accent: '#b0445c', background: '#faf6f1', text: '#2b1d24' };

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
  stockQty: 'o estoque', planId: 'o plano', plan: 'o plano', message: 'a mensagem',
  desiredDomain: 'o domínio desejado', text: 'o texto da mensagem',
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
  if (v === undefined || v === null || v === '') return fallback;
  if (typeof v === 'string') {
    const t = v.trim().toLowerCase();
    if (['true', '1', 'sim', 'yes', 'on'].includes(t)) return true;
    if (['false', '0', 'nao', 'não', 'no', 'off'].includes(t)) return false;
  }
  return v === true || v === 1;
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
// Imagem do salão (logo/capa/foto): data URL PNG/JPEG/WebP (SVG é recusado
// por segurança), comprimida pelo navegador. Confere os magic bytes para
// não guardar qualquer arquivo disfarçado de imagem.
function validateImage(value, label = 'Logo', maxBytes = LOGO_MAX_BYTES) {
  if (value === undefined || value === null || value === '') return '';
  const s = String(value).trim();
  const m = /^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/=\s]+)$/.exec(s);
  if (!m) throw bad(`${label} inválida: envie uma imagem PNG, JPG ou WebP.`);
  const buf = Buffer.from(m[2].replace(/\s/g, ''), 'base64');
  if (!buf.length || buf.length > maxBytes) {
    throw bad(`${label} muito grande: depois de comprimida ela pode ter no máximo ${Math.round(maxBytes / 1024)} KB.`);
  }
  const kind = m[1];
  const magicOk = (kind === 'png' && buf.length > 8 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47)
    || (kind === 'jpeg' && buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff)
    || (kind === 'webp' && buf.length > 12 && buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP');
  if (!magicOk) throw bad(`${label} inválida: o arquivo não é uma imagem PNG, JPG ou WebP de verdade.`);
  return `data:image/${kind};base64,${buf.toString('base64')}`;
}
const validateLogo = (value, label = 'Logo') => validateImage(value, label, LOGO_MAX_BYTES);
const validateCover = (value) => validateImage(value, 'Foto de capa', COVER_MAX_BYTES);
/* ---------------- tema / cores ---------------- */
function normHex(value, label) {
  const raw = String(value == null ? '' : value).trim().toLowerCase();
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/.exec(raw);
  if (!m) throw bad(`Confira a cor ${label}: use um código como #b0445c.`);
  const h = m[1].length === 3 ? m[1].split('').map((c) => c + c).join('') : m[1];
  return `#${h}`;
}
function hexRgb(hex) {
  const h = normHex(hex, '');
  return [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
}
function luminance(hex) {
  const [r, g, b] = hexRgb(hex).map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function contrastRatio(a, b) {
  const la = luminance(a); const lb = luminance(b);
  const hi = Math.max(la, lb); const lo = Math.min(la, lb);
  return Math.round(((hi + 0.05) / (lo + 0.05)) * 100) / 100;
}
const bestOnColor = (bg) => (contrastRatio('#ffffff', bg) >= contrastRatio('#1a1216', bg) ? '#ffffff' : '#1a1216');
// Aceita { paletteId } de paleta pronta, cores avulsas (mescla com o atual)
// ou { reset:true }. Texto sobre fundo exige contraste WCAG >= 4.5;
// principal/destaque sobre fundo >= 3 (botões/títulos grandes).
function validateTheme(input, fallback) {
  const base = { ...DEFAULT_THEME, ...(fallback || {}) };
  if (input === undefined || input === null) return themeView(base);
  if (typeof input !== 'object' || Array.isArray(input)) throw bad('Confira as cores escolhidas e tente de novo.');
  if (input.reset === true) return themeView({ ...DEFAULT_THEME });
  let theme = { ...base };
  const paletteId = input.paletteId !== undefined ? String(input.paletteId || '').trim().toLowerCase() : undefined;
  if (paletteId !== undefined && paletteId !== '' && paletteId !== 'custom') {
    const palette = THEME_PALETTES.find((x) => x.id === paletteId);
    if (!palette) throw bad('Paleta de cores não encontrada. Escolha uma das paletas prontas ou cores personalizadas.');
    theme = { paletteId: palette.id, primary: palette.primary, accent: palette.accent, background: palette.background, text: palette.text };
  } else if (paletteId === 'custom') {
    theme.paletteId = 'custom';
  }
  const labels = { primary: 'principal', accent: 'de destaque', background: 'de fundo', text: 'do texto' };
  let custom = false;
  for (const key of ['primary', 'accent', 'background', 'text']) {
    if (input[key] !== undefined && input[key] !== null && input[key] !== '') {
      theme[key] = normHex(input[key], labels[key]);
      custom = true;
    }
  }
  if (custom && paletteId === undefined) theme.paletteId = 'custom';
  const textRatio = contrastRatio(theme.text, theme.background);
  if (textRatio < 4.5) {
    throw bad(`A cor do texto fica difícil de ler sobre esse fundo (contraste ${String(textRatio).replace('.', ',')}:1; o mínimo é 4,5:1). Escureça o texto ou clareie o fundo.`, 'low_contrast');
  }
  for (const key of ['primary', 'accent']) {
    const ratio = contrastRatio(theme[key], theme.background);
    if (ratio < 3) {
      throw bad(`A cor ${labels[key]} fica apagada sobre esse fundo (contraste ${String(ratio).replace('.', ',')}:1; o mínimo é 3:1). Escolha uma cor mais forte ou mude o fundo.`, 'low_contrast');
    }
  }
  return themeView(theme);
}
function themeView(theme) {
  const t = { ...DEFAULT_THEME, ...(theme || {}) };
  // Tema antigo/corrompido nunca quebra a página: volta ao padrão seguro.
  try {
    t.primary = normHex(t.primary, 'principal'); t.accent = normHex(t.accent, 'de destaque');
    t.background = normHex(t.background, 'de fundo'); t.text = normHex(t.text, 'do texto');
    if (contrastRatio(t.text, t.background) < 4.5) throw new Error('low');
  } catch { return themeView({ ...DEFAULT_THEME }); }
  if (!THEME_PALETTES.some((x) => x.id === t.paletteId)) t.paletteId = 'custom';
  return {
    paletteId: t.paletteId, primary: t.primary, accent: t.accent,
    background: t.background, text: t.text,
    onPrimary: bestOnColor(t.primary), onAccent: bestOnColor(t.accent),
    contrast: {
      textOnBackground: contrastRatio(t.text, t.background),
      primaryOnBackground: contrastRatio(t.primary, t.background),
      accentOnBackground: contrastRatio(t.accent, t.background),
    },
  };
}
const salonTheme = (salon) => themeView(salon && salon.theme);
const themePalettesView = () => THEME_PALETTES.map((x) => ({ ...x }));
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
const WEEKDAY_LABELS = ['domingo', 'segunda-feira', 'terça-feira', 'quarta-feira', 'quinta-feira', 'sexta-feira', 'sábado'];
function normHours(input, fallback) {
  if (input === undefined || input === null) return fallback;
  if (typeof input !== 'object' || Array.isArray(input)) throw bad('Confira os horários de funcionamento e tente de novo.');
  const out = {};
  for (let d = 0; d <= 6; d += 1) {
    const raw = input[d] !== undefined ? input[d] : input[String(d)];
    const base = (fallback && (fallback[d] || fallback[String(d)])) || defaultHours()[d];
    if (raw === undefined || raw === null) { out[d] = { ...base, closed: bool(base.closed, false) }; continue; }
    if (typeof raw !== 'object' || Array.isArray(raw)) throw bad(`Confira o horário de ${WEEKDAY_LABELS[d]} e tente de novo.`);
    // Aceita o formato atual (closed) e aliases claros de abertura. O editor
    // usa um interruptor "Aberto": ligado = closed:false.
    let closed;
    if (raw.closed !== undefined) closed = bool(raw.closed, false);
    else if (raw.isOpen !== undefined) closed = !bool(raw.isOpen, true);
    else if (raw.openDay !== undefined) closed = !bool(raw.openDay, true);
    else if (raw.enabled !== undefined) closed = !bool(raw.enabled, true);
    else closed = bool(base.closed, false);
    const open = raw.open ? parseHHMM(raw.open, `hours.${d}.open`) : (base.open || '09:00');
    const close = raw.close ? parseHHMM(raw.close, `hours.${d}.close`) : (base.close || '18:00');
    const hasBreakInput = raw.breakStart !== undefined || raw.breakEnd !== undefined;
    const breakStart = hasBreakInput ? (raw.breakStart ? parseHHMM(raw.breakStart, `hours.${d}.breakStart`) : '') : (base.breakStart || '');
    const breakEnd = hasBreakInput ? (raw.breakEnd ? parseHHMM(raw.breakEnd, `hours.${d}.breakEnd`) : '') : (base.breakEnd || '');
    if (!closed && hhmmToMin(close) <= hhmmToMin(open)) {
      throw bad(`Em ${WEEKDAY_LABELS[d]}, o horário de fechamento precisa ser depois da abertura.`);
    }
    if ((breakStart && !breakEnd) || (!breakStart && breakEnd)) {
      throw bad(`Em ${WEEKDAY_LABELS[d]}, informe o início e o fim do intervalo, ou desmarque o intervalo.`);
    }
    if (breakStart && hhmmToMin(breakEnd) <= hhmmToMin(breakStart)) {
      throw bad(`Em ${WEEKDAY_LABELS[d]}, o fim do intervalo precisa ser depois do início.`);
    }
    if (!closed && breakStart && (hhmmToMin(breakStart) < hhmmToMin(open) || hhmmToMin(breakEnd) > hhmmToMin(close))) {
      throw bad(`Em ${WEEKDAY_LABELS[d]}, o intervalo precisa ficar entre a abertura e o fechamento.`);
    }
    out[d] = { closed, open, close, breakStart, breakEnd };
  }
  return out;
}
function safeHours(hours, fallback) {
  try { return normHours(hours || {}, fallback || defaultHours()); }
  catch { return normHours({}, fallback || defaultHours()); }
}
function hoursDayLabel(day) {
  if (!day || day.closed) return 'Fechado';
  const base = `${day.open} às ${day.close}`;
  return day.breakStart && day.breakEnd ? `${base} · intervalo ${day.breakStart}–${day.breakEnd}` : `${base} · sem intervalo`;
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
    if (env.NETLIFY === 'true' || env.NODE_ENV === 'production') return 'https://arante-softwere-salao-agenda.netlify.app';
    const host = req && req.headers && req.headers.host;
    return host ? `http://${host}` : 'https://arante-softwere-salao-agenda.netlify.app';
  }
  const escapeHtml = (v) => String(v == null ? '' : v)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  function salonCardVersion(salon) {
    return crypto.createHash('sha256').update(JSON.stringify([
      salon.slug, salon.name, salon.address || '', salon.instagram || '',
      salon.logoDataUrl || '', salon.coverDataUrl || '', salon.theme || {},
      salon.updatedAt || '', salon.logoUpdatedAt || '', salon.coverUpdatedAt || '',
    ])).digest('hex').slice(0, 16);
  }
  function salonShareData(req, salon) {
    const publicUrl = `${publicBaseUrl(req)}/agendar/${salon.slug}`;
    const cardImageUrl = `${publicUrl}/cartao.png?v=${salonCardVersion(salon)}`;
    const title = `${salon.name} — agende seu horário`;
    const paused = subscriptionStatus(salon).status === 'pending';
    const description = paused
      ? `Agendamento online do ${salon.name} em preparação. Toque para ver o link do salão.`
      : `Agende seu horário online no ${salon.name}: veja serviços, preços e horários livres e reserve em menos de um minuto.${salon.address ? ` ${salon.address}.` : ''}`;
    const shareText = `Agende seu horário no ${salon.name} pelo link: ${publicUrl}`;
    return { publicUrl, cardImageUrl, title, description, shareText };
  }
  function publicSalonHtml(req, salon) {
    const base = publicBaseUrl(req);
    const share = salon
      ? salonShareData(req, salon)
      : {
        publicUrl: `${base}/`,
        cardImageUrl: `${base}/cartao-padrao.png`,
        title: 'Salão Agenda — agenda online para seu salão',
        description: 'Suas clientes agendam pelo link, você controla catálogo, equipe, comissões e financeiro. Planos a partir de R$ 100 em pagamento único.',
      };
    const theme = salon ? salonTheme(salon) : themeView(DEFAULT_THEME);
    const imageAlt = salon ? `Cartão de agendamento do ${salon.name}` : 'Cartão do Salão Agenda';
    return '<!DOCTYPE html>\n<html lang="pt-BR">\n<head>\n'
      + '<meta charset="utf-8">\n'
      + '<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">\n'
      + `<meta name="theme-color" content="${escapeHtml(theme.primary)}">\n`
      + '<meta name="mobile-web-app-capable" content="yes">\n'
      + '<meta name="apple-mobile-web-app-capable" content="yes">\n'
      + '<meta name="apple-mobile-web-app-title" content="Salão Agenda">\n'
      + '<meta name="apple-mobile-web-app-status-bar-style" content="default">\n'
      + '<link rel="manifest" href="/manifest.webmanifest">\n'
      + '<link rel="apple-touch-icon" sizes="180x180" href="/icons/apple-touch-icon.png">\n'
      + `<meta name="description" content="${escapeHtml(share.description)}">\n`
      + `<link rel="canonical" href="${escapeHtml(share.publicUrl)}">\n`
      + '<meta property="og:type" content="website">\n'
      + '<meta property="og:site_name" content="Salão Agenda">\n'
      + `<meta property="og:title" content="${escapeHtml(share.title)}">\n`
      + `<meta property="og:description" content="${escapeHtml(share.description)}">\n`
      + `<meta property="og:url" content="${escapeHtml(share.publicUrl)}">\n`
      + `<meta property="og:image" content="${escapeHtml(share.cardImageUrl)}">\n`
      + `<meta property="og:image:secure_url" content="${escapeHtml(share.cardImageUrl)}">\n`
      + '<meta property="og:image:type" content="image/png">\n'
      + `<meta property="og:image:width" content="${CARD_WIDTH}">\n`
      + `<meta property="og:image:height" content="${CARD_HEIGHT}">\n`
      + `<meta property="og:image:alt" content="${escapeHtml(imageAlt)}">\n`
      + '<meta name="twitter:card" content="summary_large_image">\n'
      + `<meta name="twitter:title" content="${escapeHtml(share.title)}">\n`
      + `<meta name="twitter:description" content="${escapeHtml(share.description)}">\n`
      + `<meta name="twitter:image" content="${escapeHtml(share.cardImageUrl)}">\n`
      + `<meta name="twitter:image:alt" content="${escapeHtml(imageAlt)}">\n`
      + `<title>${escapeHtml(share.title)}</title>\n`
      + '<link rel="stylesheet" href="/styles.css">\n'
      + '<link rel="icon" type="image/svg+xml" href="/icons/icon.svg">\n'
      + '<link rel="icon" type="image/png" sizes="192x192" href="/icons/icon-192.png">\n'
      + '</head>\n<body>\n'
      + '<a class="skip" href="#conteudo">Pular para o conteúdo</a>\n'
      + '<div id="root"></div>\n'
      + '<script type="module" src="/app.js"></script>\n</body>\n</html>\n';
  }
  function cardImageResponse(req, salon) {
    const share = salon
      ? salonShareData(req, salon)
      : { publicUrl: `${publicBaseUrl(req)}/` };
    const png = renderSalonCardPng({
      salon: salon || { name: 'Salão Agenda', slug: '' },
      publicUrl: share.publicUrl,
      theme: salon ? salonTheme(salon) : themeView(DEFAULT_THEME),
    });
    const etag = `"${crypto.createHash('sha256').update(png).digest('hex').slice(0, 24)}"`;
    const headers = {
      'content-type': 'image/png',
      'content-length': String(png.length),
      'cache-control': 'no-store',
      etag,
      'x-content-type-options': 'nosniff',
    };
    return { status: 200, headers, body: req.method === 'HEAD' ? '' : png };
  }
  // HTML com meta OG/Twitter por salão (bots do WhatsApp/redes não rodam
  // JavaScript) + imagem do cartão. Usuário recebe a mesma SPA de sempre.
  function publicCardRoute(state, req) {
    if (!['GET', 'HEAD'].includes(req.method)) {
      return json(405, { error: 'method_not_allowed', message: 'Método não permitido.' });
    }
    if (req.path === '/cartao-padrao.png') return cardImageResponse(req, null);
    const m = /^\/agendar\/([^/]+)(\/cartao\.png)?$/.exec(req.path);
    if (!m) return json(404, { error: 'not_found', message: 'Rota não encontrada.' });
    let rawSlug = m[1];
    try { rawSlug = decodeURIComponent(rawSlug); } catch { rawSlug = ''; }
    const salon = rawSlug
      ? state.salons.find((s) => s.slug === slugify(rawSlug))
      : null;
    if (m[2]) {
      if (!salon) return json(404, { error: 'not_found', message: 'Página não encontrada.' });
      return cardImageResponse(req, salon);
    }
    const html = publicSalonHtml(req, salon);
    return {
      status: salon ? 200 : 404,
      headers: {
        'content-type': 'text/html; charset=utf-8',
        'content-length': String(Buffer.byteLength(html)),
        'cache-control': 'no-store',
        'x-content-type-options': 'nosniff',
      },
      body: req.method === 'HEAD' ? '' : html,
    };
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
  function openingStatus(salon) {
    const hours = safeHours(salon && salon.hours);
    const today = todayStr();
    const wd = weekday(today);
    const day = hours[wd];
    const nowMin = nowMinutes();
    let state = 'closed'; let label = 'Fechado hoje'; let isOpenNow = false;
    if (day && !day.closed) {
      const open = hhmmToMin(day.open); const close = hhmmToMin(day.close);
      const bs = day.breakStart ? hhmmToMin(day.breakStart) : null;
      const be = day.breakEnd ? hhmmToMin(day.breakEnd) : null;
      if (nowMin < open) { state = 'opens_later'; label = `Abre hoje às ${day.open}`; }
      else if (bs !== null && nowMin >= bs && nowMin < be) { state = 'break'; label = `Em intervalo — volta às ${day.breakEnd}`; }
      else if (nowMin < close) { state = 'open'; isOpenNow = true; label = `Aberto agora · fecha às ${day.close}`; }
      else { state = 'closed'; label = 'Fechado agora'; }
    }
    const weekly = [1, 2, 3, 4, 5, 6, 0].map((d) => ({
      weekday: d, day: WEEKDAY_LABELS[d], closed: Boolean(hours[d].closed),
      open: hours[d].open, close: hours[d].close,
      breakStart: hours[d].breakStart || '', breakEnd: hours[d].breakEnd || '',
      label: hoursDayLabel(hours[d]), today: d === wd,
    }));
    return {
      state, isOpenNow, label, todayWeekday: wd, todayLabel: hoursDayLabel(day),
      today: weekly.find((x) => x.weekday === wd), weekly, timeZone,
    };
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
  /* ---------------- planos / assinatura / implantação ---------------- */
  // Migração: salão criado ANTES dos planos (sem `subscription`) e pedidos
  // antigos de R$ 100 (plano 'agenda-30', com ou sem vencimento) viram
  // Básico ATIVO sem expiração — ninguém perde o que já pagou nem a agenda
  // pausa. Salão novo nasce 'pending' no plano escolhido até o checkout
  // confirmar o valor exato da ativação.
  const IMPL_STATUSES = ['not_started', 'pending_setup', 'in_progress', 'awaiting_client', 'active', 'completed', 'paused'];
  const IMPL_STATUS_LABELS = {
    not_included: 'Não incluído neste plano',
    pending_activation: 'Aguardando ativação do plano',
    paused_maintenance_expired: 'Pausado: manutenção vencida',
    not_started: 'Não iniciado', pending_setup: 'Aguardando implantação',
    in_progress: 'Em implantação', awaiting_client: 'Aguardando o salão',
    active: 'Ativo', completed: 'Concluído', paused: 'Pausado',
  };
  function defaultImplementation() {
    return {
      domain: { status: 'pending_setup', desiredDomain: '', domain: '', notes: '', updatedAt: null },
      site: { status: 'pending_setup', url: '', notes: '', updatedAt: null },
      seo: { status: 'pending_setup', notes: '', updatedAt: null },
    };
  }
  function ensureImplementation(salon) {
    const base = defaultImplementation();
    const cur = salon.implementation && typeof salon.implementation === 'object' ? salon.implementation : {};
    for (const key of Object.keys(base)) {
      cur[key] = { ...base[key], ...(cur[key] && typeof cur[key] === 'object' ? cur[key] : {}) };
      if (!IMPL_STATUSES.includes(cur[key].status)) cur[key].status = 'pending_setup';
    }
    salon.implementation = cur;
    return cur;
  }
  function normalizeSalonPlan(salon) {
    if (!salon.subscription || typeof salon.subscription !== 'object') {
      salon.subscription = {
        planId: 'basico', chosenPlanId: 'basico', status: 'active', legacy: true,
        activatedAt: salon.createdAt || null, planEndsAt: null, maintenanceEndsAt: null,
        history: [{
          type: 'migration', fromPlanId: null, toPlanId: 'basico', at: nowIso(),
          note: 'Conta anterior aos planos: Básico ativo sem expiração.',
        }],
      };
    } else {
      const sub = salon.subscription;
      const plan = planById(sub.planId || sub.plan || sub.chosenPlanId) || PLAN;
      sub.planId = plan.id;
      sub.chosenPlanId = (planById(sub.chosenPlanId) || plan).id;
      if (!Array.isArray(sub.history)) sub.history = [];
      if (sub.status === 'pending') {
        sub.planEndsAt = null;
      } else {
        // 'active', 'expired' (modelo antigo de 30 dias) ou sem status:
        // quem pagou continua ativo; o vencimento antigo não pausa mais nada.
        const wasExpiring = sub.status === 'expired'
          || (sub.planEndsAt && Date.parse(sub.planEndsAt) <= nowMs());
        if (plan.maintenanceCents && !sub.maintenanceEndsAt && sub.planEndsAt) {
          sub.maintenanceEndsAt = sub.planEndsAt;
        }
        sub.status = 'active';
        sub.planEndsAt = null;
        if (wasExpiring && !sub.migratedFromExpiring) {
          sub.migratedFromExpiring = true;
          sub.history.push({
            type: 'migration', fromPlanId: plan.id, toPlanId: plan.id, at: nowIso(),
            note: 'Plano antigo com vencimento migrado: agenda ativa sem expiração.',
          });
        }
      }
    }
    ensureImplementation(salon);
    return salon.subscription;
  }
  function maintenanceInfo(salon) {
    const sub = normalizeSalonPlan(salon);
    const plan = PLAN_BY_ID[sub.planId];
    const base = {
      priceCents: plan.maintenanceCents, days: plan.maintenanceDays,
      includedDays: plan.maintenanceIncludedDays, autoRenew: false, rule: MAINTENANCE_RULE,
    };
    if (sub.status === 'pending') {
      return { ...base, status: 'pending_activation', endsAt: null, daysLeft: null, nextDueAt: null, alertLevel: null };
    }
    if (!plan.maintenanceCents) {
      return { ...base, status: 'not_applicable', endsAt: null, daysLeft: null, nextDueAt: null, alertLevel: null };
    }
    const endsMs = sub.maintenanceEndsAt ? Date.parse(sub.maintenanceEndsAt) : null;
    if (endsMs && endsMs > nowMs()) {
      const daysLeft = Math.ceil((endsMs - nowMs()) / 86400000);
      return {
        ...base, status: 'active', endsAt: sub.maintenanceEndsAt, daysLeft,
        nextDueAt: sub.maintenanceEndsAt, alertLevel: daysLeft <= 7 ? 'warning' : null,
      };
    }
    return {
      ...base, status: 'expired', endsAt: sub.maintenanceEndsAt || null, daysLeft: 0,
      nextDueAt: sub.maintenanceEndsAt || null, alertLevel: 'critical',
    };
  }
  function effectiveFeatures(salon) {
    const sub = normalizeSalonPlan(salon);
    const plan = PLAN_BY_ID[sub.planId];
    if (sub.status === 'pending') {
      return Object.fromEntries(Object.keys(plan.features).map((k) => [k, false]));
    }
    // Manutenção vencida: volta aos recursos do Básico, sem bloquear a agenda.
    if (plan.maintenanceCents && maintenanceInfo(salon).status !== 'active') {
      return { ...PLAN_BY_ID.basico.features };
    }
    return { ...plan.features };
  }
  function implementationView(salon) {
    const sub = normalizeSalonPlan(salon);
    const plan = PLAN_BY_ID[sub.planId];
    const maint = maintenanceInfo(salon);
    const features = effectiveFeatures(salon);
    const impl = ensureImplementation(salon);
    const item = (key, label, included, extra = {}) => {
      let status;
      if (!included) status = 'not_included';
      else if (sub.status === 'pending') status = 'pending_activation';
      else if (maint.status === 'expired') status = 'paused_maintenance_expired';
      else status = impl[key].status;
      return {
        included, enabled: included && features[key === 'domain' ? 'dominio' : key === 'site' ? 'siteOficial' : 'seo']
          && ['active', 'completed'].includes(status),
        status, statusLabel: IMPL_STATUS_LABELS[status] || status,
        storedStatus: impl[key].status, notes: impl[key].notes || '',
        updatedAt: impl[key].updatedAt || null, label, ...extra,
      };
    };
    return {
      planId: plan.id, maintenanceStatus: maint.status,
      domain: item('domain', 'Domínio próprio', plan.features.dominio, {
        desiredDomain: impl.domain.desiredDomain || '', domain: impl.domain.domain || '',
      }),
      site: item('site', 'Site oficial', plan.features.siteOficial, { url: impl.site.url || '' }),
      seo: item('seo', 'SEO', plan.features.seo),
      agent: {
        included: plan.features.agente24h, enabled: Boolean(features.agente24h),
        status: !plan.features.agente24h ? 'not_included'
          : sub.status === 'pending' ? 'pending_activation'
            : maint.status === 'expired' ? 'paused_maintenance_expired' : 'active',
        statusLabel: IMPL_STATUS_LABELS[!plan.features.agente24h ? 'not_included'
          : sub.status === 'pending' ? 'pending_activation'
            : maint.status === 'expired' ? 'paused_maintenance_expired' : 'active'],
        endpoint: `/api/public/${salon.slug}/agent/chat`, label: 'Agente público 24h',
      },
      purchasePerformed: false,
      note: 'Status de implantação apenas: nenhum domínio, site ou serviço de SEO é comprado automaticamente por este painel.',
    };
  }
  function subscriptionStatus(salon) {
    const sub = normalizeSalonPlan(salon);
    const plan = PLAN_BY_ID[sub.planId];
    const maint = maintenanceInfo(salon);
    const features = effectiveFeatures(salon);
    const pausedFeatures = Object.keys(plan.features)
      .filter((k) => plan.features[k] && !features[k]);
    const alerts = [];
    if (sub.status === 'pending') {
      alerts.push({
        code: 'activation_pending', level: 'warning',
        message: `Ative o plano ${plan.label} por ${fmtBRL(plan.activationCents)} para liberar agenda, catálogo e link público.`,
        action: { type: 'activation', planId: plan.id, amountCents: plan.activationCents },
      });
    }
    if (maint.status === 'expired') {
      alerts.push({
        code: 'maintenance_expired', level: 'critical',
        message: `Manutenção do plano ${plan.label} vencida: agenda, catálogo e WhatsApp continuam, mas agente 24h, domínio, site e SEO estão pausados. Pague ${fmtBRL(plan.maintenanceCents)} para reativar por 30 dias.`,
        action: { type: 'maintenance', planId: plan.id, amountCents: plan.maintenanceCents },
      });
    } else if (maint.status === 'active' && maint.daysLeft !== null && maint.daysLeft <= 7) {
      alerts.push({
        code: 'maintenance_expiring', level: 'warning',
        message: `Manutenção do plano ${plan.label} vence em ${maint.daysLeft} dia(s). Renovar soma 30 dias ao vencimento, sem perder dias.`,
        action: { type: 'maintenance', planId: plan.id, amountCents: plan.maintenanceCents },
      });
    }
    const impl = implementationView(salon);
    if (sub.status === 'active' && maint.status === 'active') {
      for (const key of ['domain', 'site', 'seo']) {
        if (impl[key].included && ['not_started', 'pending_setup'].includes(impl[key].status)) {
          alerts.push({
            code: `implementation_${key}_pending`, level: 'info',
            message: `${impl[key].label}: implantação aguardando. Informe o domínio desejado e acompanhe o status no painel.`,
            action: { type: 'implementation', item: key },
          });
        }
      }
    }
    const upgradeOptions = sub.status === 'active'
      ? PLANS.filter((p) => p.rank > plan.rank).map((p) => ({
        planId: p.id, label: p.label, type: 'upgrade',
        activationDifferenceCents: p.activationCents - plan.activationCents,
        amountCents: p.activationCents - plan.activationCents,
        maintenanceCents: p.maintenanceCents, maintenanceIncludedDays: p.maintenanceIncludedDays,
        rule: UPGRADE_RULE,
      }))
      : PLANS.filter((p) => p.id !== plan.id).map((p) => ({
        planId: p.id, label: p.label, type: 'activation',
        activationCents: p.activationCents, amountCents: p.activationCents,
        maintenanceCents: p.maintenanceCents, maintenanceIncludedDays: p.maintenanceIncludedDays,
        rule: 'Antes da ativação, trocar de plano é só escolher: paga-se a ativação cheia do plano escolhido.',
      }));
    const nextAction = sub.status === 'pending'
      ? { type: 'activation', planId: plan.id, amountCents: plan.activationCents }
      : maint.status === 'expired'
        ? { type: 'maintenance', planId: plan.id, amountCents: plan.maintenanceCents }
        : null;
    return {
      plan: plan.id, planId: plan.id, planLabel: plan.label, label: plan.label,
      priceCents: plan.activationCents, activationCents: plan.activationCents,
      maintenanceCents: plan.maintenanceCents, maintenanceDays: plan.maintenanceDays,
      days: null, expires: false,
      status: sub.status, legacy: Boolean(sub.legacy),
      chosenPlanId: sub.chosenPlanId,
      currentPlanId: sub.status === 'active' ? plan.id : null,
      paidPlanId: sub.status === 'active' ? plan.id : null,
      planEndsAt: null, daysLeft: null,
      activatedAt: sub.activatedAt || null, upgradedAt: sub.upgradedAt || null,
      maintenance: maint, maintenanceStatus: maint.status,
      maintenanceEndsAt: maint.endsAt, maintenanceDaysLeft: maint.daysLeft,
      features, planFeatures: { ...plan.features }, pausedFeatures,
      alerts, upgradeOptions, upgradeRule: UPGRADE_RULE, maintenanceRule: MAINTENANCE_RULE,
      nextAction, implementation: impl,
    };
  }
  function orderType(order) {
    return ['activation', 'maintenance', 'upgrade'].includes(order.type) ? order.type : 'activation';
  }
  function orderTargetPlan(order) {
    return planById(order.toPlanId || order.targetPlanId || order.planId || order.plan) || PLAN;
  }
  function orderFromPlan(order) {
    return planById(order.fromPlanId || order.previousPlanId);
  }
  // Aplica um pedido PAGO (valor exato já conferido no payment_check).
  // maintenanceCreditMs guarda quanta manutenção este pedido acrescentou,
  // para o estorno retirar exatamente isso, sem tocar em outros pagamentos.
  function applyPaidOrder(salon, order, source) {
    const sub = normalizeSalonPlan(salon);
    const type = orderType(order);
    const target = orderTargetPlan(order);
    if (order.previousPlanId === undefined) {
      order.previousPlanId = sub.status === 'active' ? sub.planId : null;
    }
    if (order.previousStatus === undefined) order.previousStatus = sub.status;
    const prevMaintEndsAt = sub.maintenanceEndsAt || null;
    if (order.previousMaintenanceEndsAt === undefined) order.previousMaintenanceEndsAt = prevMaintEndsAt;
    const prevMaintMs = prevMaintEndsAt ? Date.parse(prevMaintEndsAt) : null;
    let maintEndsMs = prevMaintMs;
    let creditMs = 0;
    if (type === 'maintenance') {
      const baseMs = Math.max(nowMs(), prevMaintMs || 0);
      maintEndsMs = baseMs + MAINTENANCE_DAYS * 86400000;
      creditMs = MAINTENANCE_DAYS * 86400000;
    } else if (target.maintenanceCents) {
      // Primeiros 30 dias incluídos, sem encurtar manutenção já paga.
      maintEndsMs = Math.max(prevMaintMs || 0, nowMs() + target.maintenanceIncludedDays * 86400000);
      const coveredUntil = Math.max(nowMs(), prevMaintMs && prevMaintMs > nowMs() ? prevMaintMs : nowMs());
      creditMs = Math.max(0, maintEndsMs - coveredUntil);
    }
    order.maintenanceCreditMs = creditMs;
    order.maintenanceEndsAtAfter = maintEndsMs ? new Date(maintEndsMs).toISOString() : null;
    order.activatedEndsAt = order.maintenanceEndsAtAfter; // campo antigo, agora é o fim da manutenção incluída
    order.planEndsAtAfter = null;
    sub.planId = target.id;
    sub.chosenPlanId = target.id;
    sub.status = 'active';
    sub.legacy = false;
    sub.planEndsAt = null;
    sub.maintenanceEndsAt = maintEndsMs ? new Date(maintEndsMs).toISOString() : prevMaintEndsAt;
    if (type === 'activation' || !sub.activatedAt) sub.activatedAt = nowIso();
    if (type === 'upgrade') sub.upgradedAt = nowIso();
    sub.lastOrderNsu = order.order_nsu;
    sub.history = [...(sub.history || []), {
      type, source, order_nsu: order.order_nsu, amountCents: order.amountCents,
      fromPlanId: order.previousPlanId || null, toPlanId: target.id,
      previousMaintenanceEndsAt: prevMaintEndsAt,
      newMaintenanceEndsAt: sub.maintenanceEndsAt, at: nowIso(),
    }];
    ensureImplementation(salon);
    salon.updatedAt = nowIso();
    return subscriptionStatus(salon);
  }
  // Estorno: retira exatamente o efeito daquele pedido. Se outro pagamento
  // já sustenta o plano atual (ex.: ativação antiga + upgrade pago), o plano
  // não cai sozinho: marca para conferência manual em vez de apagar acesso.
  function refundSalon(state, salon, order) {
    const sub = normalizeSalonPlan(salon);
    const type = orderType(order);
    const target = orderTargetPlan(order);
    const creditMs = Number(order.maintenanceCreditMs
      || (type === 'maintenance' ? MAINTENANCE_DAYS * 86400000 : 0));
    if (creditMs && sub.maintenanceEndsAt) {
      const endsMs = Date.parse(sub.maintenanceEndsAt) - creditMs;
      sub.maintenanceEndsAt = endsMs > 0 ? new Date(endsMs).toISOString() : null;
    }
    let requiresReview = false;
    if (type !== 'maintenance') {
      const current = PLAN_BY_ID[sub.planId];
      const support = state
        ? rows(state, 'orders', salon.id).filter((o) => o.order_nsu !== order.order_nsu
          && o.status === 'paid' && orderType(o) !== 'maintenance'
          && orderTargetPlan(o).rank >= current.rank)
        : [];
      if (support.length) {
        requiresReview = true;
      } else {
        const prevPlan = orderFromPlan(order);
        if (prevPlan && (order.previousStatus === 'active' || type === 'upgrade')) {
          sub.planId = prevPlan.id;
          sub.chosenPlanId = prevPlan.id;
          sub.status = 'active';
        } else {
          sub.status = 'pending';
          sub.planId = target.id;
          sub.chosenPlanId = target.id;
          // maintenanceEndsAt fica (já sem o crédito deste pedido): se houver
          // manutenção paga à parte, ela volta a valer ao reativar.
        }
      }
    }
    order.refundRequiresReview = requiresReview;
    sub.history = [...(sub.history || []), {
      type: 'refund', source: 'infinitepay_refund', order_nsu: order.order_nsu,
      amountCents: order.amountCents, fromPlanId: target.id, toPlanId: sub.planId,
      status: sub.status, requiresReview, at: nowIso(),
    }];
    salon.updatedAt = nowIso();
    return subscriptionStatus(salon);
  }
  function publicOrder(order) {
    const target = orderTargetPlan(order);
    const from = orderFromPlan(order);
    return {
      order_nsu: order.order_nsu, type: orderType(order),
      plan: target.id, planId: target.id, toPlanId: target.id, targetPlanId: target.id,
      fromPlanId: from ? from.id : null,
      amountCents: order.amountCents, status: order.status,
      createdAt: order.createdAt, paidAt: order.paidAt || null,
      refundedAt: order.refundedAt || null,
      maintenanceEndsAtAfter: order.maintenanceEndsAtAfter || null,
      refundRequiresReview: Boolean(order.refundRequiresReview),
    };
  }
  function salonView(s) {
    const subscription = subscriptionStatus(s);
    return {
      id: s.id, name: s.name, slug: s.slug, address: s.address || '', whatsapp: s.whatsapp || '',
      instagram: s.instagram || '', hours: safeHours(s.hours), openingStatus: openingStatus(s), minAdvanceHours: s.minAdvanceHours,
      maxAdvanceDays: s.maxAdvanceDays, cancelHours: s.cancelHours, slotStepMin: s.slotStepMin,
      logoDataUrl: s.logoDataUrl || '', hasLogo: Boolean(s.logoDataUrl),
      coverDataUrl: s.coverDataUrl || '', hasCover: Boolean(s.coverDataUrl),
      theme: salonTheme(s), themePalettes: themePalettesView(),
      planId: subscription.planId, subscription,
      implementation: subscription.implementation,
      createdAt: s.createdAt,
    };
  }
  function serviceView(s) {
    return {
      id: s.id, name: s.name, category: s.category || '', description: s.description || '',
      photoDataUrl: s.photoDataUrl || '', durationMin: s.durationMin,
      priceCents: s.priceCents, professionalIds: s.professionalIds || [], active: s.active !== false,
      demo: Boolean(s.demo), createdAt: s.createdAt, updatedAt: s.updatedAt,
    };
  }
  function professionalView(p) {
    return {
      id: p.id, name: p.name, specialties: p.specialties || '', serviceIds: p.serviceIds || [],
      commissionPct: p.commissionPct || 0, hours: p.hours ? safeHours(p.hours) : null, usesSalonHours: !p.hours, color: p.color || '#7c3aed',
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
  // Catálogo completo: produtos além dos serviços, com preço/estoque/foto.
  function productView(p) {
    const stockQty = p.stockQty === undefined || p.stockQty === null ? null : p.stockQty;
    return {
      id: p.id, name: p.name, description: p.description || '', category: p.category || '',
      sku: p.sku || '', priceCents: p.priceCents, stockQty, stock: stockQty,
      trackStock: stockQty !== null, inStock: stockQty === null || stockQty > 0,
      photoDataUrl: p.photoDataUrl || '', active: p.active !== false, demo: Boolean(p.demo),
      createdAt: p.createdAt, updatedAt: p.updatedAt,
    };
  }
  function publicProductView(p) {
    const v = productView(p);
    return {
      id: v.id, name: v.name, description: v.description, category: v.category,
      priceCents: v.priceCents, stockQty: v.stockQty, inStock: v.inStock,
      photoDataUrl: v.photoDataUrl,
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
    const s = safeHours(salon.hours)[wd];
    if (!s || s.closed) return null;
    let open = hhmmToMin(s.open); let close = hhmmToMin(s.close);
    const breaks = [];
    if (s.breakStart && s.breakEnd) breaks.push([hhmmToMin(s.breakStart), hhmmToMin(s.breakEnd)]);
    if (prof && prof.hours) {
      const p = safeHours(prof.hours, salon.hours)[wd];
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
    if (!existing || input.description !== undefined) s.description = optStr(input, 'description', '', 1000);
    if (!existing || input.photoDataUrl !== undefined) s.photoDataUrl = validateLogo(input.photoDataUrl, 'Foto do serviço');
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
  function buildProduct(state, salon, input, existing) {
    const p = existing || { id: id('prd'), salonId: salon.id, createdAt: nowIso(), demo: Boolean(input.demo), active: true };
    if (!existing || input.name !== undefined) p.name = reqStr(input, 'name', 'o nome do produto');
    if (!existing || input.description !== undefined) p.description = optStr(input, 'description', '', 1000);
    if (!existing || input.category !== undefined) p.category = optStr(input, 'category');
    if (!existing || input.sku !== undefined) p.sku = optStr(input, 'sku', '', 80);
    if (!existing || input.priceCents !== undefined) p.priceCents = money(input.priceCents, 'priceCents', existing ? undefined : 0);
    const stockInput = input.stockQty !== undefined ? input.stockQty : input.stock;
    if (!existing || stockInput !== undefined) {
      // Estoque opcional: null/'' = sem controle; número = quantidade exata.
      p.stockQty = stockInput === undefined || stockInput === null || stockInput === ''
        ? null : num(stockInput, 'stockQty', { min: 0, max: 1000000, integer: true });
    }
    if (!existing || input.photoDataUrl !== undefined) {
      p.photoDataUrl = validateLogo(input.photoDataUrl, 'Foto do produto');
    }
    if (input.active !== undefined) p.active = bool(input.active, true);
    p.updatedAt = nowIso();
    return p;
  }
  function crudRoutes(state, ctx, req, kind) {
    // kind: services | professionals | clients | products
    const { salon, user } = ctx;
    const seg = req.segments; // ['api', kind, id?]
    const builders = {
      services: buildService, professionals: buildProfessional,
      clients: buildClient, products: buildProduct,
    };
    const views = {
      services: (r) => serviceView(r),
      professionals: (r) => professionalView(r),
      clients: (r) => clientView(state, r),
      products: (r) => productView(r),
    };
    const singular = { services: 'service', professionals: 'professional', clients: 'client', products: 'product' }[kind];
    const writeRoles = kind === 'clients' ? ['dono', 'gerente', 'recepcao'] : ['dono', 'gerente'];
    if (req.method === 'GET' && seg.length === 2) {
      let list = rows(state, kind, salon.id);
      if (kind === 'clients' && req.query.archived !== '1' && req.query.includeArchived !== '1') {
        list = list.filter((c) => !c.archived);
      }
      if (req.query.active === '1') list = list.filter((r) => r.active !== false);
      if (req.query.category) list = list.filter((r) => (r.category || '') === req.query.category);
      if (req.query.q) {
        const q = String(req.query.q).toLowerCase();
        list = list.filter((r) => `${r.name} ${r.category || ''} ${r.description || ''}`.toLowerCase().includes(q));
      }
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

  /* ---------------- mensagens / automação WhatsApp ---------------- */
  // Automação SEM envio automático: o sistema organiza fluxos, templates e
  // filas (confirmação, lembrete, aniversário, retorno) com texto pronto e
  // link wa.me; quem envia é sempre uma pessoa da equipe.
  const WA_PLACEHOLDERS = ['cliente', 'salao', 'servico', 'profissional', 'data', 'hora', 'link'];
  const WA_DEFAULT_TEMPLATES = [
    {
      id: 'padrao-confirmacao', type: 'confirmacao', name: 'Confirmação de horário', system: true, active: true,
      text: 'Oi, {cliente}! Aqui é do {salao}. Seu horário de {servico} com {profissional} está confirmado para {data} às {hora}. Qualquer imprevisto, me avisa por aqui. Te esperamos!',
    },
    {
      id: 'padrao-lembrete', type: 'lembrete', name: 'Lembrete de horário', system: true, active: true,
      text: 'Oi, {cliente}! Passando para lembrar do seu horário no {salao}: {servico} com {profissional}, {data} às {hora}. Se precisar remarcar, é só responder aqui.',
    },
    {
      id: 'padrao-remarcacao', type: 'remarcacao', name: 'Remarcação', system: true, active: true,
      text: 'Oi, {cliente}! Aqui é do {salao}. Seu horário de {servico} com {profissional} foi remarcado para {data} às {hora}. Confirma pra gente? Obrigado(a)!',
    },
    {
      id: 'padrao-aniversario', type: 'aniversario', name: 'Aniversário', system: true, active: true,
      text: 'Parabéns, {cliente}! 🎉 A equipe do {salao} deseja um dia lindo pra você. Que tal comemorar com um cuidado especial? Chama a gente e garante seu horário com carinho.',
    },
    {
      id: 'padrao-retorno', type: 'retorno', name: 'Retorno de cliente', system: true, active: true,
      text: 'Oi, {cliente}! Sentimos sua falta aqui no {salao}. Faz um tempinho da sua última visita — que tal agendar um horário essa semana? Responde aqui que a gente encaixa você. {link}',
    },
  ];
  const WA_FLOWS = [
    { id: 'confirmacao', type: 'confirmacao', label: 'Confirmação', trigger: 'Agendamento criado e ainda não confirmado (próximos 7 dias)', requiresAppointment: true },
    { id: 'lembrete', type: 'lembrete', label: 'Lembrete', trigger: 'Horário nas próximas 48 horas', requiresAppointment: true },
    { id: 'remarcacao', type: 'remarcacao', label: 'Remarcação', trigger: 'Manual, ao remarcar um horário', requiresAppointment: true },
    { id: 'aniversario', type: 'aniversario', label: 'Aniversário', trigger: 'Aniversário da cliente hoje', requiresAppointment: false },
    { id: 'retorno', type: 'retorno', label: 'Retorno', trigger: 'Cliente sem visita há 45 dias ou mais', requiresAppointment: false },
  ];
  function waLink(whatsapp, text) {
    const d = digits(whatsapp);
    const full = d.length <= 11 ? `55${d}` : d;
    return `https://wa.me/${full}?text=${encodeURIComponent(text)}`;
  }
  function templateView(t) {
    return {
      id: t.id, type: t.type, name: t.name, text: t.text,
      system: Boolean(t.system), active: t.active !== false,
      placeholders: WA_PLACEHOLDERS.map((x) => `{${x}}`),
      createdAt: t.createdAt || null, updatedAt: t.updatedAt || null,
    };
  }
  function allWaTemplates(state, salonId) {
    const custom = rows(state, 'whatsappTemplates', salonId)
      .sort((a, b) => String(a.name).localeCompare(String(b.name)));
    return [...WA_DEFAULT_TEMPLATES, ...custom];
  }
  function findWaTemplate(state, salonId, templateId) {
    return allWaTemplates(state, salonId).find((t) => t.id === String(templateId || '')) || null;
  }
  function renderWaTemplate(text, vars) {
    return String(text || '')
      .replace(/\{(\w+)\}/g, (m, key) => (vars[key] !== undefined ? vars[key] : m))
      .replace(/[ \t]{2,}/g, ' ').trim();
  }
  function waVars(salon, client, apptView, publicUrl) {
    return {
      cliente: String(client.name || '').split(' ')[0],
      salao: salon.name,
      servico: apptView ? apptView.serviceName : '',
      profissional: apptView ? apptView.professionalName : '',
      data: apptView ? fmtDateBR(apptView.date) : '',
      hora: apptView ? minToLabel(apptView.startMin) : '',
      link: publicUrl || '',
    };
  }
  function buildMessage(state, ctx, input, publicUrl) {
    let template = null;
    if (input.templateId) {
      template = findWaTemplate(state, ctx.salon.id, input.templateId);
      if (!template || template.active === false) throw notFound('Template de mensagem não encontrado.');
    }
    const type = String(input.type || (template && template.type) || '');
    if (!MSG_TYPES.includes(type)) throw bad('Tipo de mensagem inválido. Escolha um dos tipos da lista.');
    if (!template) {
      template = allWaTemplates(state, ctx.salon.id)
        .find((t) => t.type === type && t.active !== false && !t.system)
        || WA_DEFAULT_TEMPLATES.find((t) => t.type === type);
    }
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
    const needsAppt = ['confirmacao', 'lembrete', 'remarcacao'].includes(type)
      || /\{(servico|profissional|data|hora)\}/.test(template.text);
    if (needsAppt && !appt) throw bad('Essa mensagem precisa de um agendamento.');
    const av = appt ? appointmentView(state, appt) : null;
    const text = renderWaTemplate(template.text, waVars(ctx.salon, client, av, publicUrl));
    state.messages.push({
      id: id('msg'), salonId: ctx.salon.id, type, templateId: template.id, clientId: client.id,
      appointmentId: appt ? appt.id : null, byUserId: ctx.user.id, text, createdAt: nowIso(),
    });
    return {
      type, templateId: template.id, text, whatsapp: client.whatsapp || '',
      waLink: client.whatsapp ? waLink(client.whatsapp, text) : '',
      autoSend: false, manualSendRequired: true,
    };
  }
  function whatsappAutomation(state, ctx, publicUrl) {
    const { salon, user } = ctx;
    const today = todayStr();
    const templates = allWaTemplates(state, salon.id);
    const templateFor = (type) => templates.find((t) => t.type === type && t.active !== false && !t.system)
      || WA_DEFAULT_TEMPLATES.find((t) => t.type === type);
    const onlyProf = user.role === 'profissional' ? user.professionalId : null;
    const appts = rows(state, 'appointments', salon.id)
      .filter((a) => !onlyProf || a.professionalId === onlyProf)
      .filter((a) => ['agendado', 'confirmado'].includes(a.status) && a.date >= today)
      .sort((a, b) => a.date.localeCompare(b.date) || a.startMin - b.startMin);
    const clients = rows(state, 'clients', salon.id).filter((c) => !c.archived);
    const itemFor = (type, client, appt, reason) => {
      const av = appt ? appointmentView(state, appt) : null;
      const text = renderWaTemplate(templateFor(type).text, waVars(salon, client, av, publicUrl));
      return {
        clientId: client.id, appointmentId: appt ? appt.id : null,
        clientName: client.name, whatsapp: client.whatsapp || '',
        date: appt ? appt.date : null, startMin: appt ? appt.startMin : null,
        reason, text, waLink: client.whatsapp ? waLink(client.whatsapp, text) : '',
        autoSend: false, manualSendRequired: true,
      };
    };
    const queues = {
      confirmacao: appts
        .filter((a) => a.status === 'agendado' && diffDays(a.date, today) <= 7)
        .map((a) => itemFor('confirmacao', findRow(state, 'clients', salon.id, a.clientId) || { id: a.clientId, name: '' }, a, 'Aguardando confirmação'))
        .filter((i) => i.clientName),
      lembrete: appts
        .filter((a) => {
          const mins = minutesFromNow(a.date, a.startMin);
          return mins >= 0 && mins <= 48 * 60;
        })
        .map((a) => itemFor('lembrete', findRow(state, 'clients', salon.id, a.clientId) || { id: a.clientId, name: '' }, a, 'Horário nas próximas 48 horas'))
        .filter((i) => i.clientName),
      remarcacao: [],
      aniversario: clients
        .filter((c) => c.birthday && c.birthday.slice(-5) === today.slice(5))
        .map((c) => itemFor('aniversario', c, null, 'Aniversário hoje')),
      retorno: clients
        .map((c) => ({ c, stats: clientStats(state, salon.id, c.id) }))
        .filter(({ stats }) => stats.lastVisit && diffDays(today, stats.lastVisit) >= 45)
        .sort((a, b) => a.stats.lastVisit.localeCompare(b.stats.lastVisit))
        .map(({ c, stats }) => itemFor('retorno', c, null, `Sem visita há ${diffDays(today, stats.lastVisit)} dias`)),
    };
    const flows = WA_FLOWS.map((f) => ({
      ...f, template: templateView(templateFor(f.type)),
      queue: (queues[f.type] || []).slice(0, 20),
      queueCount: (queues[f.type] || []).length,
      autoSend: false, manualSendRequired: true,
    }));
    return {
      autoSend: false, manualSendRequired: true,
      note: 'Nenhuma mensagem é enviada automaticamente: revise o texto e envie pelo WhatsApp com um toque.',
      placeholders: WA_PLACEHOLDERS.map((x) => `{${x}}`),
      templates: templates.map(templateView),
      flows,
      reminders: flows.find((f) => f.type === 'lembrete').queue,
      summary: Object.fromEntries(flows.map((f) => [f.type, f.queueCount])),
    };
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

  /* ---------------- agente público 24h ---------------- */
  // Determinístico e sem inventar: responde só com serviços, produtos,
  // preços, horários, profissionais, endereço e disponibilidade reais do
  // salão. O que não está cadastrado vira pergunta sem resposta registrada
  // para a equipe ver no painel. Só Empresarial/Enterprise com manutenção
  // ativa; Básico ou manutenção vencida recebe gating claro.
  const WEEKDAY_NAMES = ['domingo', 'segunda-feira', 'terça-feira', 'quarta-feira', 'quinta-feira', 'sexta-feira', 'sábado'];
  function normText(v) {
    return String(v || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  }
  function agentGate(salon) {
    const sub = subscriptionStatus(salon);
    if (sub.status === 'pending') {
      return {
        status: 402, code: 'activation_pending',
        message: 'O atendimento online deste salão ainda não foi ativado.',
        agent: { enabled: false, reason: 'activation_pending', planId: sub.planId, requiredPlans: ['empresarial', 'enterprise'] },
      };
    }
    if (!sub.planFeatures.agente24h) {
      return {
        status: 403, code: 'plan_upgrade_required',
        message: 'O agente público 24h faz parte dos planos Empresarial e Enterprise. Este salão está no plano Básico: fale pelo WhatsApp ou use o link de agendamento.',
        agent: {
          enabled: false, reason: 'plan_upgrade_required', planId: sub.planId,
          requiredPlans: ['empresarial', 'enterprise'], upgradeOptions: sub.upgradeOptions,
        },
      };
    }
    if (sub.maintenanceStatus !== 'active') {
      return {
        status: 402, code: 'maintenance_expired',
        message: 'O agente 24h está pausado porque a manutenção do plano venceu. A agenda e o catálogo continuam funcionando: fale pelo WhatsApp ou use o link de agendamento.',
        agent: {
          enabled: false, reason: 'maintenance_expired', planId: sub.planId,
          maintenanceStatus: sub.maintenanceStatus, requiredPlans: ['empresarial', 'enterprise'],
          nextAction: sub.nextAction,
        },
      };
    }
    return null;
  }
  function dayHoursText(salon, wd) {
    const d = safeHours(salon.hours)[wd];
    if (!d || d.closed) return 'fechado';
    const breakText = d.breakStart && d.breakEnd ? ` (intervalo ${d.breakStart}–${d.breakEnd})` : '';
    return `${d.open}–${d.close}${breakText}`;
  }
  function matchByName(list, textNorm) {
    let best = null;
    for (const item of list) {
      const nameNorm = normText(item.name);
      const tokens = nameNorm.split(/[^a-z0-9]+/).filter((t) => t.length > 2);
      if (!tokens.length) continue;
      const matched = tokens.filter((t) => textNorm.includes(t)).length;
      if (!matched) continue;
      const score = matched + (textNorm.includes(nameNorm) ? 3 : 0)
        + (matched === tokens.length ? 1 : 0);
      if (!best || score > best.score) best = { item, score, matched, tokens: tokens.length };
    }
    return best;
  }
  function parseAgentDate(textNorm) {
    const today = todayStr();
    let m = /(\d{4})-(\d{2})-(\d{2})/.exec(textNorm);
    if (m) {
      const date = `${m[1]}-${m[2]}-${m[3]}`;
      try { return { date: checkDate(date), label: fmtDateBR(date) }; } catch { return null; }
    }
    m = /(\d{1,2})\/(\d{1,2})(?:\/(\d{4}))?/.exec(textNorm);
    if (m) {
      let year = m[3] ? Number(m[3]) : Number(today.slice(0, 4));
      let date = `${year}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
      try { checkDate(date); } catch { return null; }
      if (!m[3] && diffDays(date, today) < -180) {
        year += 1;
        date = `${year}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
      }
      return { date, label: fmtDateBR(date) };
    }
    if (/depois de amanha/.test(textNorm)) {
      const date = addDays(today, 2);
      return { date, label: `depois de amanhã (${fmtDateBR(date)})` };
    }
    if (/\bamanha\b/.test(textNorm)) {
      const date = addDays(today, 1);
      return { date, label: `amanhã (${fmtDateBR(date)})` };
    }
    if (/\bhoje\b/.test(textNorm)) return { date: today, label: `hoje (${fmtDateBR(today)})` };
    const wdNames = ['domingo', 'segunda', 'terca', 'quarta', 'quinta', 'sexta', 'sabado'];
    for (let wd = 0; wd < 7; wd += 1) {
      if (new RegExp(`\\b${wdNames[wd]}(\\s|-feira)?\\b`).test(textNorm)) {
        const offset = (wd - weekday(today) + 7) % 7;
        const date = addDays(today, offset);
        return { date, label: `${WEEKDAY_NAMES[wd]} (${fmtDateBR(date)})` };
      }
    }
    return null;
  }
  function conversationView(c) {
    return {
      id: c.id, channel: c.channel || 'public_agent',
      visitorName: c.visitorName || '', clientName: c.visitorName || '',
      visitorWhatsapp: c.visitorWhatsapp || '', whatsapp: c.visitorWhatsapp || '',
      question: c.question, answer: c.answer, intent: c.intent,
      answered: Boolean(c.answered), unanswered: !c.answered,
      messages: Array.isArray(c.messages) ? c.messages : [
        { role: 'user', text: c.question, createdAt: c.createdAt },
        { role: 'assistant', text: c.answer, createdAt: c.createdAt },
      ],
      createdAt: c.createdAt, updatedAt: c.updatedAt || c.createdAt,
    };
  }
  function agentChat(state, salon, req, body) {
    const ip = req.ip || 'unknown';
    rateLimit(state, `agent:${ip}:${salon.id}`, { max: 60, windowMs: 60 * 60 * 1000 });
    const gate = agentGate(salon);
    if (gate) {
      throw new HttpError(gate.status, gate.message, gate.code, {
        persist: true,
        data: { agent: gate.agent, plans: plansView() },
      });
    }
    const bookingUrl = `${publicBaseUrl(req)}/agendar/${salon.slug}`;
    const services = rows(state, 'services', salon.id).filter((s) => s.active !== false)
      .sort((a, b) => a.name.localeCompare(b.name));
    const products = rows(state, 'products', salon.id).filter((x) => x.active !== false)
      .sort((a, b) => a.name.localeCompare(b.name));
    const profs = rows(state, 'professionals', salon.id).filter((x) => x.active !== false)
      .sort((a, b) => a.name.localeCompare(b.name));
    const visitorName = optStr(body, 'name', '', 120) || optStr(body, 'visitorName', '', 120);
    const visitorWhatsapp = body.whatsapp || body.visitorWhatsapp
      ? normWhatsapp(body.whatsapp || body.visitorWhatsapp, false) : '';
    let question = optStr(body, 'message', '', 1000) || optStr(body, 'question', '', 1000)
      || optStr(body, 'text', '', 1000);
    let intent = 'sem_resposta';
    let answered = true;
    let answer = '';
    let data = {};
    const suggestions = ['Ver serviços e preços', 'Ver produtos', 'Horários de funcionamento', 'Quero agendar'];
    const serviceLines = () => services.map((s) => `• ${s.name}: ${fmtBRL(s.priceCents)} (${s.durationMin} min)`);
    const productLines = () => products.map((x) => `• ${x.name}: ${fmtBRL(x.priceCents)}${x.stockQty === null || x.stockQty === undefined ? '' : x.stockQty > 0 ? ` (estoque: ${x.stockQty})` : ' (sem estoque no momento)'}`);
    const waText = salon.whatsapp
      ? ` Fale com a gente no WhatsApp: ${waLink(salon.whatsapp, `Oi! Vim pelo agente do ${salon.name} e preciso de ajuda.`)}`
      : '';

    // Agendamento estruturado pelo agente: só cria com dados completos e
    // horário realmente livre; nunca inventa vaga.
    const booking = body.booking && typeof body.booking === 'object' ? body.booking
      : (body.action === 'book' ? body : null);
    if (booking) {
      question = question || 'Quero agendar (dados enviados pelo agente)';
      const name = reqStr(booking, 'name', 'seu nome');
      const whatsapp = normWhatsapp(booking.whatsapp, true);
      const date = checkDate(booking.date);
      const startMin = num(booking.startMin, 'startMin', { min: 0, max: 1439, integer: true });
      checkAdvance(salon, date, startMin);
      const client = resolveClient(state, salon, { name, whatsapp });
      let appt;
      try {
        appt = createAppointment(state, salon, {
          serviceId: booking.serviceId, professionalId: booking.professionalId || 'any',
          date, startMin, notes: optStr(booking, 'notes'),
        }, { source: 'agente', client });
      } catch (err) {
        if (err instanceof HttpError) err.persist = true;
        throw err;
      }
      const av = appointmentView(state, appt);
      intent = 'agendamento_criado';
      answer = `Pronto, ${name.split(' ')[0]}! ${av.serviceName} com ${av.professionalName} em ${fmtDateBR(date)} às ${minToLabel(startMin)} no ${salon.name}. O salão confirma pelo WhatsApp.`;
      data = { appointment: av, bookingUrl };
    } else {
      if (!question) throw bad('Escreva sua pergunta para o agente.');
      const t = normText(question);
      const svcMatch = matchByName(services, t);
      const prodMatch = matchByName(products, t);
      const profMatch = matchByName(profs, t);
      const asksPrice = /quanto custa|preco|valor|quanto e|quanto sai/.test(t);
      const asksProduct = /produto|comprar|vende|estoque|mercadoria/.test(t);
      const asksHours = /funcionamento|que horas (abre|fecha)|horario de (abertura|fechamento)|abre|fecha|funciona/.test(t);
      const asksAvailability = /tem horario|horarios? (livres?|disponiveis?)|vaga|disponibilidade|encaixe/.test(t);
      const asksBooking = /agendar|marcar|reservar|quero um horario|quero horario/.test(t);
      const parsedDate = parseAgentDate(t);

      if (asksHours && !asksAvailability) {
        intent = 'horarios';
        const todayWd = weekday(todayStr());
        const lines = [1, 2, 3, 4, 5, 6, 0].map((wd) => `• ${WEEKDAY_NAMES[wd]}: ${dayHoursText(salon, wd)}`);
        answer = `Horários do ${salon.name} (hoje, ${WEEKDAY_NAMES[todayWd]}: ${dayHoursText(salon, todayWd)}):\n${lines.join('\n')}`;
        data = { hours: safeHours(salon.hours), openingStatus: openingStatus(salon), today: { weekday: todayWd, label: dayHoursText(salon, todayWd) } };
      } else if ((asksAvailability || asksBooking || (parsedDate && !asksPrice))
        && (parsedDate || svcMatch || asksBooking || asksAvailability)) {
        intent = 'agendamento';
        const service = svcMatch ? svcMatch.item : null;
        if (!service) {
          answer = services.length
            ? `Posso verificar os horários. Qual serviço você quer?\n${serviceLines().join('\n')}\nOu agende direto pelo link: ${bookingUrl}`
            : `Ainda não há serviços cadastrados para agendar online.${waText}`;
          data = { services: services.map((s) => serviceView(s)), bookingUrl };
        } else if (!parsedDate) {
          answer = `Para ${service.name} (${fmtBRL(service.priceCents)}, ${service.durationMin} min), me diga o dia que você prefere (ex.: amanhã, sexta ou 25/12) que eu confiro os horários livres. Você também pode agendar pelo link: ${bookingUrl}`;
          data = { service: serviceView(service), bookingUrl };
        } else if (diffDays(parsedDate.date, todayStr()) < 0) {
          answer = `${parsedDate.label} já passou. Me diga um dia a partir de hoje que eu confiro os horários de ${service.name}.`;
          data = { service: serviceView(service), date: parsedDate.date, slots: [], bookingUrl };
        } else if (diffDays(parsedDate.date, todayStr()) > (salon.maxAdvanceDays || 60)) {
          answer = `Só aceitamos agendamentos até ${salon.maxAdvanceDays} dias à frente. Escolha um dia mais perto para ${service.name}.`;
          data = { service: serviceView(service), date: parsedDate.date, slots: [], bookingUrl };
        } else {
          let slots = availability(state, salon, service, parsedDate.date, 'any')
            .filter((s) => minutesFromNow(parsedDate.date, s.startMin) >= (salon.minAdvanceHours || 0) * 60);
          const timeMatch = /(\d{1,2})[:h](\d{2})?\b/.exec(t);
          let exact = null;
          if (timeMatch) {
            const wanted = Number(timeMatch[1]) * 60 + Number(timeMatch[2] || 0);
            exact = slots.find((s) => s.startMin === wanted) || null;
          }
          const shown = slots.slice(0, 8);
          if (!slots.length) {
            answer = `Não há horários livres para ${service.name} em ${parsedDate.label}. Tente outro dia ou agende pelo link: ${bookingUrl}`;
          } else if (timeMatch && exact) {
            answer = `Sim! ${service.name} tem horário livre em ${parsedDate.label} às ${exact.label} com ${exact.professionalName}. Para garantir, agende pelo link: ${bookingUrl}`;
          } else if (timeMatch && !exact) {
            answer = `Nesse horário não há vaga para ${service.name} em ${parsedDate.label}. Horários livres: ${shown.map((s) => `${s.label} (${s.professionalName})`).join(', ')}. Agende pelo link: ${bookingUrl}`;
          } else {
            answer = `Horários livres para ${service.name} em ${parsedDate.label}: ${shown.map((s) => `${s.label} (${s.professionalName})`).join(', ')}. Agende pelo link: ${bookingUrl}`;
          }
          data = {
            service: serviceView(service), date: parsedDate.date,
            slots: shown, totalSlots: slots.length, bookingUrl,
          };
        }
      } else if (prodMatch && (asksProduct || asksPrice || !svcMatch || prodMatch.score > svcMatch.score)) {
        intent = 'produto';
        const x = prodMatch.item;
        const stockText = x.stockQty === null || x.stockQty === undefined
          ? 'estoque sob consulta no salão'
          : x.stockQty > 0 ? `${x.stockQty} em estoque` : 'sem estoque no momento';
        answer = `${x.name}: ${fmtBRL(x.priceCents)} (${stockText}).${x.description ? ` ${x.description}` : ''}`;
        data = { product: publicProductView(x) };
      } else if (svcMatch && (asksPrice || /servico|faz|tem|duracao|quanto tempo/.test(t) || svcMatch.matched === svcMatch.tokens)) {
        intent = 'servico';
        const s = svcMatch.item;
        const who = profs.filter((p) => executes(p, s)).map((p) => p.name);
        answer = `${s.name}: ${fmtBRL(s.priceCents)}, duração de ${s.durationMin} min.${who.length ? ` Quem faz: ${who.join(', ')}.` : ''}${s.description ? ` ${s.description}` : ''} Para agendar: ${bookingUrl}`;
        data = { service: serviceView(s), professionals: who, bookingUrl };
      } else if (/endereco|onde fica|localizacao|como chegar|fica onde/.test(t)) {
        intent = 'endereco';
        if (salon.address) {
          answer = `O ${salon.name} fica em ${salon.address}.`;
          data = { address: salon.address };
        } else {
          answered = false;
          answer = `O endereço do ${salon.name} ainda não está cadastrado aqui, então não vou inventar.${waText}`;
          data = { address: '' };
        }
      } else if (/whatsapp|telefone|contato|instagram|falar com/.test(t)) {
        intent = 'contato';
        const parts = [];
        if (salon.whatsapp) parts.push(`WhatsApp: ${waLink(salon.whatsapp, `Oi! Vim pelo agente do ${salon.name}.`)}`);
        if (salon.instagram) parts.push(`Instagram: ${salon.instagram}`);
        if (parts.length) {
          answer = `Contato do ${salon.name}:\n${parts.join('\n')}`;
          data = { whatsapp: salon.whatsapp || '', instagram: salon.instagram || '' };
        } else {
          answered = false;
          answer = `Nenhum contato do ${salon.name} está cadastrado aqui ainda. Use o link de agendamento: ${bookingUrl}`;
          data = { whatsapp: '', instagram: '' };
        }
      } else if (profMatch && /profissional|quem|atende|faz|especialidade/.test(t)) {
        intent = 'profissional';
        const p = profMatch.item;
        const svcs = services.filter((s) => executes(p, s)).map((s) => s.name);
        answer = `${p.name}${p.specialties ? ` — ${p.specialties}` : ''}.${svcs.length ? ` Serviços: ${svcs.join(', ')}.` : ''}`;
        data = { professional: professionalView(p), services: svcs };
      } else if (/profissional|equipe|quem (faz|atende|trabalha)/.test(t)) {
        intent = 'profissionais';
        answer = profs.length
          ? `Equipe do ${salon.name}:\n${profs.map((p) => `• ${p.name}${p.specialties ? ` — ${p.specialties}` : ''}`).join('\n')}`
          : `Ainda não há profissionais cadastrados no ${salon.name}.${waText}`;
        data = { professionals: profs.map((p) => professionalView(p)) };
      } else if (/catalogo/.test(t)) {
        intent = 'catalogo';
        const parts = [];
        if (services.length) parts.push(`Serviços:\n${serviceLines().join('\n')}`);
        if (products.length) parts.push(`Produtos:\n${productLines().join('\n')}`);
        answer = parts.length ? parts.join('\n\n') : `O catálogo do ${salon.name} ainda está vazio.${waText}`;
        data = { services: services.map((s) => serviceView(s)), products: products.map(publicProductView) };
      } else if (asksProduct) {
        intent = 'produtos';
        answer = products.length
          ? `Produtos do ${salon.name}:\n${productLines().join('\n')}`
          : `O ${salon.name} ainda não cadastrou produtos no catálogo.${waText}`;
        data = { products: products.map(publicProductView) };
      } else if (/servico|preco|valor|quanto custa|tabela/.test(t)) {
        intent = 'servicos';
        answer = services.length
          ? `Serviços do ${salon.name}:\n${serviceLines().join('\n')}\nPara agendar: ${bookingUrl}`
          : `O ${salon.name} ainda não cadastrou serviços.${waText}`;
        data = { services: services.map((s) => serviceView(s)), bookingUrl };
      } else if (/^(oi|ola|bom dia|boa tarde|boa noite|e ai|hey)\b/.test(t) || /ajuda|menu|opcoes/.test(t)) {
        intent = 'saudacao';
        answer = `Oi! Sou o agente do ${salon.name}. Posso informar serviços, preços, produtos, horários, profissionais, endereço e horários livres para agendar. O que você quer saber?`;
        data = { bookingUrl };
      } else {
        intent = 'sem_resposta';
        answered = false;
        answer = `Não tenho essa informação confirmada no cadastro do ${salon.name}, então não vou inventar. Posso ajudar com serviços, preços, produtos, horários e agendamento.${waText}`;
        data = { bookingUrl };
      }
    }
    // conversationId do frontend continua a mesma conversa no painel;
    // sem ele, cada pergunta abre uma conversa nova.
    let conversation = body.conversationId
      ? findRow(state, 'agentConversations', salon.id, String(body.conversationId)) : null;
    const exchange = [
      { role: 'user', text: question, createdAt: nowIso() },
      { role: 'assistant', text: answer, createdAt: nowIso() },
    ];
    if (conversation) {
      conversation.messages = [...(conversation.messages || []), ...exchange];
      conversation.question = question;
      conversation.answer = answer;
      conversation.intent = intent;
      conversation.answered = Boolean(conversation.answered) && answered;
      if (visitorName) conversation.visitorName = visitorName;
      if (visitorWhatsapp) conversation.visitorWhatsapp = visitorWhatsapp;
      conversation.updatedAt = nowIso();
    } else {
      conversation = {
        id: id('cnv'), salonId: salon.id, channel: 'public_agent',
        visitorName, visitorWhatsapp, question, answer, intent, answered,
        messages: exchange, createdAt: nowIso(), updatedAt: nowIso(),
      };
      state.agentConversations.push(conversation);
    }
    const sub = subscriptionStatus(salon);
    return json(200, {
      answer, reply: answer, intent, answered, suggestions, data,
      conversationId: conversation.id,
      salon: { name: salon.name, slug: salon.slug, logoDataUrl: salon.logoDataUrl || '', coverDataUrl: salon.coverDataUrl || '', theme: salonTheme(salon) },
      agent: { enabled: true, planId: sub.planId, maintenanceStatus: sub.maintenanceStatus },
      bookingUrl,
    });
  }

  function normDomain(v, field = 'desiredDomain') {
    let s = String(v || '').trim().toLowerCase();
    if (!s) return '';
    s = s.replace(/^https?:\/\//, '').replace(/^www\./, '').split('/')[0].split('?')[0];
    if (!/^(?=.{4,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,}$/.test(s)) {
      throw bad(`Confira ${fieldLabel(field)}: use um domínio válido, como meusalao.com.br.`);
    }
    return s;
  }
  function normSiteUrl(v) {
    const s = String(v || '').trim();
    if (!s) return '';
    let url;
    try { url = new URL(s); } catch { throw bad('Confira o endereço do site: use uma URL válida, começando com https://.'); }
    if (!['http:', 'https:'].includes(url.protocol)) throw bad('Confira o endereço do site: use uma URL válida, começando com https://.');
    return url.toString();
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
      const coverDataUrl = validateCover(body.coverDataUrl);
      const theme = validateTheme(body.theme);
      // Cadastro pode escolher o plano (padrão: Básico). Antes de pagar,
      // trocar de plano é só escolher outro no checkout, sem diferença.
      const chosenPlan = body.planId !== undefined || body.plan !== undefined
        ? planById(body.planId || body.plan) : PLAN;
      if (!chosenPlan) throw bad('Plano inválido. Escolha Básico, Empresarial ou Enterprise.');
      const desiredDomain = body.desiredDomain ? normDomain(body.desiredDomain) : '';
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
        coverDataUrl, coverUpdatedAt: coverDataUrl ? nowIso() : null,
        theme: { paletteId: theme.paletteId, primary: theme.primary, accent: theme.accent, background: theme.background, text: theme.text },
        // Nasce aguardando pagamento da ativação do plano escolhido:
        // acesso completo só após o checkout InfinitePay confirmar o valor
        // exato. Dados ficam guardados mesmo antes de pagar.
        subscription: {
          planId: chosenPlan.id, chosenPlanId: chosenPlan.id, status: 'pending',
          planEndsAt: null, maintenanceEndsAt: null, activatedAt: null, history: [],
        },
        implementation: {
          ...defaultImplementation(),
          domain: { ...defaultImplementation().domain, desiredDomain },
        },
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
        subscription: subscriptionStatus(salon), plan: planView(chosenPlan), plans: plansView(),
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
        throw new HttpError(402, 'A agenda deste salão ainda não foi ativada. Peça para o dono ativar o plano.', 'subscription_inactive');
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

    if (req.method === 'GET' && (req.path === '/api/plan' || req.path === '/api/plans')) {
      // plans[] é a fonte completa; plan/priceCents/priceLabel no topo são
      // compatibilidade com o frontend antigo (plano de entrada: Básico).
      return json(200, {
        plans: plansView(),
        plan: planView(PLAN), priceCents: PLAN.activationCents, days: null,
        priceLabel: fmtBRL(PLAN.activationCents), renewal: 'manual',
        upgradeRule: UPGRADE_RULE, maintenanceRule: MAINTENANCE_RULE,
        message: 'Básico: R$ 100,00 único, sem mensalidade e sem expiração, com catálogo completo e automação de WhatsApp. '
          + 'Empresarial: R$ 300,00 de ativação + R$ 99,00/mês de manutenção (domínio e agente 24h). '
          + 'Enterprise: R$ 600,00 de ativação + R$ 197,00/mês de manutenção (site oficial e SEO). '
          + 'Sem renovação automática: os primeiros 30 dias de manutenção estão incluídos na ativação/upgrade e cada manutenção paga soma 30 dias.',
      });
    }

    /* ----- público (sem login) ----- */
    if (seg[1] === 'public' && seg[2]) {
      const salon = state.salons.find((s) => s.slug === slugify(decodeURIComponent(seg[2])));
      // Erro genérico: não vaza se o slug existe ou não além do 404 padrão.
      if (!salon) throw notFound('Página não encontrada.');
      const subStatus = subscriptionStatus(salon);
      // Só a ativação pendente pausa o link. Manutenção vencida mantém
      // agenda e catálogo do Básico; só o agente 24h pausa (gating próprio).
      const paused = subStatus.status === 'pending';
      const pausedMessage = 'Nosso agendamento online está pausado no momento. Fale com a gente pelo WhatsApp para marcar seu horário.';
      if (req.method === 'POST' && seg.length === 5 && seg[3] === 'agent' && seg[4] === 'chat') {
        return agentChat(state, salon, req, body);
      }
      if (paused && seg.length === 4) {
        throw new HttpError(402, pausedMessage, 'subscription_inactive');
      }
      const pubServices = paused ? [] : rows(state, 'services', salon.id)
        .filter((s) => s.active !== false).sort((a, b) => a.name.localeCompare(b.name));
      const pubProducts = paused ? [] : rows(state, 'products', salon.id)
        .filter((x) => x.active !== false).sort((a, b) => a.name.localeCompare(b.name));
      const pubProfs = paused ? [] : rows(state, 'professionals', salon.id).filter((p) => p.active !== false);
      const pubServiceViews = pubServices.map((s) => ({
        id: s.id, name: s.name, category: s.category || '', description: s.description || '',
        photoDataUrl: s.photoDataUrl || '', durationMin: s.durationMin,
        priceCents: s.priceCents, professionalIds: s.professionalIds || [],
      }));
      const pubProductViews = pubProducts.map(publicProductView);
      const gate = agentGate(salon);
      const agentInfo = {
        enabled: !gate, planId: subStatus.planId,
        reason: gate ? gate.agent.reason : null,
        endpoint: `/api/public/${salon.slug}/agent/chat`,
        message: gate ? gate.message : 'Agente 24h ativo: pergunte sobre serviços, produtos, preços e horários.',
      };
      if (req.method === 'GET' && seg.length === 3) {
        return json(200, {
          paused, pausedMessage: paused ? pausedMessage : '',
          salon: {
            name: salon.name, slug: salon.slug, address: salon.address || '',
            whatsapp: salon.whatsapp || '', instagram: salon.instagram || '',
            logoDataUrl: salon.logoDataUrl || '', coverDataUrl: salon.coverDataUrl || '',
            theme: salonTheme(salon), hours: safeHours(salon.hours), openingStatus: openingStatus(salon),
          },
          services: pubServiceViews,
          products: pubProductViews,
          catalog: { services: pubServiceViews, products: pubProductViews },
          professionals: pubProfs.map((p) => ({
            id: p.id, name: p.name, specialties: p.specialties || '',
            color: p.color || '#7c3aed', serviceIds: p.serviceIds || [],
          })),
          agent: agentInfo,
        });
      }
      if (req.method === 'GET' && seg.length === 4 && seg[3] === 'catalog') {
        return json(200, {
          salon: { name: salon.name, slug: salon.slug, logoDataUrl: salon.logoDataUrl || '', coverDataUrl: salon.coverDataUrl || '', theme: salonTheme(salon), whatsapp: salon.whatsapp || '', instagram: salon.instagram || '', address: salon.address || '', hours: safeHours(salon.hours), openingStatus: openingStatus(salon) },
          services: pubServiceViews, products: pubProductViews,
          catalog: { services: pubServiceViews, products: pubProductViews },
          agent: agentInfo,
        });
      }
      if (req.method === 'GET' && seg.length === 4 && seg[3] === 'availability') {
        const service = pubServices.find((s) => s.id === String(req.query.serviceId || ''));
        if (!service) throw notFound('Serviço não encontrado.');
        const date = checkDate(req.query.date);
        let slots = availability(state, salon, service, date, req.query.professionalId || 'any');
        slots = slots.filter((s) => minutesFromNow(date, s.startMin) >= (salon.minAdvanceHours || 0) * 60)
          .filter(() => diffDays(date, todayStr()) <= (salon.maxAdvanceDays || 60));
        return json(200, { date, slots, dayHours: openingStatus(salon).weekly.find((x) => x.weekday === weekday(date)), openingStatus: openingStatus(salon) });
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

    // Portão da assinatura: pendente só completa dados/logo/implantação e
    // paga a ativação. Depois de ativo, NADA bloqueia a agenda básica —
    // manutenção vencida só pausa agente/domínio/site/SEO. Dados nunca
    // são apagados.
    const subNow = subscriptionStatus(salon);
    const currentPlan = PLAN_BY_ID[subNow.planId];
    const alwaysAllowed = [
      'GET /api/me', 'GET /api/salon', 'PUT /api/salon',
      'POST /api/salon/logo', 'DELETE /api/salon/logo', 'GET /api/salon/card',
      'POST /api/salon/cover', 'DELETE /api/salon/cover', 'PUT /api/salon/theme',
      'GET /api/subscription', 'GET /api/orders',
      'GET /api/implementation', 'PUT /api/implementation',
      'PUT /api/implementation/domain', 'PUT /api/implementation/site', 'PUT /api/implementation/seo',
      'GET /api/agent/status',
      'POST /api/auth/recovery/regenerate',
    ];
    if (subNow.status === 'pending' && !alwaysAllowed.includes(`${req.method} ${req.path}`)) {
      const maintText = currentPlan.maintenanceCents
        ? ` + ${fmtBRL(currentPlan.maintenanceCents)}/mês de manutenção (primeiros 30 dias incluídos)` : ', sem mensalidade';
      throw new HttpError(402,
        `Sua agenda ainda não está ativa. Ative o plano ${currentPlan.label} por ${fmtBRL(currentPlan.activationCents)}${maintText} para liberar agenda, catálogo, clientes e link público.`,
        'payment_required', {
          data: { subscription: subNow, plan: planView(currentPlan), plans: plansView() },
        });
    }

    if (req.method === 'GET' && req.path === '/api/me') {
      return json(200, {
        user: userView(user), salon: salonView(salon), subscription: subNow,
        plan: planView(currentPlan), plans: plansView(),
      });
    }
    if (req.method === 'GET' && req.path === '/api/subscription') {
      return json(200, { subscription: subNow, plan: planView(currentPlan), plans: plansView() });
    }
    if (req.method === 'GET' && req.path === '/api/orders') {
      const orders = rows(state, 'orders', salon.id)
        .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))
        .slice(0, 20).map(publicOrder);
      return json(200, { orders, subscription: subNow, plan: planView(currentPlan), plans: plansView() });
    }
    /* ----- implantação: domínio / site / SEO (sem comprar nada) ----- */
    if (req.method === 'GET' && req.path === '/api/implementation') {
      return json(200, {
        implementation: implementationView(salon), subscription: subNow,
        plan: planView(currentPlan), plans: plansView(),
      });
    }
    if (req.method === 'PUT' && (req.path === '/api/implementation'
      || ['domain', 'site', 'seo'].some((k) => req.path === `/api/implementation/${k}`))) {
      requireRole(ctx, ['dono', 'gerente']);
      const impl = ensureImplementation(salon);
      const single = req.path.split('/')[3]; // domain|site|seo ou undefined
      const patch = single ? { [single]: body } : body;
      for (const key of ['domain', 'site', 'seo']) {
        const raw = patch[key];
        if (raw === undefined || raw === null) continue;
        if (typeof raw !== 'object' || Array.isArray(raw)) throw bad('Confira os dados de implantação e tente de novo.');
        if (raw.status !== undefined) {
          if (!IMPL_STATUSES.includes(String(raw.status))) {
            throw bad('Status de implantação inválido. Use: not_started, pending_setup, in_progress, awaiting_client, active, completed ou paused.');
          }
          impl[key].status = String(raw.status);
        }
        if (raw.notes !== undefined) impl[key].notes = optStr(raw, 'notes', '', 1000);
        if (key === 'domain') {
          if (raw.desiredDomain !== undefined) impl.domain.desiredDomain = normDomain(raw.desiredDomain);
          if (raw.domain !== undefined) impl.domain.domain = normDomain(raw.domain, 'domain');
        }
        if (key === 'site' && raw.url !== undefined) impl.site.url = normSiteUrl(raw.url);
        impl[key].updatedAt = nowIso();
      }
      salon.updatedAt = nowIso();
      return json(200, {
        implementation: implementationView(salon), subscription: subscriptionStatus(salon),
        purchasePerformed: false,
        message: 'Status atualizado. Nenhum domínio ou serviço foi comprado automaticamente.',
      });
    }
    /* ----- agente 24h: status e conversas no painel ----- */
    if (req.method === 'GET' && req.path === '/api/agent/status') {
      const gate = agentGate(salon);
      const conversations = rows(state, 'agentConversations', salon.id);
      return json(200, {
        agent: {
          enabled: !gate, reason: gate ? gate.agent.reason : null,
          message: gate ? gate.message : 'Agente 24h ativo no link público do salão.',
          planId: subNow.planId, maintenanceStatus: subNow.maintenanceStatus,
          endpoint: `/api/public/${salon.slug}/agent/chat`,
          requiredPlans: ['empresarial', 'enterprise'],
        },
        summary: {
          total: conversations.length,
          answered: conversations.filter((c) => c.answered).length,
          unanswered: conversations.filter((c) => !c.answered).length,
        },
        subscription: subNow, plan: planView(currentPlan), plans: plansView(),
      });
    }
    if (req.method === 'GET' && (req.path === '/api/agent/conversations' || req.path === '/api/agent/unanswered')) {
      requireRole(ctx, ['dono', 'gerente', 'recepcao']);
      let list = rows(state, 'agentConversations', salon.id)
        .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
      if (req.path.endsWith('/unanswered') || req.query.answered === '0' || req.query.unanswered === '1') {
        list = list.filter((c) => !c.answered);
      } else if (req.query.answered === '1') {
        list = list.filter((c) => c.answered);
      }
      const limit = Math.min(200, Math.max(1, Number(req.query.limit) || 50));
      return json(200, {
        conversations: list.slice(0, limit).map(conversationView),
        total: list.length,
        unanswered: rows(state, 'agentConversations', salon.id).filter((c) => !c.answered).length,
        agent: { enabled: !agentGate(salon), planId: subNow.planId },
      });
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
    if (req.method === 'POST' && req.path === '/api/salon/cover') {
      requireRole(ctx, ['dono', 'gerente']);
      salon.coverDataUrl = validateCover(body.coverDataUrl);
      if (!salon.coverDataUrl) throw bad('Envie a foto de capa do salão.');
      salon.coverUpdatedAt = nowIso();
      salon.updatedAt = nowIso();
      return json(200, { salon: salonView(salon) });
    }
    if (req.method === 'DELETE' && req.path === '/api/salon/cover') {
      requireRole(ctx, ['dono', 'gerente']);
      salon.coverDataUrl = '';
      salon.coverUpdatedAt = null;
      salon.updatedAt = nowIso();
      return json(200, { salon: salonView(salon) });
    }
    if (req.method === 'PUT' && req.path === '/api/salon/theme') {
      requireRole(ctx, ['dono', 'gerente']);
      const theme = validateTheme(body.theme !== undefined ? body.theme : body, salon.theme);
      salon.theme = { paletteId: theme.paletteId, primary: theme.primary, accent: theme.accent, background: theme.background, text: theme.text };
      salon.updatedAt = nowIso();
      return json(200, { salon: salonView(salon), theme: salonTheme(salon), themePalettes: themePalettesView() });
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
      const share = salonShareData(req, salon);
      const shareText = share.shareText;
      return json(200, {
        salon: {
          name: salon.name, slug: salon.slug, whatsapp: salon.whatsapp || '',
          instagram: salon.instagram || '', address: salon.address || '',
          logoDataUrl: salon.logoDataUrl || '', coverDataUrl: salon.coverDataUrl || '',
          theme: salonTheme(salon),
        },
        publicUrl, qrSvg, shareText,
        cardImageUrl: share.cardImageUrl,
        share: {
          title: share.title, text: shareText, url: publicUrl,
          fileName: `cartao-${salon.slug}.png`, fileType: 'image/png',
          cardImageUrl: share.cardImageUrl,
        },
        whatsappShareUrl: `https://api.whatsapp.com/send?text=${encodeURIComponent(shareText)}`,
        subscription: subNow,
      }, { 'cache-control': 'no-store' });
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
      if (body.coverDataUrl !== undefined) {
        salon.coverDataUrl = validateCover(body.coverDataUrl);
        salon.coverUpdatedAt = salon.coverDataUrl ? nowIso() : null;
      }
      if (body.theme !== undefined) {
        const theme = validateTheme(body.theme, salon.theme);
        salon.theme = { paletteId: theme.paletteId, primary: theme.primary, accent: theme.accent, background: theme.background, text: theme.text };
      }
      if (body.hours !== undefined) salon.hours = normHours(body.hours, salon.hours);
      if (body.minAdvanceHours !== undefined) salon.minAdvanceHours = num(body.minAdvanceHours, 'minAdvanceHours', { min: 0, max: 720 });
      if (body.maxAdvanceDays !== undefined) salon.maxAdvanceDays = num(body.maxAdvanceDays, 'maxAdvanceDays', { min: 1, max: 365, integer: true });
      if (body.cancelHours !== undefined) salon.cancelHours = num(body.cancelHours, 'cancelHours', { min: 0, max: 720 });
      if (body.slotStepMin !== undefined) salon.slotStepMin = num(body.slotStepMin, 'slotStepMin', { min: 5, max: 240, integer: true });
      if (body.desiredDomain !== undefined) {
        const impl = ensureImplementation(salon);
        impl.domain.desiredDomain = normDomain(body.desiredDomain);
        impl.domain.updatedAt = nowIso();
      }
      salon.updatedAt = nowIso();
      return json(200, { salon: salonView(salon) });
    }
    if (req.method === 'POST' && seg[1] === 'products' && seg.length === 4 && seg[3] === 'stock') {
      requireRole(ctx, ['dono', 'gerente']);
      const product = findRow(state, 'products', salon.id, seg[2]);
      if (!product) throw notFound('Produto não encontrado.');
      if (body.stockQty !== undefined || body.stock !== undefined) {
        const v = body.stockQty !== undefined ? body.stockQty : body.stock;
        product.stockQty = v === null || v === '' ? null
          : num(v, 'stockQty', { min: 0, max: 1000000, integer: true });
      } else if (body.delta !== undefined) {
        const delta = num(body.delta, 'stockQty', { min: -1000000, max: 1000000, integer: true });
        product.stockQty = Math.max(0, (product.stockQty || 0) + delta);
      } else {
        throw bad('Informe o estoque ou o ajuste (delta) do produto.');
      }
      product.updatedAt = nowIso();
      return json(200, { product: productView(product) });
    }
    if (['services', 'professionals', 'clients', 'products'].includes(seg[1])) {
      return crudRoutes(state, ctx, req, seg[1]);
    }
    if (req.method === 'GET' && req.path === '/api/catalog') {
      const services = rows(state, 'services', salon.id).sort((a, b) => a.name.localeCompare(b.name));
      const products = rows(state, 'products', salon.id).sort((a, b) => a.name.localeCompare(b.name));
      return json(200, {
        services: services.map(serviceView), products: products.map(productView),
        catalog: { services: services.map(serviceView), products: products.map(productView) },
      });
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
      return json(200, { date, slots, dayHours: openingStatus(salon).weekly.find((x) => x.weekday === weekday(date)), openingStatus: openingStatus(salon) });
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
      return json(200, buildMessage(state, ctx, body, `${publicBaseUrl(req)}/agendar/${salon.slug}`));
    }
    /* ----- automação WhatsApp: fluxos/templates/filas, envio manual ----- */
    if (req.method === 'GET' && req.path === '/api/whatsapp/automation') {
      return json(200, whatsappAutomation(state, ctx, `${publicBaseUrl(req)}/agendar/${salon.slug}`));
    }
    if (seg[1] === 'whatsapp' && seg[2] === 'templates') {
      if (req.method === 'GET' && seg.length === 3) {
        return json(200, {
          templates: allWaTemplates(state, salon.id).map(templateView),
          placeholders: WA_PLACEHOLDERS.map((x) => `{${x}}`),
          autoSend: false, manualSendRequired: true,
        });
      }
      if (req.method === 'POST' && seg.length === 3) {
        requireRole(ctx, ['dono', 'gerente']);
        const type = String(body.type || '');
        if (!MSG_TYPES.includes(type)) throw bad('Tipo de mensagem inválido. Escolha um dos tipos da lista.');
        const template = {
          id: id('tpl'), salonId: salon.id, type,
          name: reqStr(body, 'name', 'o nome do template'),
          text: reqStr(body, 'text', 'o texto da mensagem', 1000),
          system: false, active: body.active === undefined ? true : bool(body.active, true),
          createdAt: nowIso(), updatedAt: nowIso(),
        };
        state.whatsappTemplates.push(template);
        return json(201, { template: templateView(template) });
      }
      const template = seg[3] ? findRow(state, 'whatsappTemplates', salon.id, seg[3]) : null;
      if (seg.length === 4 && !template) {
        if (WA_DEFAULT_TEMPLATES.some((t) => t.id === seg[3])) {
          throw bad('Template padrão não pode ser editado nem apagado. Crie um template seu a partir dele.');
        }
        throw notFound('Template não encontrado.');
      }
      if (req.method === 'PUT' && seg.length === 4) {
        requireRole(ctx, ['dono', 'gerente']);
        if (body.name !== undefined) template.name = reqStr(body, 'name', 'o nome do template');
        if (body.text !== undefined) template.text = reqStr(body, 'text', 'o texto da mensagem', 1000);
        if (body.type !== undefined) {
          if (!MSG_TYPES.includes(String(body.type))) throw bad('Tipo de mensagem inválido. Escolha um dos tipos da lista.');
          template.type = String(body.type);
        }
        if (body.active !== undefined) template.active = bool(body.active, true);
        template.updatedAt = nowIso();
        return json(200, { template: templateView(template) });
      }
      if (req.method === 'DELETE' && seg.length === 4) {
        requireRole(ctx, ['dono', 'gerente']);
        state.whatsappTemplates = state.whatsappTemplates.filter((t) => t.id !== template.id);
        return json(200, { ok: true });
      }
      throw notFound('Rota não encontrada.');
    }
    if (req.method === 'POST' && req.path === '/api/seed') {
      requireRole(ctx, ['dono']);
      return json(200, seedDemo(state, salon));
    }

    throw notFound('Rota não encontrada.');
  }

  /* ----- checkout InfinitePay (fora da transação: rede não segura o banco) ----- */
  // POST /api/checkout aceita:
  //   {}                                  -> próximo pagamento devido:
  //     pendente = ativação do plano escolhido; Empresarial/Enterprise
  //     ativo = manutenção; Básico ativo = erro (nada a pagar, sem expiração)
  //   { planId }                          -> pendente: ativação cheia do plano
  //     escolhido; ativo em plano menor: upgrade pela diferença
  //   { type: 'maintenance' }             -> manutenção de 30 dias
  //   { type: 'upgrade', planId }         -> upgrade pela diferença
  //   { type: 'activation', planId }      -> ativação (só pendente)
  // Valores exatos: ativação 10000/30000/60000, manutenção 9900/19700,
  // upgrade = diferença de ativação. Nunca cobra ativação de novo de quem
  // já está ativo no mesmo plano ou em plano maior.
  async function createCheckout(req, forced = {}) {
    const prepared = await store.transact((state) => {
      const ctx = requireAuth(state, req);
      requireRole(ctx, ['dono', 'gerente']);
      rateLimit(state, `checkout:${ctx.user.id}`, { max: 10, windowMs: 60 * 60 * 1000 });
      const salon = ctx.salon;
      const sub = normalizeSalonPlan(salon);
      const current = PLAN_BY_ID[sub.planId];
      const body = { ...(req.body || {}), ...forced };
      const rawType = body.type || body.kind || body.purpose || null;
      const typeIn = rawType ? String(rawType).toLowerCase() : null;
      if (typeIn && !['activation', 'maintenance', 'upgrade'].includes(typeIn)) {
        throw bad('Tipo de checkout inválido. Use activation, maintenance ou upgrade.');
      }
      const planIn = body.planId !== undefined || body.plan !== undefined || body.targetPlanId !== undefined
        ? planById(body.planId || body.plan || body.targetPlanId) : null;
      if ((body.planId !== undefined || body.plan !== undefined || body.targetPlanId !== undefined) && !planIn) {
        throw bad('Plano inválido. Escolha Básico, Empresarial ou Enterprise.');
      }
      let type; let target; let amountCents; let description;
      if (sub.status === 'pending') {
        if (typeIn === 'maintenance') {
          throw conflict('Ative o plano primeiro: a manutenção só existe depois da ativação.', 'activation_required');
        }
        // Antes de pagar, "upgrade" é só troca de escolha: ativação cheia
        // do plano de destino, sem cobrar diferença de quem não pagou nada.
        type = 'activation';
        target = planIn || current;
        amountCents = target.activationCents;
        description = `Salão Agenda — ativação do plano ${target.label}`;
        sub.planId = target.id;
        sub.chosenPlanId = target.id;
        salon.updatedAt = nowIso();
      } else if (typeIn === 'maintenance' || (!typeIn && !planIn && current.maintenanceCents)) {
        if (!current.maintenanceCents) {
          throw conflict('O plano Básico é pagamento único, sem mensalidade: não há manutenção a pagar.', 'maintenance_not_applicable');
        }
        if (planIn && planIn.id !== current.id) {
          throw bad('Manutenção é sempre do plano atual. Para mudar de plano, use o upgrade.');
        }
        type = 'maintenance';
        target = current;
        amountCents = current.maintenanceCents;
        description = `Salão Agenda — manutenção do plano ${current.label} (30 dias)`;
      } else if (planIn || typeIn === 'upgrade') {
        if (!planIn) throw bad('Informe o plano de destino do upgrade.');
        if (planIn.rank === current.rank) {
          throw conflict(
            current.maintenanceCents
              ? `Você já está no plano ${current.label}: a ativação não é cobrada de novo. Para continuar com agente/domínio/site/SEO, pague a manutenção de ${fmtBRL(current.maintenanceCents)}.`
              : `Você já está no plano ${current.label}, que é pagamento único sem expiração: não há nada a pagar de novo.`,
            'already_active',
          );
        }
        if (planIn.rank < current.rank) {
          throw conflict('Downgrade não é vendido pelo checkout. Fale com o suporte para mudar para um plano menor.', 'downgrade_not_available');
        }
        type = 'upgrade';
        target = planIn;
        amountCents = target.activationCents - current.activationCents;
        description = `Salão Agenda — upgrade ${current.label} para ${target.label} (diferença de ativação)`;
      } else {
        // Básico ativo e checkout sem destino: nada devido.
        throw conflict('Você já está no plano Básico, que é pagamento único sem mensalidade e sem expiração: não há nada a pagar. Para agente 24h e domínio, faça upgrade para o Empresarial.', 'already_active');
      }
      const order = {
        id: id('ord'),
        order_nsu: `SA-${nowMs().toString(36)}-${crypto.randomBytes(5).toString('hex')}`,
        salonId: salon.id, userId: ctx.user.id,
        type, plan: target.id, planId: target.id, toPlanId: target.id, targetPlanId: target.id,
        fromPlanId: sub.status === 'active' ? current.id : null,
        amountCents, status: 'pending',
        slug: null, transaction_nsu: null, checkoutUrl: null,
        previousPlanId: sub.status === 'active' ? current.id : null,
        previousStatus: sub.status,
        previousMaintenanceEndsAt: sub.maintenanceEndsAt || null,
        previousEndsAt: null, activatedEndsAt: null,
        createdAt: nowIso(), updatedAt: nowIso(), paidAt: null, refundedAt: null,
      };
      state.orders.push(order);
      return {
        order: { ...order }, description,
        customer: { name: ctx.user.name, email: ctx.user.email },
        salonName: salon.name,
      };
    });
    const { order } = prepared;
    const target = orderTargetPlan(order);
    const base = publicBaseUrl(req);
    let result;
    try {
      result = await infinitePay('/links', {
        handle: infinitePayHandle(),
        items: [{ description: prepared.description, price: order.amountCents, quantity: 1 }],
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
    return json(201, {
      checkoutUrl, order: saved.order, subscription: saved.subscription,
      plan: planView(target), plans: plansView(),
      checkout: {
        type: orderType(order), planId: target.id, amountCents: order.amountCents,
        amountLabel: fmtBRL(order.amountCents),
        rule: orderType(order) === 'upgrade' ? UPGRADE_RULE
          : orderType(order) === 'maintenance' ? MAINTENANCE_RULE
            : 'Ativação única do plano escolhido; Empresarial/Enterprise incluem os primeiros 30 dias de manutenção.',
      },
    });
  }

  // Confirma um pedido: webhook/retorno só avisam; aplica SOMENTE com
  // payment_check paid:true e amount E paid_amount exatos ao valor do
  // pedido. Idempotente: pedido já pago nunca aplica de novo (webhook
  // duplicado é inofensivo) e pedido estornado nunca reativa.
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
    const target = orderTargetPlan(order);
    const expected = Number(order.amountCents);
    if (order.status === 'paid') {
      return {
        paid: true, already: true, order: publicOrder(order),
        subscription: snapshot.subscription, plan: planView(target), plans: plansView(),
      };
    }
    if (order.status === 'refunded') {
      return {
        paid: false, refunded: true, order: publicOrder(order),
        subscription: snapshot.subscription, plan: planView(target), plans: plansView(),
      };
    }
    if (!order.transaction_nsu || !order.slug) {
      return {
        paid: false, reason: 'missing_transaction', order: publicOrder(order),
        subscription: snapshot.subscription, plan: planView(target), plans: plansView(),
      };
    }
    if (!Number.isInteger(expected) || expected <= 0) {
      return {
        paid: false, reason: 'invalid_order', order: publicOrder(order),
        subscription: snapshot.subscription, plan: planView(target), plans: plansView(),
      };
    }
    const { ok, data } = await infinitePay('/payment_check', {
      handle: infinitePayHandle(),
      order_nsu: order.order_nsu,
      transaction_nsu: order.transaction_nsu,
      slug: order.slug,
    });
    const amount = data.amount === undefined || data.amount === null ? null : Number(data.amount);
    const paidAmount = data.paid_amount === undefined || data.paid_amount === null ? null : Number(data.paid_amount);
    const confirmed = ok && data.success !== false && data.paid === true
      && amount === expected && paidAmount === expected;
    return store.transact((state) => {
      const o = state.orders.find((x) => x.order_nsu === orderNsu);
      const salon = state.salons.find((s) => s.id === o.salonId);
      if (o.status === 'paid') {
        return {
          paid: true, already: true, order: publicOrder(o),
          subscription: subscriptionStatus(salon), plan: planView(target), plans: plansView(),
        };
      }
      if (o.status === 'refunded') {
        return {
          paid: false, refunded: true, order: publicOrder(o),
          subscription: subscriptionStatus(salon), plan: planView(target), plans: plansView(),
        };
      }
      if (!confirmed) {
        if (data.paid === false) o.status = 'payment_not_confirmed';
        o.lastCheckAt = nowIso();
        o.updatedAt = nowIso();
        return {
          paid: false, reason: 'not_paid', order: publicOrder(o),
          subscription: subscriptionStatus(salon), plan: planView(target), plans: plansView(),
          check: { paid: data.paid === true, amount, paidAmount, expectedAmountCents: expected },
        };
      }
      const subscription = applyPaidOrder(salon, o, 'infinitepay');
      o.status = 'paid';
      o.paidAt = nowIso();
      o.captureMethod = data.capture_method || null;
      o.updatedAt = nowIso();
      return {
        paid: true, already: false, order: publicOrder(o), subscription,
        plan: planView(target), plans: plansView(),
      };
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
          refundSalon(state, salon, order);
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
    if (req.path === '/cartao-padrao.png' || req.path.startsWith('/agendar/')) {
      try {
        return await store.transact((state) => publicCardRoute(state, req));
      } catch (err) {
        console.error('[salao-agenda] erro no cartão público:', err && err.message ? err.message : err);
        return json(500, { error: 'internal', message: 'Algo deu errado por aqui. Aguarde um instante e tente de novo.' });
      }
    }
    if (!req.path.startsWith('/api/')) return json(404, { error: 'not_found', message: 'Rota não encontrada.' });
    try {
      if (req.method === 'POST' && req.path === '/api/checkout') return await createCheckout(req);
      if (req.method === 'POST' && req.path === '/api/checkout/maintenance') return await createCheckout(req, { type: 'maintenance' });
      if (req.method === 'POST' && req.path === '/api/checkout/upgrade') return await createCheckout(req, { type: 'upgrade' });
      if (req.method === 'POST' && req.path === '/api/webhooks/infinitepay') return await handleWebhook(req);
      if (req.method === 'POST' && req.path === '/api/checkout/confirm') {
        const salonId = await store.transact((state) => requireAuth(state, req).salon.id);
        const result = await confirmOrderFlow(String(req.body.order_nsu || '').slice(0, 120), {
          transaction_nsu: req.body.transaction_nsu || req.query.transaction_nsu,
          slug: req.body.slug || req.body.invoice_slug || req.query.slug || req.query.invoice_slug,
          salonId,
        });
        return json(200, result);
      }
      if (req.method === 'GET' && req.path === '/api/checkout/status') {
        // Retorno do checkout: status mínimo pelo order_nsu (unguessável);
        // com transaction/slug na URL, confirma de verdade no payment_check.
        const result = await confirmOrderFlow(String(req.query.order_nsu || '').slice(0, 120), {
          transaction_nsu: req.query.transaction_nsu,
          slug: req.query.slug || req.query.invoice_slug,
        });
        return json(200, result);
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

module.exports = {
  createApp, HttpError, slugify, ROLES, STATUSES, PLAN, PLANS, planById, planView,
  UPGRADE_RULE, MAINTENANCE_RULE, validateLogo, validateCover, validateTheme,
  contrastRatio, THEME_PALETTES, DEFAULT_THEME, COVER_MAX_BYTES,
};
