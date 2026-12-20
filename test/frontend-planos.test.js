'use strict';
/* Testes estáticos do frontend: menu hambúrguer, planos, textos e gating.
   Não sobem servidor nem dependem da API nova já estar no ar — o frontend
   precisa ser tolerante a campos ausentes enquanto o backend evolui. */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const read = (rel) => fs.readFileSync(path.join(__dirname, '..', rel), 'utf8');
const app = read('public/app.js');
const css = read('public/styles.css');
const html = read('public/index.html');

test('menu hambúrguer: abre/fecha com overlay, Esc, clique fora e troca de aba', () => {
  // Botão com estado acessível e ligação com a gaveta.
  assert.match(app, /id="menu-toggle"/);
  assert.match(app, /aria-expanded="false"/);
  assert.match(app, /aria-controls="app-drawer"/);
  assert.match(app, /id="app-drawer"/);
  assert.match(app, /data-action="menu-overlay"/);
  assert.match(app, /data-action="menu-close"/);
  // aria-expanded acompanha abrir/fechar.
  assert.match(app, /toggle\.setAttribute\("aria-expanded", String\(state\.menuOpen\)\)/);
  // Esc fecha o menu antes do modal.
  assert.match(app, /ev\.key === "Escape"\) \{\s*\n\s*if \(state\.menuOpen\) \{ closeMenu\(\); return; \}/);
  // Clique fora da gaveta e do botão fecha.
  assert.match(app, /!drawer\.contains\(ev\.target\) && toggle && !toggle\.contains\(ev\.target\)/);
  // Trocar de aba fecha o menu.
  assert.match(app, /action === "tab"\) \{ closeMenu\(\{ returnFocus: false \}\)/);
  // Foco: entra na gaveta ao abrir, volta ao botão ao fechar, Tab circula.
  assert.match(app, /drawer\.querySelector\("\[data-action='menu-close'\]"\)/);
  assert.match(app, /lastMenuTrigger\.focus\(\)/);
  assert.match(app, /ev\.key === "Tab" && state\.menuOpen/);
  // Gaveta fora do foco quando fechada.
  assert.match(app, /drawer\.inert = !state\.menuOpen/);
  assert.match(app, /aria-hidden="true" inert/);
});

