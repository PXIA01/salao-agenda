# Salão Agenda — app pago de agendamento para salões

Página de vendas pública com **3 planos** → cadastro do salão (dados, logo,
foto de capa, cores da marca, plano escolhido e domínio desejado, se houver) → checkout InfinitePay
da ativação → painel com agenda sem conflito, link público de agendamento,
link da agenda em formato de cartão (prévia OG/Twitter por salão + PNG com QR Code), catálogo completo de serviços e produtos,
financeiro com comissão, automação de WhatsApp (templates e filas, envio
sempre manual), dashboard e — nos planos superiores — agente público 24h e
acompanhamento de implantação de domínio/site/SEO. Backend Node sem framework; dependências `pg` e `qrcode-generator` (QR local, sem rede). Interface com camada **React + Vite** em `src/` (`main.jsx`/`App.jsx` montam a lógica preservada em `legacy-app.js`), build em `dist/` com `/app.js` e `/styles.css` estáveis para o link público e prévias OG.

> Este README descreve o código desta pasta. Publicação e compra real de
> teste dos planos novos ainda precisam ser feitas e confirmadas no site
> real antes de vender qualquer plano como "provado em produção".

## Planos

| Plano | Ativação | Manutenção | Inclui | Não inclui |
|---|---|---|---|---|
| **Básico** (`basico`) | **R$ 100,00 único** | **Sem mensalidade e sem expiração** | Agenda online com link público em formato de cartão e QR Code; identidade visual (logo, foto de capa e cores); catálogo completo (serviços + produtos com preço e estoque); automação de WhatsApp (templates, confirmações e lembretes, envio manual) | Domínio próprio, agente 24h, site oficial e SEO |
| **Empresarial** (`empresarial`) | R$ 300,00 | R$ 99,00 a cada 30 dias (primeiros 30 dias incluídos na ativação) | Tudo do Básico + domínio próprio (implantação acompanhada pelo status no painel) + agente público 24h no link do salão, com conversas registradas | Site oficial e SEO |
| **Enterprise** (`enterprise`) | R$ 600,00 | R$ 197,00 a cada 30 dias (primeiros 30 dias incluídos na ativação) | Tudo do Empresarial + site oficial + SEO (presença no Google acompanhada pelo status no painel) | — |

Nenhum plano tem renovação automática e nenhum plano "expira"
(`planEndsAt`/`daysLeft` são sempre `null`): o Básico é pagamento único e,
nos planos superiores, só a manutenção tem vencimento (ver regras abaixo).
A API expõe os planos em `GET /api/plan` (e `/api/plans`): `plans[]` é a
fonte completa; `plan`/`priceCents`/`priceLabel` no topo são o Básico, para
compatibilidade com o frontend antigo.

### Manutenção (Empresarial e Enterprise)

- **Primeiros 30 dias incluídos**: a ativação e o upgrade incluem os
  primeiros 30 dias de manutenção do plano de destino, sem cobrança
  duplicada. O vencimento resultante é o **maior** entre a manutenção já
  paga e vigente e "agora + 30 dias" — manutenção pré-paga longa nunca
  encurta nem é cobrada de novo.
- Depois disso, cada checkout de manutenção (R$ 99,00 ou R$ 197,00, conforme
  o plano) **soma 30 dias** ao vencimento atual — ou a partir de agora, se
  já venceu. É sempre um pagamento manual novo; nada é debitado sozinho.
- O painel/API avisam quando faltam **7 dias ou menos**
  (`maintenance_expiring`) e quando venceu (`maintenance_expired`, com a
  próxima ação e o valor).
- **Manutenção vencida não bloqueia a agenda**: agenda, catálogo e WhatsApp
  do Básico continuam funcionando e o link público segue agendando; só
  agente 24h, domínio, site e SEO pausam
  (`paused_maintenance_expired`) até a manutenção ser paga de novo. Nenhum
  dado é apagado.
