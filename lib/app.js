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
      'Agenda online com link público e cartão com QR Code',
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
