# Salão Agenda — app pago de agendamento para salões

Página de vendas pública → cadastro do salão (nome, dados e foto da logo) →
checkout InfinitePay de **R$ 100,00 por 30 dias de agenda ativa** → painel
com agenda sem conflito, link público de agendamento, cartão compartilhável
com QR Code, financeiro com comissão, mensagens de WhatsApp (prévia, sem
envio automático) e dashboard. Node sem framework; dependências: `pg` e
`qrcode-generator` (QR local, sem rede). Frontend estático em `public/`.

## Rodar local

```bash
npm install
npm start          # http://localhost:3000  (API em /api/health)
npm test           # node --test
```

Sem `DATABASE_URL`, os dados ficam em arquivo local (`data.json`, ou o caminho
em `DATA_FILE`). Com `DATABASE_URL`, usa Postgres (Neon): o estado inteiro
vive numa linha JSONB da tabela `salao_agenda_state`, e cada requisição roda
em transação com `SELECT ... FOR UPDATE`, então instâncias simultâneas da
Netlify Function não perdem escrita uma da outra.

## Publicar grátis (Netlify + Neon, sem cartão)

1. **Neon** (neon.tech): crie conta gratuita, um projeto Postgres e copie a
   *connection string* (com pooling, a que tem `-pooler` no host).
2. **Netlify** (netlify.com): crie um site a partir deste repositório/pasta.
   O `netlify.toml` já define build (copia `public/` para `dist/`), Functions
   e os redirects `/api/*` + fallback da SPA.
3. Em **Site settings → Environment variables**, cadastre:
   - `DATABASE_URL` (**obrigatória** em produção) — cole a connection string
     do Neon. Não cole em chat/print; só no painel. A string é sanitizada no
     servidor (prefixo `DATABASE_URL=`, aspas e `channel_binding` são
     removidos), mas cole limpa mesmo assim.
   - `NODE_ENV=production` (recomendado; liga cookie `Secure`).
   - `COOKIE_SECURE=1` (opcional; força cookie `Secure` mesmo sem NODE_ENV).
   - `TZ_NAME=America/Boa_Vista` (opcional; é o padrão — "hoje" e a
     antecedência mínima/máxima usam esse fuso).
   - `INFINITEPAY_HANDLE=arantedev` (checkout de ativação/renovação;
     é o padrão no código, cadastre para deixar explícito).
   - `PUBLIC_URL=https://salao-agenda-pxia01.netlify.app` (base dos
     links de retorno/webhook do checkout e do cartão; em produção esse
     já é o padrão, cadastre para deixar explícito).
4. Faça o deploy e confira `https://SEU-SITE.netlify.app/api/health` —
   precisa responder `{"ok":true,"database":"ok"}`. Se responder 503
   `database_unavailable`, a `DATABASE_URL` está errada/ausente: recopiar do
   Neon (com pooling), salvar nos 4 contextos e fazer novo deploy.
5. A raiz `/` é a página de vendas: o cliente cadastra o salão, paga
   R$ 100,00 no checkout InfinitePay e volta com a agenda ativa por
   30 dias. A página pública de agendamento fica em
   `https://SEU-SITE.netlify.app/agendar/<slug-do-salao>`.

Nenhum plano pago nem cartão é necessário: Netlify Free + Neon Free bastam
para começar (limites abaixo).

## API (resumo)

Sessão em cookie `HttpOnly` (`salao_session`). Mutações autenticadas exigem
`Content-Type: application/json` e `Origin` da mesma origem (CSRF). Erros:
`{ error, message }` com código estável (`slot_taken`, `closed`, `blocked`,
`too_soon`, `rate_limited`...). Valores em centavos (`priceCents` etc.),
horários do dia em minutos (`startMin`, 600 = 10:00), datas `AAAA-MM-DD`.