- No Básico não existe manutenção: `POST /api/checkout` vazio ou do mesmo
  plano responde 409 `already_active` e `{type:"maintenance"}` responde
  409 `maintenance_not_applicable`. Não há "renovação" do Básico.

### Upgrade

- Upgrade paga **só a diferença de ativação** entre o plano atual e o de
  destino: Básico → Empresarial = **R$ 200,00**; Básico → Enterprise =
  **R$ 500,00**; Empresarial → Enterprise = **R$ 300,00**. A ativação nunca
  é cobrada de novo de quem já está ativo no mesmo plano ou em plano maior.
- O upgrade inclui os primeiros 30 dias de manutenção do novo plano, sem
  encurtar manutenção já paga e vigente (regra acima). A manutenção
  seguinte já é a do plano novo.
- **Downgrade não é vendido pelo checkout** (409
  `downgrade_not_available`); mudança para plano menor é manual, com o
  suporte.
- Antes de pagar a ativação, "trocar de plano" é só escolher outro: paga-se
  a **ativação cheia** do plano escolhido, sem diferença.

### Checkout, confirmação e estorno

- Salão novo nasce **pendente** no plano escolhido: pode completar
  dados/logo/capa/cores/implantação e pagar; agenda, catálogo, clientes, financeiro e
  link público só liberam com a ativação confirmada (mutações retornam 402
  `payment_required` e o link público pausa com mensagem elegante e botão
  de WhatsApp). Depois de ativo, nada bloqueia a agenda básica.
- `POST /api/checkout` aceita `{}` (próximo pagamento devido: ativação se
  pendente, manutenção se Empresarial/Enterprise ativo), `{planId}`
  (ativação cheia se pendente; upgrade pela diferença se ativo em plano
  menor), `{type:"maintenance"}`, `{type:"upgrade", planId}` e
  `{type:"activation", planId}`; há também os atalhos
  `POST /api/checkout/maintenance` e `POST /api/checkout/upgrade`. O pedido
  é persistido (`order_nsu`, tipo, plano de origem/destino e valor exato em
  centavos) antes de gerar o link InfinitePay.
- Webhook e retorno **só avisam**: a ativação/manutenção/upgrade só é
  aplicado depois de confirmar no `payment_check` da InfinitePay com
  `paid:true` e **`amount` E `paid_amount` exatos** ao valor do pedido.
  Valor divergente ou campo ausente não ativa nada.
- **Idempotência**: webhook duplicado, retorno recarregado ou confirmação
  repetida retornam `already:true` e não reaplicam o pedido (não duplicam
  dias de manutenção nem mudam a assinatura). Pedido estornado nunca
  reativa.
- **Estorno/chargeback** revoga só o efeito daquele pedido: manutenção
  retira exatamente os 30 dias que aquele pagamento acrescentou; upgrade
  volta ao plano anterior (Básico volta a ativo, sem manutenção); ativação
  volta a pendente e o link público pausa. Se outro pagamento já sustenta o
  plano atual, o pedido é marcado `refundRequiresReview` para conferência
  manual em vez de derrubar o acesso sozinho.
- Se a InfinitePay estiver fora do ar, o checkout responde 502
  `checkout_unavailable`, o pedido fica marcado `checkout_error` e nada é
  ativado.
- **Migração**: salão criado antes dos planos (sem `subscription`), conta do
  modelo antigo de R$ 100/30 dias (`agenda-30`, inclusive já vencida) e
  pedido antigo de R$ 100 ainda pendente viram **Básico ativo sem
  expiração** ao confirmar — ninguém perde o que já pagou nem a agenda
  pausa.

## Recursos e limites honestos

### Catálogo completo (todos os planos)

