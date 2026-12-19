# Salão Agenda — backend

API JSON de agendamento para salões de beleza: agenda com prevenção de
conflito, página pública de agendamento, financeiro com comissão, mensagens
de WhatsApp (prévia, sem envio automático) e dashboard. Node sem framework,
única dependência: `pg`. Frontend estático em `public/` (outro agente);
este README cobre backend e deploy.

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
4. Faça o deploy e confira `https://SEU-SITE.netlify.app/api/health` —
   precisa responder `{"ok":true,"database":"ok"}`. Se responder 503
   `database_unavailable`, a `DATABASE_URL` está errada/ausente: recopiar do
   Neon (com pooling), salvar nos 4 contextos e fazer novo deploy.
5. Cadastre o salão pela tela inicial; a página pública de agendamento fica
   em `https://SEU-SITE.netlify.app/agendar/<slug-do-salao>`.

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

## Limites honestos

- **Estado em JSONB único**: simples e transacional, ótimo para um salão ou
  poucos; não é arquitetura para milhares de salões com escrita pesada
  simultânea (cada requisição trava a linha do estado).
- **Planos gratuitos têm teto**: Neon Free e Netlify Free têm limites de
  compute/banda/execuções; uso intenso pode pausar ou pedir upgrade.
- **Sem envio automático de WhatsApp** e sem e-mail de recuperação de senha:
  mensagens são prévias com link `wa.me`; recuperação é por código guardado
  pela pessoa.
- **Sem pagamento online do cliente final**: o financeiro registra
  sinal/pagamento feitos fora do app (Pix, dinheiro, cartão na maquininha).
- Backup é responsabilidade do dono da conta Neon (o plano free tem
  retenção curta de point-in-time restore).