| Rota | Quem | O quê |
|---|---|---|
| `GET /api/health` | público | ping real no banco; 503 se cair |
| `POST /api/auth/register` | público | cria salão + dono, retorna 8 códigos de recuperação |
| `POST /api/auth/login` · `logout` · `GET /api/me` | — | sessão |
| `POST /api/auth/recovery/reset` · `regenerate` | público / logado | código de uso único; reset derruba sessões |
| `POST /api/invites` · `POST /api/auth/accept-invite` | dono/gerente | perfis dono, gerente, profissional, recepcao (gerente não convida dono) |
| `GET/PUT /api/salon` | todos / dono+gerente | nome, slug, endereço, WhatsApp, Instagram, horários por dia (0=domingo), antecedências, passo da grade |
| CRUD `/api/services` `/api/professionals` `/api/clients` | leitura todos; escrita dono/gerente (clientes também recepção) | DELETE é soft (`active=false` / cliente arquiva); cliente traz `stats` |
| `GET/POST/PUT/DELETE /api/appointments` + `/:id/status` + `/:id/reschedule` | equipe (profissional só a própria agenda) | conflito por duração/horário/intervalo/bloqueio; `fitIn` = encaixe (ignora conflito, não horário fechado) |
| `GET/POST/DELETE /api/blocks` | equipe | bloqueio por profissional ou salão inteiro (`professionalId: null`) |
| `GET /api/availability?serviceId&professionalId&date` | equipe | `professionalId` vazio/`any` = todos que executam |
| `GET /api/public/:slug` (+`/availability`, `POST .../book`) | público | sem dados internos; honeypot `website`, rate limit IP+telefone, antecedência mínima/máxima |
| `POST/GET /api/payments`, `GET /api/finance/summary`, `GET /api/finance/export.csv` | dono/gerente; profissional só o próprio; recepção sem financeiro | comissão pela % do profissional; a receber; fechamento do dia |
| `GET /api/dashboard?date` | equipe | hoje, próximos, faturamento dia/mês, ocupação %, faltas, top serviços, aniversariantes, retorno 45+ dias |
| `POST /api/messages/generate` | equipe | confirmação/lembrete/remarcação/aniversário/retorno → `{text, whatsapp, waLink}` (prévia; quem envia é a pessoa) |
| `POST /api/seed` | dono | dados de demonstração `demo:true`, idempotente |
| `GET /api/plan` | público | preço claro: 10000 centavos / 30 dias, renovação manual |
| `POST /api/checkout` | dono/gerente | cria pedido persistido + link InfinitePay (R$ 100) |
| `POST /api/checkout/confirm` · `GET /api/checkout/status` | logado / retorno | confirma no `payment_check`; ativa só com `paid:true` e 10000 exatos |
| `POST /api/webhooks/infinitepay` | InfinitePay | aviso nunca ativa sozinho; confirma no `payment_check`; estorno/chargeback revoga os dias do pedido |
| `GET /api/subscription` · `GET /api/orders` | equipe | status/vencimento e histórico de pedidos |
| `POST/DELETE /api/salon/logo` | dono/gerente | logo PNG/JPG/WebP até 300 KB (magic bytes conferidos) |
| `GET /api/salon/card` | equipe | dados do cartão compartilhável + QR SVG local |

## Assinatura e migração

- Salão novo nasce **pendente**: completa dados/logo e paga; agenda,
  clientes, financeiro e link público só liberam com o pagamento
  confirmado (webhook ou retorno, sempre via `payment_check` com
  `paid:true` e valor exato de 10000 centavos; duplicidade não ativa
  duas vezes).
- Ativação/renovação soma **30 dias** ao maior entre agora e o
  vencimento atual. **Sem renovação automática.**
- Vencido entra em **modo leitura**: consulta e exporta tudo, mutações
  retornam 402 e o link público pausa com mensagem elegante e botão de
  WhatsApp. Nenhum dado é apagado.
- **Legado**: salão criado antes da versão paga (sem `subscription`,
  como a conta de teste já publicada) continua ativo sem vencimento e
  com o link no ar; ao renovar pelo checkout, passa a ter vencimento
  normal de 30 dias.
- Estorno/chargeback revoga só os dias daquele pedido, sem apagar dias
  de outras ativações.

## Limites honestos

- **Estado em JSONB único**: simples e transacional, ótimo para um salão ou
  poucos; não é arquitetura para milhares de salões com escrita pesada
  simultânea (cada requisição trava a linha do estado).
- **Planos gratuitos têm teto**: Neon Free e Netlify Free têm limites de
  compute/banda/execuções; uso intenso pode pausar ou pedir upgrade.
- **Sem envio automático de WhatsApp** e sem e-mail de recuperação de senha:
  mensagens são prévias com link `wa.me`; recuperação é por código guardado
  pela pessoa.
- **Pagamento online é só da assinatura do salão** (R$ 100/30 dias via
  InfinitePay, sem chave de API). O financeiro do salão continua
  registrando sinal/pagamento das clientes feitos fora do app (Pix,
  dinheiro, cartão na maquininha).
- **Logo guardada no estado** (data URL até 300 KB, comprimida no
  navegador): simples e sem storage externo, mas entra no documento
  JSONB — logo gigante é recusada de propósito.
- Backup é responsabilidade do dono da conta Neon (o plano free tem
  retenção curta de point-in-time restore).