Serviços (nome, categoria, descrição, foto, duração, preço, profissionais
que executam) e produtos (nome, categoria, descrição, SKU, preço, foto e
estoque opcional: sem estoque informado = sem controle, `inStock` sempre
verdadeiro; com estoque, ajuste absoluto ou por `delta` e `inStock` reflete
o saldo). Fotos de logo/serviço/produto: PNG, JPG ou WebP de até 300 KB,
com magic bytes conferidos, guardadas como data URL no estado. O catálogo
aparece no painel (`GET /api/catalog`) e no público
(`GET /api/public/:slug` e `/api/public/:slug/catalog`), sempre isolado por
salão; DELETE é soft (`active=false`). **Produto não é loja**: não há
carrinho nem checkout de produto para a cliente — o agendamento online é de
serviço, e a venda do produto continua fora do app.

### Identidade visual: foto de capa e cores (todos os planos)

No cadastro, na tela de ativação pendente e em **Configurações >
Identidade visual**, o salão define logo, **foto de capa** (PNG/JPG/WebP,
recorte central 16:9 até 1600×900 e compressão no navegador, no máximo
600 KB com magic bytes conferidos, prévia/trocar/remover) e **cores**:
6 paletas prontas (Ameixa & dourado, Rosa suave, Preto & dourado, Verde
spa, Azul sereno, Terracota) ou cores personalizadas — principal,
destaque, fundo e texto — com seletor de cor + código hex validado,
prévia ao vivo do link e botão de restaurar o padrão. O servidor recusa
cor inválida e contraste insuficiente (texto sobre fundo ≥ 4,5:1;
principal/destaque sobre fundo ≥ 3:1, WCAG) e calcula a cor legível
sobre principal/destaque (`onPrimary`/`onAccent`). Capa e cores valem no
hero do link público (com sobreposição legível), catálogo, agente 24h e
cartão compartilhável (prévia e PNG); o painel mantém a identidade
padrão. Só dono/gerente altera; tudo isolado por salão e exposto em
`salon.coverDataUrl`/`salon.theme` (público, catálogo e cartão incluídos).

### Link da agenda em formato de cartão (todos os salões)

No painel (Início, Planos e Configurações), o botão principal **Enviar
cartão da agenda** gera o PNG atualizado (1080×1350, capa/logo/cores/QR/
link) e usa o compartilhamento do aparelho com arquivo + texto quando
suportado. Sem suporte a arquivo, o fallback baixa o PNG, copia o texto do
convite e explica o passo manual no WhatsApp; também há baixar PNG, copiar
texto/link e abrir WhatsApp só com texto. **Nada é enviado
automaticamente**: a gestora escolhe a conversa e confirma.

Ao colar `/agendar/:slug` no WhatsApp/redes, o servidor entrega HTML com
meta Open Graph/Twitter do próprio salão (nome, descrição, link canônico)
e imagem `GET /agendar/:slug/cartao.png` (1200×630, PNG gerado em
`lib/card-image.js` sem dependência pesada, com nome, cores, QR e
capa/logo quando estão em PNG; capa/logo JPEG/WebP entram no PNG do
painel, e na prévia o cartão usa as cores do salão). A URL da imagem leva
`?v=<hash da identidade>` e as respostas vão com `cache-control: no-store`,
para edição de nome/capa/logo/cores gerar prévia nova. Slug inválido
responde 404 com a SPA e cartão padrão (`/cartao-padrao.png`); usuário
continua recebendo a mesma página de agendamento. Limite honesto: o
WhatsApp pode guardar a prévia antiga de um link já colado antes; colar o
link de novo (ou enviar o PNG pelo botão) mostra o cartão atual.

### Horários de funcionamento e da equipe

