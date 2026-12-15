# Automações agendadas (N8N)

> **Desde 2026-10-02 o n8n não é mais o relógio das rotinas de
> `/api/cron/*`.** O próprio servidor as dispara (agendador interno,
> `Back_end/src/lib/agendador`, ligado com `INTERNAL_SCHEDULER=on` — ver
> `docs/architecture.md`, "Cron e jobs"), nos mesmos horários da tabela
> abaixo. **Desative no n8n os workflows de cron que estiverem ativos**: rodar
> dos dois lados não quebra nada (as rotinas são idempotentes), mas faz o
> trabalho em dobro. Os workflows ficam aqui só como referência histórica.
> O resto deste documento (rotas de máquina, automações para outros sistemas)
> continua valendo.

## Papel do N8N neste projeto — o que entra e o que não entra

> **Desde 2026-10-02 (decisão do proprietário) o n8n é complementar, não requisito do núcleo.**
> O motor de automações é código da LeadForge, o relógio das rotinas é o agendador interno, e o
> Telegram é integração nativa (`Back_end/src/lib/telegram`, ver `docs/telegram-ativacao.md`) — nenhum
> deles passa pelo n8n. Não crie dependência nova de n8n; o texto abaixo descreve o que ainda
> existe por lá.

**N8N cuida de integrações opcionais com OUTROS sistemas quando alguém as configura** — as
exceções nativas, direto no código, são o Mercado Pago (checkout transparente, sem
intermediário) e o Telegram (bot nativo). As rotas de máquina (`/api/machine/*`, ver seção
própria) existem para um fluxo que vive fora do sistema (conversa de WhatsApp, workflow
externo) acionar o núcleo.

**N8N nunca decide nem executa uma automação puramente interna** — ex.: mudar o estágio de um
negócio no CRM depois que uma proposta é aprovada. Essa cascata é código direto, síncrono, dentro
do mesmo request (ver `becameAccepted` em `lib/propostas/repository.ts`: aprovar → marcar negócio
ganho → gerar contrato → gerar fatura, tudo isso já acontece antes de qualquer notificação sair
pro N8N). Os eventos que o sistema dispara pra automações (`triggerAutomationsByType`) são sempre
uma notificação DEPOIS que o estado interno já mudou — nunca a causa da mudança, nunca bloqueante,
nunca lança erro se o N8N estiver fora do ar.

## As rotinas