test('menu não trava a rolagem nem esconde o conteúdo', () => {
  assert.doesNotMatch(css, /body\.menu-open\{[^}]*overflow:\s*hidden/);
  assert.match(css, /body\.menu-open\{overflow:auto\}/);
  assert.doesNotMatch(app, /document\.body\.style\.overflow/);
  // Gaveta sobreposta (fixed + transform), não coluna fixa empurrando a página.
  assert.match(css, /\.side\.drawer\{[^}]*position:fixed/);
  assert.match(css, /\.side\.drawer\{[^}]*transform:translateX\(-106%\)/);
  assert.match(css, /\.side\.drawer\.open\{transform:translateX\(0\)/);
  // Sem o bug antigo: lateral escondida no celular e barra inferior rolando escondida.
  assert.doesNotMatch(css, /\.side\{display:none\}/);
  assert.doesNotMatch(css, /\.bottom-nav\{[^}]*overflow-x:auto/);
  // Overlay translúcido: o conteúdo continua visível ao lado da gaveta.
  assert.match(css, /\.menu-overlay\{[^}]*background:rgba\(43,20,34,\.42\)/);
});

test('planos: preços de referência Básico/Empresarial/Enterprise', () => {
  assert.match(app, /id: "basico"[\s\S]*?activationCents: 10000, maintenanceCents: 0/);
  assert.match(app, /id: "empresarial"[\s\S]*?activationCents: 30000, maintenanceCents: 9900/);
  assert.match(app, /id: "enterprise"[\s\S]*?activationCents: 60000, maintenanceCents: 19700/);
  for (const text of [
    'Básico R$ 100,00 uma única vez',
    'Empresarial R$ 300,00 de ativação + R$ 99,00/mês',
    'Enterprise R$ 600,00 de ativação + R$ 197,00/mês',
    'Sem mensalidade',
    'de manutenção',
  ]) assert.ok(app.includes(text), `texto ausente: ${text}`);
  // Nada de preço antigo de 30 dias na interface.
  assert.doesNotMatch(app, /30 dias de agenda|por 30 dias|R\$ 100,00\/30/);
  assert.doesNotMatch(html, /30 dias/);
});

test('planos: API manda quando responde, frontend tolera ausência', () => {
  assert.match(app, /api\("\/api\/plan"/);
  assert.match(app, /Array\.isArray\(data\.plans\)/);
  assert.match(app, /function normalizePlan\(raw\)/);
  assert.match(app, /catch \(e\) \{ \/\* mantém os valores de referência \*\//);
  // Campos alternativos aceitos na assinatura.
  for (const field of ['planId', 'maintenanceEndsAt', 'features', 'deployment']) {
    assert.ok(app.includes(field), `campo não tratado: ${field}`);
  }
});

test('vendas: comparação dos 3 planos e botões levam ao cadastro com plano e logo', () => {
  assert.match(app, /function planComparisonHtml\(\)/);
  assert.match(app, /Comparação de recursos entre os planos Básico, Empresarial e Enterprise/);
  assert.match(app, /"Ativar " \+ plan\.name/);
  assert.match(app, /data-action="plan-select"/);
  assert.match(app, /selectSalesPlan\(el\.dataset\.plan, true\)/);
  // Cadastro carrega o plano escolhido e a logo.
  assert.match(app, /name="planId" id="reg-plan"/);
  assert.match(app, /planId: d\.planId \|\| salesDraft\.planId/);
  assert.match(app, /id="sales-logo"/);
  assert.match(app, /logoDataUrl: salesDraft\.logoDataUrl/);
  // Checkout recebe planId.
  assert.match(app, /const body = \{ planId: chosen \}/);
  assert.match(app, /if \(type\) body\.type = type/);
  // Renovar é maintenance e upgrade paga a diferença (não recobra ativação).
  assert.match(app, /data-type="maintenance"/);
  assert.match(app, /data-type="upgrade"/);
  assert.match(app, /Upgrade paga só a diferença de ativação/);
});

test('painel de planos: atual, manutenção, alertas, renovar/upgrade, recursos, implantação e cartão', () => {
  for (const text of [
    'Plano atual', 'Manutenção vencida', 'Manutenção vence em', 'Renovar manutenção',
    'Fazer upgrade para', 'Recursos do seu plano', 'Liberado', 'Bloqueado',
    'Implantação: domínio, site e SEO', 'Domínio próprio', 'Site do salão', 'SEO no Google',
    'Não incluído no seu plano', 'Em implantação', 'Histórico de pagamentos',
  ]) assert.ok(app.includes(text), `texto ausente no painel: ${text}`);
  assert.match(app, /cardSectionHtml\(\)/);
  assert.match(app, /data-action="checkout-plan"/);
});

test('gating: agente 24h e conversas só nos planos superiores', () => {
  assert.match(app, /key: "agente_24h"[\s\S]*?minRank: 2/);
  assert.match(app, /key: "conversas"[\s\S]*?minRank: 2/);
  assert.match(app, /key: "dominio"[\s\S]*?minRank: 2/);
  assert.match(app, /key: "site"[\s\S]*?minRank: 3/);
  assert.match(app, /key: "seo"[\s\S]*?minRank: 3/);
  assert.match(app, /function featureEnabled\(key, sub\)/);
  // Público: sem confirmação de plano superior, não promete agente.
  assert.match(app, /return false; \/\/ sem confirmação de plano superior, não promete agente/);
  assert.match(app, /PLAN_ORDER\[planId\] >= 2/);
  // Painel de conversas bloqueado no Básico com caminho de upgrade.
  assert.match(app, /Agente 24h é dos planos superiores/);
  assert.match(app, /if \(!featureEnabled\("agente_24h"\)\)/);
});

test('catálogo completo de serviços e produtos no painel e no público', () => {
  assert.match(app, /api\("\/api\/products"\)/);
  assert.match(app, /method: "POST", body: payload \}\);\s*\n\s*closeModal\(\); toast\("Produto salvo!"/);
  assert.match(app, /api\("\/api\/products\/" \+ p\.id, \{ method: "PUT"/);
  assert.match(app, /api\("\/api\/products\/" \+ p\.id, \{ method: "DELETE" \}\)/);
  for (const text of ['Catálogo', 'Novo produto', 'Novo serviço', 'Produtos', 'Sem estoque', 'Reservar no WhatsApp']) {
    assert.ok(app.includes(text), `catálogo sem: ${text}`);
  }
  assert.match(app, /products: pickList\(data\.products/);
  assert.match(app, /function publicProductsHtml\(\)/);
});

test('automação de WhatsApp organizada e sem envio automático', () => {
  for (const text of [
    'Automação de WhatsApp', 'Fluxos prontos', 'Lembretes próximos', 'Gerador de mensagens',
    'Sem envio automático', 'Nada é automático sem você ver', 'Prévia (pode editar antes de enviar)',
  ]) assert.ok(app.includes(text), `automação sem: ${text}`);
  assert.doesNotMatch(app, /enviar automaticamente|envio automático ativado/i);
});

test('chat do agente: sugestões, API pública, fallback honesto e conversas sem resposta', () => {
  assert.match(app, /Pergunte ao salão/);
  assert.match(app, /Atendimento 24h/);
  assert.match(app, /data-action="agent-suggestion"/);
  assert.match(app, /Quais serviços vocês têm\?/);
  assert.match(app, /data\.agent\.endpoint/);
  assert.match(app, /"\/api\/public\/" \+ encodeURIComponent\(slug\) \+ "\/agent"/);
  assert.match(app, /const body = \{ message \}/);
  assert.match(app, /Não consegui responder agora — o atendimento automático está indisponível/);
  assert.match(app, /\/api\/agent\/conversations/);
  for (const text of ['Perguntas sem resposta', 'Todas as conversas', 'Responder no WhatsApp']) {
    assert.ok(app.includes(text), `conversas sem: ${text}`);
  }
});

test('interface profissional: fonte do sistema, sem CDN, responsiva', () => {
  assert.match(css, /--sans:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto/);
  assert.doesNotMatch(css + html, /https?:\/\/[^"')\s]*(fonts|cdn|unpkg|jsdelivr)/i);
  assert.doesNotMatch(html, /<link[^>]+href="https?:/);
  assert.doesNotMatch(html, /<script[^>]+src="https?:/);
  assert.match(css, /@media\(max-width:560px\)/);
  assert.match(css, /@media\(min-width:900px\)/);
  assert.match(css, /prefers-reduced-motion/);
  assert.match(html, /Básico R\$ 100 único; Empresarial R\$ 300 \+ R\$ 99\/mês; Enterprise R\$ 600 \+ R\$ 197\/mês/);
});