Em **Configurações > Horários de funcionamento**, cada dia tem um
interruptor claro: **ligado = Aberto, desligado = Fechado**. Ao fechar, os
campos de abertura/fechamento/intervalo são desabilitados e o resumo muda
na hora. Há presets (padrão seg–sex 9h–18h e sáb 9h–14h, sem intervalo,
todos os dias e fechar fim de semana), copiar um dia para segunda–sexta
ou para todos, intervalo de almoço opcional por dia e botão **Salvar
horários** na própria seção. O servidor valida abertura, fechamento e
intervalo com mensagens em português e preserva o horário anterior se algo
estiver inválido. Profissional pode **usar os horários do salão**
(`hours:null`) ou ter horário próprio/folga semanal; folgas pontuais
continuam em bloqueios da agenda. O link público mostra **Aberto agora**,
**Em intervalo**, **Abre hoje às…** ou **Fechado**, a grade da semana e usa
os horários salvos para gerar os slots (`salon.openingStatus` e
`dayHours` na disponibilidade).

### Automação de WhatsApp (todos os planos, envio manual)

Fluxos organizados com fila e texto pronto: **confirmação** (agendamento
criado e não confirmado, próximos 7 dias), **lembrete** (horário nas
próximas 48 horas), **remarcação** (manual), **aniversário** (aniversário
da cliente hoje) e **retorno** (sem visita há 45 dias ou mais). Templates
padrão + personalizados do salão, com placeholders `{cliente}`, `{salao}`,
`{servico}`, `{profissional}`, `{data}`, `{hora}` e `{link}`. Cada item
traz o texto revisável e o link `wa.me` pronto, com `autoSend:false` e
`manualSendRequired:true`: **nenhuma mensagem é enviada automaticamente**
(não há API do WhatsApp Business nem envio agendado) — quem envia é uma
pessoa da equipe, com um toque. Consultar a automação não envia nem
registra nada; gerar uma mensagem registra o log no painel.

### Agente público 24h (Empresarial e Enterprise, manutenção ativa)

Chat no link público do salão (`POST /api/public/:slug/agent/chat`),
**determinístico e sem IA generativa/LLM externa**: responde só com dados
reais cadastrados do salão — serviços e preços, produtos e estoque,
profissionais, horários de funcionamento, endereço/contato e horários
livres de verdade — e cria agendamento real quando recebe os dados
estruturados de reserva (horário ocupado retorna conflito, sem duplicar).
O que não está cadastrado **não é inventado**: a resposta diz que não sabe
(`answered:false`) e a pergunta fica registrada como sem-resposta para a
equipe ver no painel (`GET /api/agent/status`, `/api/agent/conversations`,
`/api/agent/unanswered`), junto com o histórico de conversas. Gating claro
fora do plano: pendente = 402 `activation_pending`, Básico = 403
`plan_upgrade_required` (com as opções de upgrade), manutenção vencida =
402 `maintenance_expired`. "24h" significa o endpoint público respondendo
enquanto o site estiver no ar — não é atendente humano nem responde além
do que está cadastrado. Há rate limit por IP+salão.

### Domínio, site e SEO: status de implantação (sem comprar nada)

Domínio próprio (Empresarial/Enterprise), site oficial e SEO (Enterprise)
são acompanhados por **status de implantação** no painel
(`GET/PUT /api/implementation`, `/domain`, `/site`, `/seo`; escrita só
dono/gerente). O painel **não compra domínio, não configura DNS, não
publica site e não executa SEO automaticamente**
(`purchasePerformed:false` em toda resposta): ele guarda o domínio
desejado (pode ser informado já no cadastro, inclusive no Básico, para um
upgrade futuro), o domínio/site finais quando existirem, notas e o status
de cada item. Status possíveis: `not_included` (fora do plano),
`pending_activation` (aguardando ativação), `not_started`,
`pending_setup` (aguardando implantação), `in_progress`,
`awaiting_client`, `active`, `completed`, `paused` e
`paused_maintenance_expired` (manutenção vencida). Um item só aparece como
habilitado (`enabled:true`) quando está incluído no plano, com manutenção
ativa e status `active`/`completed` — ou seja, só depois da implantação
real feita fora do painel. Domínio e URL do site são validados no servidor.

### Outros limites