| Rotina | Endpoint | O que faz | Cadência | Cron (America/Sao_Paulo) | Workflow pronta |
|---|---|---|---|---|---|
| Financeiro Recorrentes | `POST /api/cron/financeiro-recorrentes` | Gera a próxima ocorrência das faturas recorrentes cujo ciclo chegou (todos os espaços) | Diária, madrugada | `0 3 * * *` | [`workflows/financeiro-recorrentes.json`](workflows/financeiro-recorrentes.json) |
| Cobranças | `POST /api/cron/cobrancas` | Envia o link de pagamento no vencimento e bloqueia cliente inadimplente (+15 dias) — LeadForge Digital e Ultratech | Diária, manhã | `0 8 * * *` | [`workflows/cobrancas.json`](workflows/cobrancas.json) |
| Distribuição de Lucro | `POST /api/cron/distribuicao-socios` | Distribui o lucro **do mês anterior** entre os sócios (por espaço) | Mensal, dia 1 | `0 4 1 * *` | [`workflows/distribuicao-socios.json`](workflows/distribuicao-socios.json) |
| Retenção | `POST /api/cron/retencao` | Arquiva cards concluídos há mais de 30 dias (relatório + e-mail + apaga do banco) | Diária, madrugada | `0 2 * * *` | [`workflows/retencao.json`](workflows/retencao.json) |
| Fluxos de WhatsApp | `POST /api/cron/wa-flows` | Avança as instâncias de fluxo automático cujo próximo passo já venceu | A cada 5 minutos | `*/5 * * * *` | [`workflows/wa-flows.json`](workflows/wa-flows.json) |
| Lembretes do Calendário Editorial | `POST /api/cron/lembretes-editorial` | Avisa por e-mail sobre posts/reuniões próximos + datas comemorativas do dia | A cada hora (só envia na hora configurada em Configurações) | `0 * * * *` | [`workflows/lembretes-editorial.json`](workflows/lembretes-editorial.json) |
| Atividade de Tarefas | `POST /api/cron/tarefas-atividade` | 4 varreduras: colaborador em jornada sem atividade, meta semanal, auto-pausa do cronômetro pela jornada, e lembrete diário de tarefas atrasadas (Space MyFamily) | A cada 5 minutos | `*/5 * * * *` | [`workflows/tarefas-atividade.json`](workflows/tarefas-atividade.json) |
| Recálculo de Preços | `POST /api/cron/precos-recalculo` | Recalcula os 3 preços de todos os serviços ativos e grava nova versão quando mudar — nunca afeta proposta/contrato já emitido (snapshot próprio) | Mensal (ou quando o custo/hora variar) | *a definir* | *ainda não criada* |
| Renovação de Contratos | `POST /api/cron/contratos-renovacao` | Renova contratos com `autoRenew` ligado cujo vencimento entrou na janela de aviso, em todos os espaços | Diária | *a definir* | *ainda não criada* |
| Chamados — Escalonamento da aprovação | `POST /api/cron/tickets-aprovacao-escalonamento` | Encaminha ao **segundo aprovador** os pedidos de autorização que o principal não respondeu no prazo **congelado na emissão do pedido** (prazo e segundo aprovador ficam gravados no próprio pedido; mudar Configurações → Chamados — Aprovação só afeta os pedidos seguintes). O prazo é contado em horas úteis do espaço. Tudo-ou-nada: se o e-mail ao secundário falhar, o link do principal continua válido e o próximo ciclo tenta de novo. Pedido sem secundário, ou anterior ao congelamento, não é encaminhado (o segundo aparece em `legacyWithoutSnapshot` na resposta). `?dryRun=1` simula sem enviar nada — **leia [`../tickets-escalonamento-ativacao.md`](../tickets-escalonamento-ativacao.md) antes de ativar** | A cada 30 minutos — o prazo é medido em horas úteis, então não há ganho em varrer mais rápido | `*/30 * * * *` | [`workflows/tickets-aprovacao-escalonamento.json`](workflows/tickets-aprovacao-escalonamento.json) |
| Chamados — Fila, SLA e alertas | `POST /api/cron/tickets-fila-sla` | Envia `QUEUE_ENTERED` dos chamados adiados cuja data de entrada na fila chegou, `EXECUTION_STARTED` quando `Task.startedAt` é detectado, reenvia os dois com falha (até 3 tentativas) e avisa a equipe no sino (`ticket.sla_at_risk`/`ticket.sla_breached`) — mesmo relógio da aba Fila, nunca recalculado aqui. `?dryRun=1` simula sem gravar nem enviar nada. Os alertas de SLA rodam ANTES das fases de e-mail, para um SMTP lento não consumir o ciclo e calar o sino. **Desativada** — **leia [`../tickets-fila-sla-ativacao.md`](../tickets-fila-sla-ativacao.md) antes de ativar**, em especial o `dryRun` inicial: `wouldNotifyBreached` sai alto se já houver chamados vencidos | A cada 30 minutos — mesma cadência do escalonamento; o limiar "em risco" (25% de 1 dia útil) é mais largo que o intervalo | `*/30 * * * *` | [`workflows/tickets-fila-sla.json`](workflows/tickets-fila-sla.json) |
| Prospecção — Reaper de jobs | `POST /api/cron/prospect-scrape-reaper` | Libera jobs de scraping (`ProspectScrapeJob`) travados em `PROCESSANDO` cujo worker não respondeu além do timeout configurado + margem — vira `CANCELADO` (se o usuário já tinha pedido cancelamento) ou `FALHA`, nunca fica preso bloqueando o teto de concorrência do tenant | A cada 10 min — intervalo conservador: o timeout padrão de um job é 15 min, então um job travado é liberado entre 10-20 min depois do prazo, sem varredura agressiva pra uma operação rara (worker crashou/container morreu) | `*/10 * * * *` | [`workflows/prospect-scrape-reaper.json`](workflows/prospect-scrape-reaper.json) |