- **Estado em JSONB único** no Postgres: simples e transacional, ótimo para
  um salão ou poucos; não é arquitetura para milhares de salões com escrita
  pesada simultânea (cada requisição trava a linha do estado).
- **Planos gratuitos têm teto**: Neon Free e Netlify Free têm limites de
  compute/banda/execuções; uso intenso pode pausar ou pedir upgrade de
  hospedagem.
- **Sem e-mail de recuperação de senha**: recuperação é por código de uso
  único guardado pela pessoa (8 códigos no cadastro).
- **Pagamento online é só dos planos do salão** (ativação/manutenção/
  upgrade via InfinitePay, sem chave de API). O financeiro do salão
  continua registrando sinal/pagamento das clientes feitos fora do app
  (Pix, dinheiro, cartão na maquininha).
- Backup é responsabilidade do dono da conta Neon (o plano free tem
  retenção curta de point-in-time restore).

## Rodar local

```bash
npm install
npm start          # http://localhost:3000  (API em /api/health)
npm test           # node --test (agenda, auth, planos, pago, frontend...)
```

Sem `DATABASE_URL`, os dados ficam em arquivo local (`data.json`, ou o
caminho em `DATA_FILE`). Com `DATABASE_URL`, usa Postgres (Neon): o estado
inteiro vive numa linha JSONB da tabela `salao_agenda_state`, e cada
requisição roda em transação com `SELECT ... FOR UPDATE`, então instâncias
simultâneas da Netlify Function não perdem escrita uma da outra.

## Variáveis de ambiente

| Variável | Obrigatória | Padrão / uso |
|---|---|---|
| `DATABASE_URL` | **Sim, em produção** | Connection string do Neon (com pooling, host com `-pooler`). Sem ela, o servidor local usa arquivo. Cole só no painel da Netlify — nunca em chat, print ou commit. A string é sanitizada no servidor (prefixo `DATABASE_URL=`, aspas e `channel_binding` são removidos), mas cole limpa mesmo assim |
| `DATA_FILE` | Não | Caminho do arquivo de dados local quando não há `DATABASE_URL` (padrão: `data.json` na pasta atual) |
| `PORT` | Não | Porta do servidor local (`npm start`); padrão `3000`. Não usada na Netlify |
| `PUBLIC_URL` | Recomendada | Base pública dos links de retorno/webhook do checkout, do cartão e do agente (ex.: `https://arante-softwere-salao-agenda.netlify.app`). Em produção esse já é o padrão no código; cadastre para deixar explícito e troque ao usar domínio próprio |
| `INFINITEPAY_HANDLE` | Recomendada | Handle InfinitePay que recebe os checkouts; padrão `arantedev` no código, cadastre para deixar explícito. O checkout não usa chave de API |
| `INFINITEPAY_API_BASE` | Não | Base da API de checkout; padrão `https://api.checkout.infinitepay.io`. Só trocar para teste/mock |
| `TZ_NAME` | Não | Fuso de "hoje", antecedências e filas; padrão `America/Boa_Vista` |
| `NODE_ENV` | Recomendada | `production` em produção (liga cookie `Secure` e o `PUBLIC_URL` padrão) |
| `COOKIE_SECURE` | Não | `1` força cookie de sessão `Secure` mesmo sem `NODE_ENV=production` |
| `ALLOWED_ORIGINS` | Não | Origens extras permitidas nas mutações autenticadas (CSRF), separadas por vírgula — ex.: domínio próprio do painel, se diferente da origem do site |
| `NETLIFY` | — | Definida pela própria Netlify (`true`); não cadastrar manualmente. Só entra no fallback do `PUBLIC_URL` |

## Publicar grátis (Netlify + Neon, sem cartão)

1. **Neon** (neon.tech): crie conta gratuita, um projeto Postgres e copie a
   *connection string* (com pooling, a que tem `-pooler` no host).