Todas usam o mesmo header `x-cron-secret`/`CRON_SECRET`. As 7 primeiras já têm workflow `.json`
pronta pra importar (domínio de produção `https://leadforgedigital.com.br` embutido); as 2 últimas
(Fases 4 e 9) foram adicionadas depois da leva original e ainda não foram empacotadas — a rota já
funciona hoje (chame com `curl`/Postman ou monte o node HTTP Request manualmente no N8N seguindo o
padrão dos outros 7, enquanto o arquivo não existe).

**Expiração comercial (2026-09-30):** `POST /api/cron/comercial-expiracao`, de hora em hora
(`0 * * * *`), workflow [`workflows/comercial-expiracao.json`](workflows/comercial-expiracao.json).
Grava `EXPIRED` nas propostas SENT/VIEWED cujo último dia de validade ("Válida até", inclusivo,
no fuso de `CompanyInfo.timezone`) já terminou e cancela contratos sem assinatura em 48h. Sem ela,
o status só muda quando alguém abre o link ou tenta responder — o bloqueio do aceite não depende
dela, mas listagem, CRM e relatórios sim.

**Nota de auditoria (2026-08-27):** além das 2 acima, os crons `comercial-expiracao`,
`crm-inatividade` e `notificacoes-email` também existem em código
(`Front_End/src/app/api/cron/`) e não estão nesta lista nem têm workflow — gap pré-existente,
fora do escopo desta rodada (que só endereçou `tarefas-atividade`, cuja ausência de
agendamento era a causa raiz do cronômetro não auto-pausar). Vale uma auditoria à
parte pra fechar os outros 3.

**A rotina de Lembretes é diferente das outras 7:** o cron dispara **de hora em hora**, mas a rota
só efetivamente envia e-mail quando a hora atual (America/Sao_Paulo) bate com o horário escolhido em
`/dashboard/configuracoes` → seção "Lembretes do calendário editorial" (liga/desliga, horário e
antecedência em dias ficam lá, não no N8N). Isso deixa o horário ajustável pelo painel sem precisar
editar a expressão cron da workflow.

**Fora desta lista** (não são cron, não entram no N8N — chamadas de fora *para* o painel, não o
contrário): `/api/pagamentos/webhook` (Mercado Pago, segredo `MERCADOPAGO_WEBHOOK_SECRET`) e
`/api/whatsapp-webhooks/flow-message` (gateway WhatsApp, segredo `WPP_FLOW_WEBHOOK_SECRET`).

## Passo 1 — Gerar e configurar o `CRON_SECRET`

Se ainda não existe em produção:

```bash
openssl rand -hex 32
```

1. Cole o valor gerado na variável `CRON_SECRET` do `.env` da VPS (mesmo arquivo do
   `DATABASE_URL`/`AUTH_SECRET`).
2. Reinicie o container do painel pra carregar a variável nova (`docker compose restart` ou
   equivalente do seu deploy — ver `Back_end/infra/docker/entrypoint.sh`).
3. Guarde esse mesmo valor: você vai colar em cada workflow no passo 3.

Sem essa variável setada, as 8 rotas continuam respondendo `503` mesmo depois de importar e
ativar as workflows — o teste do passo 4 vai confirmar isso.

## Passo 2 — Importar as workflows

Para cada um dos 7 arquivos em [`workflows/`](workflows/):

1. No N8N: **Workflows → Import from File** → selecione o arquivo `.json`.
2. A workflow importa **desativada** (`active: false`) de propósito — só ative depois de validar.

## Passo 3 — Colar o segredo real

Cada workflow tem só dois nós: **Agendamento** → **Chamar /api/cron/...**. Abra o nó HTTP Request
de cada uma e, na aba **Headers**, troque o valor de `x-cron-secret` — hoje está com o placeholder
`SUBSTITUA_PELO_CRON_SECRET` — pelo valor real gerado no Passo 1 (o mesmo em todas as 7).

> As workflows não trazem o segredo real de propósito — nunca comitar um segredo de verdade num
> arquivo versionado no git, nem como placeholder de "exemplo real".

## Passo 4 — Testar antes de ativar

Em cada workflow, clique **Execute Workflow** (ou só no nó HTTP Request) e confira a resposta:

- **200 + `{"ok": true, ...}`** → funcionando. O corpo varia por rotina (ex.:
  `{"ok":true,"created":2}` na Financeiro Recorrentes).
- **401** → o `x-cron-secret` colado no nó não bate com o `CRON_SECRET` do servidor. Revise os dois
  lados (sem espaço/quebra de linha a mais).
- **503** → o servidor não tem `CRON_SECRET` configurado (Passo 1 não foi aplicado, ou o container
  não reiniciou depois de setar a variável).
- **Timeout / erro de conexão** → confira se a URL bate com o domínio de produção certo.

Se preferir testar por fora do N8N primeiro (útil pra isolar se o problema é o servidor ou a
workflow):

```bash
curl -X POST https://leadforgedigital.com.br/api/cron/financeiro-recorrentes \
  -H "x-cron-secret: SEU_CRON_SECRET_AQUI"
```

## Passo 5 — Ativar

Só depois do teste manual retornar 200: ligue o toggle **Active** no canto superior da workflow.
A partir daí ela roda sozinha na cadência configurada.

## Fuso horário

Cada workflow já vem com `settings.timezone = "America/Sao_Paulo"` embutido no JSON — a expressão
cron roda nesse fuso independente do timezone padrão da instância N8N. Não precisa ajustar nada
manualmente, mas se quiser conferir: ícone de engrenagem da workflow → **Settings** → **Timezone**.

## Sonda de bootstrap — `GET /api/internal/n8n/health`

Endpoint que a workflow **LF 00 | Core | Bootstrap e Validação do Ambiente** chama antes de
qualquer outra coisa. Responde três perguntas de uma vez: a API do LeadForge está no ar, a chave
configurada no n8n é a mesma do servidor, e a fronteira interna está ligada.

| Item | Valor |
|---|---|
| Método | `GET` (qualquer outro método → 405) |
| Header obrigatório | `X-N8N-Key: <LEADFORGE_N8N_API_KEY>` |
| Cache | Nunca — responde `Cache-Control: no-store, no-cache, must-revalidate` |

Teste manual (troque pela chave real, nunca comite ela):

```bash
curl --request GET \
  --url "https://leadforgedigital.com.br/api/internal/n8n/health" \
  --header "X-N8N-Key: SUA_CHAVE"
```

Resposta `200`:

```json
{
  "success": true,
  "service": "leadforge",
  "status": "ok",
  "version": "3.0.0",
  "timestamp": "2026-08-02T16:20:00.000Z"
}
```

`version` sai do `package.json` (fonte única, `lib/app-version.ts`).

Os demais status — e o que fazer com cada um:

| Status | Corpo (`error`) | Causa e correção |
|---|---|---|
| `401` | `UNAUTHORIZED` | Header ausente **ou** chave diferente da do servidor. A resposta é a mesma nos dois casos, de propósito: confira `LEADFORGE_N8N_API_KEY` nos dois lados. |
| `503` | `SERVICE_NOT_CONFIGURED` | `LEADFORGE_N8N_API_KEY` não existe no servidor. A integração está desligada, não quebrada — configure a env var e reinicie o container. |
| `500` | `INTERNAL_ERROR` | Falha inesperada; o detalhe fica só no log do servidor. |

A sonda **não consulta o banco** de propósito: ela valida API e credencial. Amarrar o bootstrap do
n8n à disponibilidade do Postgres criaria uma dependência que o OS não tem hoje e deixaria a
verificação instável por um motivo que ela não se propõe a diagnosticar.