2. **Netlify** (netlify.com): crie um site a partir deste repositório/pasta
   (ou da pasta `upload/`, que espelha o projeto sem `node_modules` nem
   dados). O `netlify.toml` já define build (copia `public/` para `dist/`),
   Functions e os redirects `/api/*` + fallback da SPA.
3. Em **Site settings → Environment variables**, cadastre as variáveis da
   tabela acima (no mínimo `DATABASE_URL`; recomendadas `NODE_ENV`,
   `PUBLIC_URL` e `INFINITEPAY_HANDLE`).
4. Faça o deploy e confira `https://SEU-SITE.netlify.app/api/health` —
   precisa responder `{"ok":true,"database":"ok"}`. Se responder 503
   `database_unavailable`, a `DATABASE_URL` está errada/ausente: recopiar do
   Neon (com pooling), salvar nos 4 contextos e fazer novo deploy.
5. A raiz `/` é a página de vendas com os 3 planos: a cliente cadastra o
   salão no plano escolhido, paga a ativação no checkout InfinitePay e
   volta com a agenda ativa. A página pública de agendamento fica em
   `https://SEU-SITE.netlify.app/agendar/<slug-do-salao>`.
6. Antes de vender, faça a **compra real de teste** de cada plano que for
   anunciar e confirme ativação automática, cartão/QR e link público no
   site real — teste interno e deploy publicado não são prova.

Nenhum plano pago de hospedagem nem cartão é necessário para começar:
Netlify Free + Neon Free bastam (limites acima).

## API (resumo)

Sessão em cookie `HttpOnly` (`salao_session`). Mutações autenticadas exigem
`Content-Type: application/json` e `Origin` da mesma origem (ou listada em
`ALLOWED_ORIGINS`). Erros: `{ error, message }` com código estável
(`slot_taken`, `closed`, `blocked`, `too_soon`, `rate_limited`,
`payment_required`, `already_active`, `maintenance_not_applicable`,
`downgrade_not_available`, `plan_upgrade_required`,
`maintenance_expired`...), sempre com mensagem em português claro para a
tela. Valores em centavos (`priceCents` etc.), horários do dia em minutos
(`startMin`, 600 = 10:00), datas `AAAA-MM-DD`.