O guard é o mesmo das rotas de publicação social (`lib/security/n8n-auth.ts`), com comparação em
tempo constante — chave errada e chave de tamanho diferente custam o mesmo tempo de resposta.

## Rotas de máquina — o N8N aciona o núcleo comercial (Fase 11)

Diferente das 8 rotinas acima (o N8N só *dispara* uma rotina interna em horário fixo), estas 4
rotas deixam o N8N **acionar o núcleo comercial** — simular preço, obter recomendação, gerar e
enviar proposta — os mesmos fluxos que existem no painel (`/dashboard/...`), só que sem sessão de
usuário. Pensadas pra montar um workflow de prospecção/qualificação automática no N8N (captura de
lead → qualificação por WhatsApp → simulação → proposta) sem o operador abrir o painel.

**Autenticação:** header `x-n8n-machine-secret` == `N8N_MACHINE_SECRET`. Segredo **próprio**,
diferente do `CRON_SECRET` e do `N8N_INGEST_SECRET` — fronteiras de confiança diferentes (aquele
dispara rotina, este empurra resultado, este aqui aciona ação de negócio). Sem a variável
configurada, `503`; com o segredo errado ou ausente, `401`. Mesmo padrão dos demais.

Como nenhuma delas roda com cookie de sessão, **não existe "espaço ativo" implícito** — três das
quatro exigem que o chamador informe explicitamente qual espaço (`marketing`, `solar`, `myfamily`
ou `particular`) a ação pertence.

| Rota | O que faz | Espaço |
|---|---|---|
| `POST /api/machine/precifica/simular` | Roda o motor de precificação e devolve o retrato completo do cálculo (preço final, margem, `requiresApproval`). Corpo: mesmo schema do painel (ver `lib/precifica/simulacao.ts` → `simulationSchema`) | Não precisa — o serviço é resolvido só pelo catálogo, independente de espaço |
| `GET /api/machine/crm/{dealId}/recomendacao?space=...` | Recomenda serviços/combos por regras a partir do `needsProfile` já salvo no negócio | Query string `?space=` |
| `POST /api/machine/propostas` | Gera uma proposta a partir de uma simulação (equivalente ao "gerar proposta" do painel). Corpo: `{ title, dealId?, sim: {...}, space }` | Corpo (`space`) |
| `POST /api/machine/propostas/{id}/enviar` | Transiciona a proposta de `DRAFT` para `SENT`. Corpo: `{ space }` | Corpo (`space`) |

Todas devolvem `400` se o `space` informado não for um dos quatro válidos, e usam o mesmo formato de
erro das rotas do painel (`{ "error": "..." }`, ou `{ "error": "...", "issues": [...] }` quando é
validação de schema).

### `requiresApproval` — o gate de aprovação humana (§21)

A simulação e a criação de proposta devolvem `requiresApproval: true` quando o preço fica abaixo da
margem mínima. **Isso não bloqueia a chamada** — a rota responde `200`/`201` normalmente, com a
proposta/simulação já criada. O que muda é o significado do campo: um workflow de N8N que lê
`requiresApproval: true` na resposta **não deve chamar `/enviar` (ou qualquer ação seguinte)
sozinho** — o fluxo correto é parar ali e deixar um humano revisar e aprovar pelo painel
(`/dashboard/comercial/propostas`, botão "Aprovar").

Por isso **não existe, e não é para existir, uma rota de máquina que aprove proposta.** Aprovação
de margem abaixo do mínimo é uma decisão humana por desenho — expor isso ao N8N anularia o próprio
propósito do gate. Se um workflow precisa saber se algo está pendente de aprovação, ele consulta o
campo na resposta; ele nunca resolve a pendência.

### Prospecção automática — desenho de negócio, não deste repositório

O roadmap (§20) fala em "workflows de prospecção automática" (captura de lead, qualificação por
WhatsApp, follow-up, onboarding). Essas 4 rotas são os **blocos de construção** pra isso — mas o
fluxo em si (quando qualificar, o que perguntar, quando desistir de um lead frio) é uma decisão de
negócio que se desenha **dentro do N8N**, workflow por workflow, e não algo que este código possa
gerar por conta própria. Nenhuma workflow de prospecção vem pronta neste diretório.

## Publicação social (Facebook/Instagram) — Calendário Editorial × n8n

Pipeline de jobs por canal (um post pode publicar em Facebook **e** Instagram
independentemente) para os conteúdos aprovados/agendados no Calendário
Editorial. Mesmo princípio do resto deste documento: **o OS decide o que
publicar e registra o resultado; o n8n só executa.** Código em
`Back_end/src/lib/social-publications/`.

### Os 2 triggers do workflow n8n

1. **Schedule Trigger (1x/min)** → `POST /api/internal/social-publications/claim-due`
   — reivindica atomicamente (`AGENDADO → PROCESSANDO`) todos os jobs vencidos.
   Corpo opcional `{ "workerId": "n8n-cron", "limit": 20 }`. Resposta sempre
   `200 { "jobs": [...] }` — array vazio é normal (nada devido).
2. **Webhook Trigger (manual)** → o LeadForge dispara este webhook quando
   alguém clica **"Publicar agora"**/**"Tentar novamente"** no painel
   (`N8nDispatchService`, `dispatch.ts`). O workflow, ao receber, chama
   `POST /api/internal/social-publications/claim-one` com
   `{ "jobId": "...", "workerId": "n8n-webhook" }` pra reivindicar aquele job
   específico antes de publicar. `409` = já reivindicado/concluído (proteção
   contra duplo clique e corrida com o Schedule Trigger).

Ambos os endpoints de claim autenticam por header `X-N8N-Key` ==
`LEADFORGE_N8N_API_KEY` — segredo PRÓPRIO desta fronteira (n8n reivindicando
trabalho), distinto de `N8N_INGEST_SECRET`/`N8N_MACHINE_SECRET`. O guard é o
`lib/security/n8n-auth.ts`, o mesmo da sonda `GET /api/internal/n8n/health`.

### Payload do disparo manual (LeadForge → n8n, Webhook Trigger)

```json
{
  "event": "social_publication.publish_requested",
  "automationId": "...",
  "publicationId": "id do ContentPost",
  "jobId": "...",
  "tenantId": "leadforge",
  "idempotencyKey": "...",
  "requestedAt": "2026-07-31T18:00:00.000Z",
  "mode": "HIBRIDO",
  "channel": "FACEBOOK"
}
```

Assinado com 3 headers — verifique os três antes de processar:

| Header | Valor |
|---|---|
| `X-LeadForge-Key` | Igual a `LEADFORGE_N8N_DISPATCH_SECRET` (comparação simples) |
| `X-LeadForge-Timestamp` | Unix epoch em segundos, no instante do envio |
| `X-LeadForge-Signature` | `HMAC-SHA256(secret, "${timestamp}.${corpoBruto}")`, em hex |

O n8n deve recalcular a assinatura sobre o **corpo bruto exato** recebido
(antes de qualquer parse) concatenado com o timestamp, e comparar em tempo
constante — igual a `lib/social-publications/hmac.ts` no lado do OS.

### Contrato de retorno (n8n → LeadForge)

Sucesso — `PATCH /api/internal/social-publications/jobs/:id/published`:

```json
{
  "publicationId": "...",
  "platform": "FACEBOOK",
  "externalId": "id retornado pela Meta",
  "containerId": null,
  "permalinkUrl": "https://facebook.com/.../posts/...",
  "publishedAt": "2026-07-31T18:00:05.000Z",
  "idempotencyKey": "...",
  "metaResponse": {}
}
```

`permalinkUrl` é opcional mas recomendado — é o link exibido no painel ("Ver
publicação"); o OS **não tenta construir essa URL sozinho** a partir do
`externalId` (o formato varia por rede e não é confiável).

Falha — `PATCH /api/internal/social-publications/jobs/:id/failed`:

```json
{
  "publicationId": "...",
  "platform": "INSTAGRAM",
  "errorCode": "META_PUBLICATION_ERROR",
  "errorMessage": "Descrição segura do erro (sem token/segredo)",
  "retryable": true,
  "metaStatusCode": 500,
  "failedAt": "2026-07-31T18:00:05.000Z",
  "idempotencyKey": "...",
  "metaResponse": {}
}
```

`publicationId`/`platform` precisam bater com o job (`:id` na URL) — o OS
rejeita com `409` se não conferirem. `idempotencyKey` também precisa bater
com a tentativa atual do job; um callback repetido com a mesma key devolve
`200` sem reprocessar (idempotência — protege contra retry de rede do n8n).

**Retryable vs. permanente:** o OS reclassifica `retryable` sempre que
`metaStatusCode` vem preenchido (não confia cegamente no que o n8n reporta —
ver `isRetryableHttpError`, `lib/social-publications/retry-policy.ts`):

| Situação | `retryable` efetivo | O que acontece |
|---|---|---|
| HTTP 429, timeout, 500/502/503/504 | `true` | Job volta pra `AGENDADO` com backoff exponencial (até `maxAttempts`) |
| Permissão negada, mídia inválida, conta desconectada, 400/401/403/404/422 | `false` | Job fica `FALHA` — exige "Tentar novamente" manual no painel |

### Mídia — URL pública assinada e temporária

A rota autenticada do calendário (`/calendario/[postId]/midia/[mediaId]`)
exige sessão de navegador — o n8n/Meta não conseguem buscá-la. Por isso, o
payload de `claim-due`/`claim-one` já vem com `content.media[].url` apontando
pra `GET /api/public/social-publications/media/:jobId/:mediaId?token=&exp=`:
sem sessão, protegida por HMAC (`SOCIAL_MEDIA_URL_SECRET`) com expiração
curta (~30min por padrão). Nunca uma URL pública permanente — se o workflow
demorar mais que isso pra buscar a mídia, peça um novo `claim` (o token é
gerado de novo a cada claim).

### Cadastrar a automação no painel

Em `/dashboard/automacoes` → **Nova automação**:

- **Categoria**: `Publicação social (Facebook/Instagram)`.
- **Modo de execução**: `Híbrido` (agendado + manual) na maioria dos casos —
  use `Webhook` só se o agendamento automático (`claim-due`) não for
  desejado por algum motivo.
- **Webhook do n8n**: URL de **produção** do Webhook Trigger (nunca a URL de
  teste) — só admin vê/edita este campo, e só passa se for HTTPS num domínio
  permitido (anti-SSRF, vale pra toda automação, não só esta categoria):
  `N8N_WEBHOOK_ALLOWED_DOMAIN` se estiver setado, senão o hostname de
  `N8N_BASE_URL` (a mesma instância já usada pela aba Automações — não
  precisa configurar o domínio duas vezes).
- **Testar conexão**: dispara um evento `connection.test` assinado (mesmo
  HMAC), sem publicar nada — confirme antes de ativar de verdade.

### Marcar um post pro pipeline

No Calendário Editorial, ao criar/editar um post: marque **Facebook** e/ou
**Instagram** (checkboxes independentes do campo "Rede social" legado, que
continua servindo WhatsApp/E-mail/LinkedIn/TikTok/Outro) e defina o horário.
Um job por canal marcado é criado quando o post é salvo com status
**Aprovado** — acompanhe/reprocesse pela aba **Publicações**.

## Módulo Automações do painel — assunto separado

O painel tem uma aba **Automações** que lista as workflows do N8N e mostra o status da última
execução de cada uma (usa a API REST do N8N, não os webhooks). Isso é **independente** das rotinas
e rotas acima — não precisa disso pra elas funcionarem.

**Forma recomendada — tela de Configurações:** `/dashboard/configuracoes` → seção **n8n** (só
administradores). Cole a URL da instância e a API key (gerada em **N8N → Settings → API**), use o
botão de teste pra confirmar a conexão antes de salvar. A chave fica **criptografada no banco**
(mesmo padrão do Cofre de Acessos) — não é um valor em texto plano num `.env`.

**Fallback legado — variáveis de ambiente:** enquanto não houver nada salvo em Configurações, o
sistema cai pra `N8N_BASE_URL`/`N8N_API_KEY` do `.env`. Uma configuração salva no painel sempre
prevalece sobre essas variáveis.

**Instância atrás do Cloudflare Access:** defina `N8N_CF_ACCESS_CLIENT_ID` e
`N8N_CF_ACCESS_CLIENT_SECRET` com o service token do Access. Com as duas preenchidas, as chamadas à
API REST (`/api/v1`) levam os headers `CF-Access-Client-Id` e `CF-Access-Client-Secret`; com uma
só, nenhuma das duas vai. Os webhooks (`/webhook/*`) nunca recebem esses headers.

Sem nenhuma das duas fontes configuradas, a aba Automações simplesmente mostra "N8N não conectado"
e o resto do painel funciona normalmente (degrada com elegância, não quebra nada).

## Troubleshooting rápido

| Sintoma | Causa provável |
|---|---|
| Todas as rotinas retornam 503 | `CRON_SECRET` não está setado no `.env` de produção, ou o container não reiniciou |
| Uma rotina específica retorna 401 | Header colado errado só naquela workflow (confira espaços/aspas) |
| Distribuição de sócios "created: 0" | Sem lucro no mês anterior — use o botão "Distribuir lucro" no painel com a base "acumulado", ou aguarde o próximo mês fechar com lucro |
| Cobranças não envia e-mail | Cliente sem e-mail cadastrado, ou SMTP (`SMTP_*`/`EMAIL_*`) não configurado no servidor |
| WhatsApp flows não avança | Conta desconectada no gateway (`wpp-gateway`) — a rotina pula contas com erro sem travar as demais |
| Lembretes editorial retorna 200 mas nunca envia e-mail | Normal na maioria das execuções — só envia na hora configurada em Configurações (`skipped: "outside_window"` no corpo da resposta). Se `skipped: "disabled"`, o toggle está desligado |
| Rota `/api/machine/*` retorna 503 | `N8N_MACHINE_SECRET` não está setado — não confundir com `CRON_SECRET`/`N8N_INGEST_SECRET`, são 3 segredos independentes |
| Rota `/api/machine/*` retorna 401 | Header errado (`x-n8n-machine-secret`, não `x-cron-secret` nem `x-n8n-secret`) ou valor não bate |
| Rota `/api/machine/*` retorna 400 "Espaço inválido" | Faltou `space` no corpo/query, ou o valor não é um dos quatro espaços válidos (`marketing`, `solar`, `myfamily`, `particular`) |
| `/api/internal/social-publications/*` retorna 503 | `LEADFORGE_N8N_API_KEY` não está setado — segredo distinto de `N8N_INGEST_SECRET`/`N8N_MACHINE_SECRET` |
| `/api/internal/social-publications/*` retorna 401 | Header errado (`X-N8N-Key`, não `x-cron-secret`/`x-n8n-secret`) ou valor não bate |
| `claim-one` retorna 409 | Job já reivindicado (duplo clique, ou corrida com o `claim-due`), já concluído, ou tentativas esgotadas — normal, não é bug |
| Botão "Publicar agora" fica desabilitado/dá 400 | Alguma pré-condição falhou: post não aprovado, integração da rede não conectada, ID de página/conta não configurado em Integrações, ou mídia sem URL HTTPS pública (`SOCIAL_MEDIA_URL_SECRET`/`NEXT_PUBLIC_BASE_URL` não configurados) |
| Disparo manual não sai (job fica `AGENDADO` parado) | `LEADFORGE_N8N_DISPATCH_SECRET` não configurado, ou nenhuma automação `social_posting` ativa em modo `WEBHOOK`/`HIBRIDO` — o job não se perde, o próximo `claim-due` pega |
| "Testar conexão" falha com "Webhook fora do domínio permitido" | A URL cadastrada não é HTTPS ou não está no domínio de `N8N_WEBHOOK_ALLOWED_DOMAIN` |