| Rota | Quem | O quê |
|---|---|---|
| `GET /api/health` | público | ping real no banco; 503 se cair |
| `GET /api/plan` · `GET /api/plans` | público | `plans[]` completo (ativação/manutenção/recursos), regras de manutenção e upgrade; topo = Básico p/ compatibilidade |
| `POST /api/auth/register` | público | cria salão + dono (`planId` opcional, padrão Básico; `desiredDomain`, logo, `coverDataUrl` e `theme` opcionais), nasce pendente, retorna 8 códigos de recuperação |
| `POST /api/auth/login` · `logout` · `GET /api/me` | — | sessão; `/api/me` traz salão, assinatura e planos |
| `POST /api/auth/recovery/reset` · `regenerate` | público / logado | código de uso único; reset derruba sessões |
| `POST /api/invites` · `POST /api/auth/accept-invite` | dono/gerente | perfis dono, gerente, profissional, recepcao (gerente não convida dono) |
| `GET/PUT /api/salon` | todos / dono+gerente | nome, slug, endereço, WhatsApp, Instagram, logo, capa, tema/cores, horários por dia (0=domingo), antecedências, passo da grade, domínio desejado |
| CRUD `/api/services` `/api/professionals` `/api/clients` `/api/products` | leitura todos; escrita dono/gerente (clientes também recepção) | DELETE é soft; serviço/produto com descrição e foto; produto com estoque opcional; cliente traz `stats` |
| `POST /api/products/:id/stock` | dono/gerente | define estoque ou ajusta por `delta` |
| `GET /api/catalog` | equipe | catálogo completo do painel (serviços + produtos) |
| `GET/POST/PUT/DELETE /api/appointments` + `/:id/status` + `/:id/reschedule` | equipe (profissional só a própria agenda) | conflito por duração/horário/intervalo/bloqueio; `fitIn` = encaixe (ignora conflito, não horário fechado) |
| `GET/POST/DELETE /api/blocks` | equipe | bloqueio por profissional ou salão inteiro (`professionalId: null`) |
| `GET /api/availability?serviceId&professionalId&date` | equipe | `professionalId` vazio/`any` = todos que executam |
| `GET /api/public/:slug` (+`/catalog`, `/availability`, `POST .../book`) | público | sem dados internos; catálogo público; honeypot `website`, rate limit IP+telefone, antecedência mínima/máxima; pendente = pausado |
| `POST /api/public/:slug/agent/chat` | público (Empresarial/Enterprise c/ manutenção ativa) | agente 24h determinístico; gating 402/403 fora do plano; registra conversa/sem-resposta |
| `POST/GET /api/payments`, `GET /api/finance/summary`, `GET /api/finance/export.csv` | dono/gerente; profissional só o próprio; recepção sem financeiro | comissão pela % do profissional; a receber; fechamento do dia |
| `GET /api/dashboard?date` | equipe | hoje, próximos, faturamento dia/mês, ocupação %, faltas, top serviços, aniversariantes, retorno 45+ dias |
| `POST /api/messages/generate` | equipe | confirmação/lembrete/remarcação/aniversário/retorno → `{text, whatsapp, waLink, autoSend:false}` (prévia; quem envia é a pessoa) |
| `GET /api/whatsapp/automation` | equipe | fluxos, filas, templates e contadores, `manualSendRequired:true`; consultar não envia nem registra |
| CRUD `/api/whatsapp/templates` | equipe (escrita dono/gerente) | templates personalizados com placeholders; padrão do sistema não edita/apaga |
| `GET /api/agent/status` · `/conversations` · `/unanswered` | equipe | estado do agente, conversas registradas e perguntas sem resposta |
| `GET/PUT /api/implementation` (+`/domain`, `/site`, `/seo`) | equipe / dono+gerente | status de implantação de domínio/site/SEO; `purchasePerformed:false`, nada é comprado automaticamente |
| `POST /api/seed` | dono | dados de demonstração `demo:true`, idempotente |
| `POST /api/checkout` (+`/maintenance`, `/upgrade`) | dono/gerente | cria pedido persistido + link InfinitePay no valor exato (ativação/manutenção/diferença de upgrade) |
| `POST /api/checkout/confirm` · `GET /api/checkout/status` | logado / retorno | confirma no `payment_check`; aplica só com `paid:true` e `amount`+`paid_amount` exatos; idempotente (`already:true`) |
| `POST /api/webhooks/infinitepay` | InfinitePay | aviso nunca ativa sozinho; confirma no `payment_check`; estorno/chargeback revoga só o efeito daquele pedido |
| `GET /api/subscription` · `GET /api/orders` | equipe | plano, manutenção, alertas, opções de upgrade, implantação e histórico de pedidos |
| `POST/DELETE /api/salon/logo` | dono/gerente | logo PNG/JPG/WebP até 300 KB (magic bytes conferidos) |
| `POST/DELETE /api/salon/cover` | dono/gerente | foto de capa PNG/JPG/WebP até 600 KB (magic bytes conferidos) |
| `PUT /api/salon/theme` | dono/gerente | paleta pronta ou cores personalizadas com contraste WCAG validado; `{reset:true}` restaura o padrão |
| `GET /api/salon/card` | equipe | dados atuais do cartão + QR SVG local + `share` (title/text/url/fileName) + `cardImageUrl` versionada; `no-store` |
| `GET/HEAD /agendar/:slug` | público | HTML da SPA com meta OG/Twitter dinâmicas do salão (prévia cartão no WhatsApp/redes); slug inválido = 404 com cartão padrão |
| `GET/HEAD /agendar/:slug/cartao.png` · `/cartao-padrao.png` | público | imagem cartão 1200×630 PNG gerada no servidor; `no-store` |
