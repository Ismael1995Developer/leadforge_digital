# Arquitetura — LeadForge OS

Descrição da arquitetura **real** do repositório. Não é proposta nem plano: é
registro do que existe, para servir de mapa antes de qualquer alteração.

> **Sobre os números deste documento.** Contagens (módulos, páginas, rotinas,
> migrations, arquivos de teste) são **estado observado em 2026-08-17**, não
> regra nem meta. Elas mudam a cada feature e não devem ser tratadas como
> limite, contrato ou critério de revisão. O que é permanente aqui são as
> **estruturas e convenções**; os números servem só para dar noção de escala.
> Em caso de dúvida, conte no repositório em vez de confiar nestes valores.

## Visão geral

Um **monólito modular em TypeScript** com **PostgreSQL via Prisma**, mais
**um serviço independente** para o WhatsApp (`Back_end/gateway/`, Node +
Baileys + Fastify). A regra de negócio vive em `Back_end/src/lib`, sem
framework, e é chamada por três bordas:

- **Next.js** (`Front_End/`, App Router, React 19): painel, login, páginas por
  token e as rotas de API que ainda não migraram;
- **NestJS** (`Back_end/src/<dominio>/`): controllers finos que recebem a API
  domínio por domínio, por desvio de prefixo (`docs/arquitetura-pastas.md`);
- **Astro** (`WebSite/`, Fase W): site institucional e landing pages,
  reaproveitando os componentes React.

O gateway é só o transporte da sessão de WhatsApp. Linguagem e framework de
cada área: `docs/arquitetura-pastas.md` ("Stack por área"). O diagrama abaixo
mostra o caminho de dados, que é o mesmo para as três bordas.

    ┌─────────────────────────── aplicação Next.js ───────────────────────────┐
    │  Front_End/src/app        páginas (RSC) + rotas HTTP (route handlers)             │
    │  src/components interface                                              │
    │  Back_end/src/lib/<dom>  regras de negócio, repositories, validações            │
    └──────────────────────────────┬─────────────────────────────────────────┘
                                   │ Prisma Client
                          ┌────────▼────────┐
                          │   PostgreSQL    │  schema + migrations em prisma/
                          └─────────────────┘
                                   ▲
                  webhooks         │
    ┌──────────────────┐   HTTP    │        ┌──────────────┐
    │ Back_end/gateway │───────────┘        │ Telegram,    │
    │ Baileys+Fastify  │                    │ Mercado Pago,│
    └──────────────────┘                    │ Meta, n8n*   │
                                            └──────────────┘
                                            * complementar

## Camadas e pastas

### `Front_End/src/app` — páginas e rotas HTTP

Duas responsabilidades no mesmo lugar, separadas por convenção:

- **Páginas.** `(panel)/dashboard/*` é o painel autenticado (26 páginas na
  observação:
  clientes, comercial, crm, propostas, contratos, financeiro, tarefas, jornada,
  atendimento, campanhas, planejamento, projetos, reuniões, tickets, usuários,
  configurações, entre outras). Fora do painel ficam as páginas públicas: site
  institucional, `proposta/[token]`, `contrato/[token]`, `cobranca/[token]`,
  `diagnostico`, `ferramentas`, `login`, `politicas`.
- **Rotas HTTP** em `api/`, agrupadas por fronteira de confiança:

  | Grupo | Quem chama | Autenticação |
  | --- | --- | --- |
  | `api/painel/*` | painel autenticado | `requireAuth` / `requireAdmin` |
  | `api/public/*` | cliente final, sem login | token de compartilhamento na URL |
  | `api/machine/*` | n8n aciona o núcleo comercial | `requireMachineAuth` |
  | `api/internal/*` | n8n devolve resultado de job | segredo de ingestão próprio |
  | `api/cron/*` | agendador interno (ou chamada manual) | header `x-cron-secret` |
  | `api/webhooks/telegram` | Telegram (bot nativo) | header `X-Telegram-Bot-Api-Secret-Token` |
  | `api/webhooks/*`, `api/whatsapp-webhooks/*` | n8n e gateway | segredo por rota |
  | `api/pagamentos/webhook` | Mercado Pago | assinatura do provedor |

  Route handlers são finos: validam com Zod, chamam o repositório do domínio e
  encerram com `handleApiError`.

### `src/components` — interface

Componentes React organizados por área: `panel/<domínio>/` (interface do painel,
espelhando os domínios de `Back_end/src/lib`), `public/`, `sections/`, `shared/`, `ui/`
(primitivos), `forms/`, `plataforma/`. O que usar antes de criar um componente:
`docs/padroes-de-reuso.md`. Componentes de documento são reaproveitados
entre painel e página pública — `ProposalPreview` é o mesmo em `PropostaDetail`
(visão interna) e em `ProposalResponse` (visão do cliente).

### `Back_end/src/lib/<domínio>` — regras, repositories e validações

O centro do sistema: na observação, cerca de 60 módulos, cada um responsável por
um domínio e seguindo o mesmo formato interno.

    Back_end/src/lib/propostas/
      repository.ts    acesso ao banco + orquestração das regras
      types.ts         DTOs e tipos do domínio
      validation.ts    schemas Zod de entrada
      status.ts        máquina de estados (funções puras, client-safe)

Nem todo módulo tem os quatro arquivos, mas o padrão é esse. Regras puras
(cálculo, transição de estado, mapeamento) ficam separadas do `repository.ts`
justamente para serem testáveis sem banco e reutilizáveis no cliente.

Outras pastas de `src/`: `hooks/`, `types/`, `utils/`, `content/` (conteúdo
estático do site), `data/`, `features/`, `styles/`, `assets/`.

### `prisma` — schema e migrations

`schema.prisma` é a fonte única do modelo de dados. `migrations/` guarda as
migrations versionadas (26 na observação), aplicadas com `prisma migrate deploy`
(o CI faz isso contra um Postgres de serviço). Há seeds por domínio em
`Back_end/database/seed*.ts`.

Convenções presentes em quase todos os models: `tenantId`, `space`, `deletedAt`
(soft delete), `createdAt`/`updatedAt`, e campos `Json` para snapshots
congelados (itens de proposta, retrato de cálculo, versões).

### `gateway` — serviço independente do WhatsApp

Processo separado, com seu próprio `package.json`, `Dockerfile`, testes e
sessões persistidas em volume. Usa `@whiskeysockets/baileys` sobre `fastify`.
Mantém a sessão do WhatsApp, e envia o que chega para a aplicação por webhook
(`api/whatsapp-webhooks/wa-sync`). A aplicação fala com ele por HTTP
(`WPP_GATEWAY_URL` + `WPP_GATEWAY_TOKEN`). Nenhuma regra de negócio mora aqui.

### `e2e`, `scripts` e `docs`

- **`e2e/`** — Playwright: `smoke`, `accessibility`, `performance`,
  `cookie-consent`, `site-package-form`.
- **`scripts/`** — utilitários de manutenção e build de templates, fora do
  runtime da aplicação (backfill, geração de anexos, `ship.sh`).
- **`docs/`** — documentação viva: `FEATURES.md`, planos de evolução,
  `architecture/`, e `n8n/` com o README das rotinas e os workflows em JSON.

## Tenant e space

Todo dado é escopado por **dois eixos simultâneos**, não um:

- **`tenantId`** — a instalação/organização. Resolvido por
  `getCurrentTenantId()`, que lê a sessão, cai para `TenantMembership` ativo e,
  por último, para `DEFAULT_TENANT_ID`. Webhooks não têm sessão: nesse caminho o
  tenant vem da conta de canal (`resolveTenantIdForChannelAccount`).
- **`space`** — o espaço de trabalho dentro do tenant. São quatro:
  `marketing`, `solar`, `myfamily`, `particular` (`Back_end/src/lib/spaces/config.ts` é a
  fonte única). Cada espaço tem identidade visual, colunas de Kanban, segmentos
  e **flags de módulo** (`showClients`, `showCommercial`, `showCrm`,
  `showFinance`…) — é assim que o painel muda de cara sem `if` espalhado. O
  espaço ativo vem do cookie `lf_space` via `getActiveSpaceId()`.

Onde não há cookie nem sessão — rotas públicas, de máquina, crons e webhooks — o
espaço é passado explicitamente (`spaceOverride`), porque cair no padrão
gravaria o registro no espaço errado em silêncio.

### Disponibilidade de módulo por espaço (decisão de 2026-09-23)

**Todo Space operacional (`marketing`, `solar`, `myfamily`) disponibiliza os
módulos existentes. `particular` (Space Pessoal) é a exceção deliberada** e
mantém o recorte de finanças pessoais — ao criar um módulo, não o ligue lá por
simetria. A trava da regra é `Back_end/src/lib/spaces/module-availability.test.ts`: um
módulo novo que nasça ligado em um só espaço quebra o teste.

Três distinções que a regra pressupõe:

1. **Disponibilizar ≠ autorizar.** A flag controla a VISIBILIDADE (nav e
   página). Quem autoriza continua sendo o guard de cada domínio — papel,
   tenant e espaço. O Financeiro, por exemplo, segue recusando colaborador
   mesmo com o módulo à vista, salvo concessão explícita do dono
   (`lib/financeiro/authz.ts`, `access-grants.ts`). Esconder aba nunca
   foi controle de acesso: a maioria das rotas de painel já era alcançável por
   URL em qualquer espaço, e o que impede o vazamento é o filtro
   `tenantId` + `space` que todo repositório aplica.
2. **Flag de módulo ≠ flag de comportamento.** `showProjects` (troca o board
   pelo Kanban de engenharia), `showFinanceDashboard`, `showAssignee`,
   `showTaskCategoryFields`, `showTaskDateShortcuts` e
   `requireClientForOperationalTasks` mudam COMO o espaço opera, não o que ele
   oferece. Ficam fora da regra e continuam espaço a espaço.
3. **Flag de módulo ≠ política financeira.** `runsSyncedBilling` (ciclo diário
   de cobrança: e-mail ao cliente + bloqueio de inadimplente) e
   `showProfitDistribution` (distribuição mensal de lucro) ligam efeito
   externo e são decididos espaço a espaço — hoje só `marketing` e `solar`.
   Antes os dois eram INFERIDOS de `showClients && showFinance` e de
   `showFinance`: só exibir o módulo já inscrevia o espaço no ciclo. Exibir
   módulo não pode, sozinho, disparar e-mail nem criar fatura.

Nos Tickets, `TicketFormConfig.requireRegisteredClient` é a política equivalente
do portal público. Hoje ela fica ativa apenas no formulário de `marketing`:
o servidor resolve uma correspondência única com um `Client` ativo pelo seu
e-mail ou pelo e-mail de um `CrmContact` vinculado, sempre no tenant + space, grava
`Ticket.clientId` e o repassa à Task automática. MyFamily permanece sem essa
exigência porque o próprio Space representa um cliente específico. O portal
nunca recebe a lista nem aceita `clientId` do visitante.

**Tickets também está disponível nos três Spaces operacionais.** Isto não
remove nem flexibiliza o single-tenant: `TICKETS_TENANT_ID` continua fixo em
`leadforge`; a generalização desta rodada é somente pela chave `space`, que já
existe em todas as leituras/escritas do módulo e nas configs do portal.

### Consolidação financeira entre espaços (Feature-005, decisão de 2026-10-29)

O espaço `marketing` (LeadForge Digital, `companyHub`) mostra a **visão da
empresa**: receita prevista, faturada e recebida, despesas, resultado,
pendências e horas de `marketing`, `solar` e `myfamily`
(`includeInCompanyConsolidation` → `CONSOLIDATED_SPACE_IDS`), no total, por
espaço e contra o período anterior, mais a meta da empresa. O Particular
nunca entra.

- **Só leitura, por consulta.** Cada lançamento continua no espaço de origem;
  nada é copiado, movido nem espelhado. `lib/financeiro/consolidated.ts` soma o
  que cada espaço já mostra (`getFinanceStats` com `opts.space` + adaptadores
  das metas). A "opção B" de 2026-10-08 (receita da MyFamily lançada na
  LeadForge) está **substituída**: não relance receita de um espaço em outro,
  ou ela conta duas vezes.
- **Acesso** (`requireConsolidatedFinance`): dono da conta ou Master, logados;
  agente de IA pela chave com `FinanceAccessGrant` `CONSOLIDATED` no hub
  (só IA, só no hub, só pelo dono). Administrador operacional e colaborador
  nunca, mesmo com leitura em todos os espaços. O agente vê os totais sem a
  folha (`partial`).
- **Rotas:** `GET /api/painel/financeiro/consolidado` e `.../consolidado/metas`
  (Nest). Tela em `/dashboard/financeiro/consolidado`; meta em Configurações ›
  Meta da empresa (`?escopo=empresa`). Plano: `docs/features/Feature-005-consolidacao-financeira.md`.

### Escopo multi-tenant desta fase (decisão de 2026-09-21)

**Tickets MyFamily é single-tenant, com dono `leadforge`.** O multi-tenant
completo é projeto futuro (backlog em `docs/PLANO-EVOLUCAO-SAAS.md`). A decisão
vale para os Tickets: os demais módulos seguem como estão. O isolamento é
garantido no backend, assim:

| Peça | Onde | O que garante |
| --- | --- | --- |
| Dono dos chamados | `TICKETS_TENANT_ID` em `Back_end/src/lib/tickets/scope.ts`; o repositório o usa | Constante do servidor. Nunca a sessão do visitante, um cookie, o corpo ou uma variável de ambiente. |
| Quem opera | `requireTicketsUser` / `requireTicketsAdmin` / `requireTicketsOwner` (mesmo arquivo), em toda rota de `api/painel/tickets/**` e `relatorios/tickets` | Só passa quem prova acesso ao `leadforge`: vínculo ativo, Master, ou conta legada (abaixo). Os demais recebem 403. O nível de papel de cada rota não muda. |
| Portal público | `POST /api/chamados`, `GET /api/chamados/projetos` | Não usa sessão para decidir tenant: o SLA da triagem e a trilha do evento usam o dono, mesmo com o visitante logado em outro tenant. |
| Link de aprovação | `applyClientDecision` | O token só decide chamado do `leadforge`. |
| `DEFAULT_TENANT_ID` | `Back_end/src/lib/tenant/default.ts` (único ponto que lê a variável) | Ausente: `leadforge` (a VPS não precisa de variável nova). Definida e em branco: erro registrado, nenhum tenant é escolhido. Os Tickets não dependem dela. |
| Gestão de usuários (F11) | `Back_end/src/lib/usuarios/tenant-scope.ts` | O alvo tem que ser membro ativo do tenant de quem age; conta compartilhada entre tenants ou Master só o Master altera. |
| Admin inicial | `Back_end/database/seed-admin.ts` | Conta e vínculo na mesma transação; `owner` só se o tenant ainda não tem dono. |
| Crons de Tickets | `tickets-aprovacao-escalonamento` e `tickets-fila-sla` | Os dois filtram `tenantId = TICKETS_TENANT_ID` no banco (decisão D18 da 2C). Sem isso, o dia em que outro tenant tiver chamados, o escalonamento emitiria token e e-mail para pedidos que não são dele. |
| Chamado do cliente SaaS (Feature-019.8) | `lib/saas-support/` (`repository.ts` no lado do cliente, `materialize.ts` no da agência) | O cliente do `/flow` **não** cria Ticket: a rota liberada a tenant (`api/flow/chamados`) só registra `SaasSupportRequest` da PRÓPRIA organização (resolvida da sessão), e a rotina `saas-suporte-materializar` (agendador) cria o Ticket em `leadforge`/`marketing` (espaço "LeadForge Digital"). A rota não espera a volta de 5 min: depois de responder, pede a rotina na hora (`lib/agendador/trigger.ts`, `queueSupportTicketsNow`) pelo mesmo `POST /api/cron/:key` do agendador, sem importar Tickets; a volta normal fica de reserva. O mesmo vale para os chamados da ponte LegisPro (`api/platform/legispro/suporte` e `sij/v1/ativacoes`). Só com `INTERNAL_SCHEDULER=on`, com `source = flow`, sem `Client` da agência. Os Tickets seguem single-tenant. O motivo do desenho: criar o ticket direto de uma rota de tenant arrastaria 300 arquivos (42 com efeitos da agência) para dentro da trava `test/tenant-scope.arch.test.ts`. O cliente vê só id, categoria, assunto, situação, protocolo e data. |
| Configuração da fila | `TicketQueueSettings`, `CompanyInfo` (horário) e `CompanyCalendarException` | Gravadas só por rota de Tickets com `requireTicketsOwner`, que confere o tenant-ALVO. Fora do schema da Precifica. A tabela de exceções não tem `@default` de tenant. |
| Destinatários do sino | `resolveTicketTeam` (`Back_end/src/lib/tickets/notifications.ts`) | Reutiliza `assertTicketsAccess`: conta ativa, permissão pertinente (admin ou atribuição ao espaço) e autorização comprovada. Vínculo revogado falha fechado. Não cria vínculo nem concede permissão. |

**Conta legada** (nenhuma linha de `TenantMembership`, nunca): é preservada. Opera
os Tickets e aparece na lista do tenant padrão, como sempre foi. As operações
sensíveis sobre ela (senha, e-mail, papel, apagar, 2FA, salário) ficam negadas com
403 até existir um vínculo — nada a atribui ao tenant por suposição. Quem teve o
vínculo revogado não é legado: continua sem acesso.

**Não fazer nesta fase:** seletor de tenant, onboarding SaaS, adaptação E2–E9 dos
Tickets, inventário de produção (E0), backfill de vínculos (M1) e exigir
`DEFAULT_TENANT_ID` na VPS.

## Autenticação e guards

NextAuth v5 (`Front_End/src/auth.ts`, `Front_End/src/auth.config.ts`), com `Front_End/src/middleware.ts`
protegendo `/dashboard/:path*`. Há 2FA (`Back_end/src/lib/2fa`) e dispositivos confiáveis
(`api/trust-device`).

Cada fronteira tem seu guard, e são estes:

| Helper | Onde | Falha |
| --- | --- | --- |
| `requireAuth()` | rotas do painel | `UnauthorizedError` → 401 |
| `requireAdmin()` | ações administrativas | `ForbiddenError` → 403 |
| `requireMachineAuth(req)` | `api/machine/*` | 401, ou 503 se o segredo não estiver configurado |

`requireMachineAuth` vive fora de `auth-guard.ts` de propósito: valida o header
`x-n8n-machine-secret` e não depende de `@/auth` nem de sessão.

**Chaves de API dos agentes de IA (decisão do proprietário, 2026-10-06).**
Agente de IA (`User.kind = AI`) nunca entra pela tela de login; cada um tem
a(s) sua(s) chave(s) (`UserApiKey`, `Back_end/src/lib/usuarios/api-keys.ts`), gerada(s)
e revogada(s) pelo dono da conta no cadastro do agente (`requireOwnerScope`).
Só o SHA-256 da chave é gravado; o segredo aparece uma vez, na geração, com
validade de 30/90/365 dias ou sem validade, por escolha explícita. Teto de 5
chaves ativas por agente; geração e revogação vão para a trilha de auditoria.
Agente de IA também **nunca recebe notificação** (e-mail, Telegram ou sino de
lembrete), e um humano só recebe lembrete por e-mail se o admin habilitar em
Usuários — ver `docs/central-de-emails.md` ("Notificação por e-mail é
permissão do usuário").

"Quem chama" é resolvido por requisição em `Back_end/src/lib/auth/request-principal.ts`
— sessão primeiro; sem sessão, `Authorization: Bearer lfk_…` — e é a fonte
ÚNICA de `requireAuth`, `getCurrentTenantId` e `getAllowedSpaceIds`/
`getActiveSpaceId`. Assim a chamada por chave nunca cai no tenant/espaço
padrão:

- a chave vale só se não foi revogada nem expirou, o usuário é agente de IA
  ativo e o vínculo com o tenant DA CHAVE (e o tenant) estão ativos; papel
  sempre colaborador;
- tenant = o da chave; espaço = header `X-LeadForge-Space`, só dentre os
  espaços do agente (403 fora deles; sem header e com mais de um espaço,
  400 — nunca o padrão);
- 300 requisições/min por chave (429), `lastUsedAt` no máximo 1x/min;
- nunca atravessa `requireAdmin`, `requireMasterAdmin`, `requireTenantAdmin`
  nem as rotas da própria conta (`/api/painel/conta/*`, com
  `requireSessionAuth`); páginas `/dashboard` seguem exigindo login.

**Acesso delegado ao Financeiro (decisão do proprietário, 2026-10-08).** O
dono da conta concede, por usuário (pessoa ou agente) e por espaço, ver /
lançar / salários-pró-labore-distribuição (`FinanceAccessGrant`,
`Back_end/src/lib/financeiro/access-grants.ts`; tela em Configurações → Usuários →
Acesso ao Financeiro). `requireFinance` (`Back_end/src/lib/financeiro/authz.ts`) soma a
concessão ao papel de quem entra com login; pela chave, vale SÓ a concessão e
só nas rotas marcadas `{ apiKey: true }` — lançamentos (`GET`/`POST`/`PATCH`)
e pagamento. Cobrança, recorrentes, adiar, fechamento por horas e
distribuição seguem recusando chave. A chave só exclui lançamento (`DELETE`,
Feature-081) com a concessão própria do espaço, só para agente de IA, e só o que
está cancelado e sem pagamento (`assertCanDeleteInvoice`,
`deleteCancelledInvoiceByKey`). Concessão, revogação e escritas vão para a trilha.

Como o agente chama a API: `docs/agentes-ia-api.md`.

## Tratamento de erro

`Back_end/src/lib/api.ts` define as classes de erro do sistema — `NotFoundError` (404),
`UnauthorizedError` (401), `ForbiddenError` (403), `ConflictError` (409),
`BadRequestError` (400), `ServiceUnavailableError` (503) — e `handleApiError`,
que mapeia exceção conhecida (incluindo `ZodError` → 400 com as issues) para
resposta HTTP, e o resto para 500 com log. Todo route handler termina em
`catch (error) { return handleApiError(error); }`.

## Cron e jobs

As rotinas de `api/cron/*` são todas POST protegidas por `x-cron-secret`
(`CRON_SECRET`; sem a variável, respondem 503 — desligado, não quebrado), e
todas iterando espaços explicitamente por não terem sessão.

**Quem dispara: o agendador interno** (`Back_end/src/lib/agendador`, desde
2026-10-02), no lugar do n8n. Liga com `INTERNAL_SCHEDULER=on` (só em
produção) pelo `register()` de `Front_End/src/instrumentation.ts`; a cada minuto chama
por HTTP local as rotas cuja ocorrência venceu (`jobs.ts` tem o horário de
cada uma; `jobs.test.ts` garante que toda pasta de `api/cron` está lá). A
trava em `ScheduledJobRun` impede duas instâncias na mesma ocorrência, e uma
ocorrência perdida (servidor fora do ar) roda uma vez quando ele volta. Falha
vai para o log técnico (`scope: "agendador"`) e repete em 10 min. As rotas
continuam aceitando chamada externa (manual, `curl`), que é idempotente.

As rotinas:

`ciclo-vida` (ciclo de vida do cliente SaaS — ver
`docs/architecture/ciclo-vida-cliente.md`), `cobrancas`,
`comercial-expiracao`, `comercial-reconciliacao`,
`contratos-renovacao`, `crm-inatividade`, `distribuicao-socios`,
`email-horario-comercial` (fila `EmailDeliveryQueue`, global — ver
`docs/central-de-emails.md`), `fechamento-horas` (rascunho e, se ligado,
lançamento da conta a receber — ver `docs/financeiro-horas.md`), `financeiro-recorrentes`, `lembretes-editorial`, `notificacoes-email`,
`notificacoes-telegram` (aviso de ausência pelo bot nativo — ver
`docs/telegram-ativacao.md`),
`pagamentos-reconciliacao` (reconsulta no Mercado Pago o Pix/boleto em aberto
dos últimos 10 dias e dá baixa no aprovado — webhook perdido; ver Bug-002),
`postiz-dispatch`, `precos-recalculo`, `provedores-operacoes` (executor do Provider Framework — ver `docs/architecture/provedores.md`), `prospect-scrape-reaper`, `retencao`,
`tarefas-atividade`, `tickets-aprovacao-escalonamento`, `tickets-fila-sla`,
`wa-flows`.

### Os dois crons de Tickets

Os dois são **single-tenant**: filtram `tenantId = TICKETS_TENANT_ID`
(`leadforge`) explicitamente no banco, nunca dependendo de só existir um
tenant hoje. Os dois seguem o mesmo desenho — `x-cron-secret`, `?dryRun=1`,
orçamento de 45 s por ciclo, `partial: true` no que sobrou, e workflow n8n
versionado **desativado** (`"active": false`) em `docs/n8n/workflows/`.

| Cron | O que faz | Idempotência |
| --- | --- | --- |
| `tickets-aprovacao-escalonamento` (2B) | encaminha ao 2º aprovador quem o principal não respondeu no prazo congelado na emissão | compare-and-swap no token e em `approvalEscalatedAt`; e-mail DENTRO da transação (tudo-ou-nada) |
| `tickets-fila-sla` (2C) | alertas de SLA no sino, encerramento automático sem resposta do solicitante (2D), `QUEUE_ENTERED` de adiados que chegaram à data, `EXECUTION_STARTED` por `Task.startedAt` | `dedupKey` único em `Notification`; reserva por CAS em `TicketEmailDelivery`, teto de 3 tentativas; encerramento por advisory lock + CAS no ciclo |

**Ordem das fases em `tickets-fila-sla`:** os alertas de SLA rodam ANTES das
fases de e-mail, e cedem a vez em metade do orçamento. O motivo é concreto: o
transporte SMTP tolera ~23 s por mensagem, então duas mensagens presas
consumiam o ciclo inteiro e os alertas — a proteção contra chamado esquecido —
não saíam justo quando o sistema já estava degradado. Detalhe no cabeçalho de
`Back_end/src/lib/tickets/queue-sweep.ts`.

### Dois calendários de Tickets, independentes por decisão (achado B9)

Existem **dois relógios de dia útil** no módulo de Tickets, e eles **não se
falam**. Não é descuido — é decisão explícita (2026-09-22), para a 2C não
mexer no prazo de 48h que a 2B já promete a aprovadores externos.

| Calendário | Onde mora | Escala | Serve a | Unidade |
| --- | --- | --- | --- | --- |
| **Horário de funcionamento da empresa** | `CompanyInfo` + `CompanyCalendarException` | tenant, **sem espaço** | SLA de início da fila (2C) | dias úteis (D+1 urgente, D+3 padrão) |
| **Janela do aprovador** | `TicketApproverConfig` | tenant **e espaço** | escalonamento de 48h (2B) | horas úteis (minutos dentro da janela) |

Os caminhos de código são separados de ponta a ponta (`Back_end/src/lib/empresa/*` +
`tickets/business-calendar.ts` versus `tickets/approval-deadline.ts`): nenhum
import cruzado, nenhum jeito de um alterar o outro por engano.

**Risco aceito conscientemente:** um dono pode configurar os dois de forma
inconsistente — a empresa fechada no sábado e o aprovador contando sábado como
prazo, por exemplo — e **nenhuma tela avisa da divergência**. Não há
sincronização nem validação cruzada nesta fase. Uma terceira coisa,
`WorkSchedule` (jornada por colaborador), não é calendário de SLA nenhum:
serve só a disponibilidade e controle de horas trabalhadas.

Cuidado ao ler `approval-deadline.ts`: "48 horas úteis" numa janela de 10h/dia
são 4,8 DIAS de expediente, não dois. Foi para não herdar essa ambiguidade que
a fila da 2C conta em dias úteis.

### Encerramento do chamado (2D)

Tarefa concluída não encerra o chamado. Com todas as tarefas em `DONE` e o
parecer (`Task.completionReport`), o chamado vai a `RESOLVED` ("Aguardando
confirmação") e abre um `TicketClosureCycle`. O solicitante confirma
(`CLOSED`, `REQUESTER_ACCEPTED`) ou contesta: o MESMO protocolo reabre como
`URGENT`, com a prioridade anterior e o prazo de 24h úteis gravados no ciclo.
O gestor confirma a reabertura ou encerra com justificativa. Sem resposta em
48h úteis, o `tickets-fila-sla` encerra (`NO_REQUESTER_RESPONSE`).

- Um ciclo por rodada, com índice único parcial (um só `AWAITING_REQUESTER`
 por chamado). Nenhuma flag irreversível no `Ticket`, e o histórico das rodadas
 fica nos ciclos e em `CommercialFlowEvent`.
- Prazos no calendário da empresa (`businessDeadline`, 1 dia útil = 24h). O
 prazo de 48h só começa na entrega do e-mail (`deliveredAt`); sem entrega,
 não há encerramento automático.
- Tokens de confirmação e de avaliação: só o hash é gravado, vinculado a
 ciclo, com uso único e expiração. O token é emitido no envio, e cada tentativa
 gira o hash.
- E-mails `ticket.closure_confirmation_requested` e `ticket.completed` são
 `NO_CC` e `BUSINESS_HOURS_ONLY` (fila `EmailDeliveryQueue`). O aviso interno
 `ticket.contested` é `SAFE_CC`, sem token.
- Código: `Back_end/src/lib/tickets/closure*.ts`, rotas públicas `api/chamados/
 encerramento|avaliacao`, decisão do gestor em
 `api/painel/tickets/[id]/encerramento`.

O agendamento é externo (workflows do n8n em `docs/n8n/workflows/`). Publicação
em redes sociais usa um par assíncrono: a aplicação expõe claim/callback em
`api/internal/social-publications/*` e o n8n executa o job.

## Integrações externas

| Integração | Uso | Onde |
| --- | --- | --- |
| Mercado Pago | cobrança, checkout, webhook | `Back_end/src/lib/pagamentos` |
| WhatsApp (gateway próprio) | sessão Baileys | `Back_end/gateway/` + `Back_end/src/lib/whatsapp` |
| WhatsApp Cloud API | canal oficial | `Back_end/src/lib/whatsapp/channel` |
| Telegram (bot nativo) | vínculo da conta e aviso operacional (ausência de atividade) | `Back_end/src/lib/telegram`, `api/webhooks/telegram`, `Back_end/src/lib/notificacoes/telegramDispatch.ts` |
| n8n | **complementar**: integrações opcionais com outros sistemas e rotas de máquina legadas — não é requisito do núcleo | `Back_end/src/lib/n8n`, `api/machine`, `api/internal` |
| Meta Pixel + CAPI | tracking de conversão | `Back_end/src/lib/tracking` |
| Google Analytics | analytics | `Back_end/src/lib/tracking` |
| Postiz Cloud | provider opcional de publicação social | `Back_end/src/lib/social-publications/postiz-*` |
| Bolten (CRM white label) | **somente leitura** por enquanto: projetos, módulos e schema de Contacts/Opportunities; ferramentas no catálogo de recursos externos (custo de Repasse) e entitlements pelo contrato; a LeadForge segue fonte da verdade de cobrança e licença | `Back_end/src/lib/integracoes/bolten`, `Back_end/src/lib/external-addons/bolten-catalog.ts` — ver `docs/architecture/bolten.md` |
| Anthropic (Claude) | geração de conteúdo e sugestões | `Back_end/src/lib/ai` |
| SMTP / Nodemailer | e-mail transacional + Central de E-mails por Space | `Back_end/src/lib/email` — ver `docs/central-de-emails.md` |
| Cloudflare Turnstile | anti-bot em formulários públicos | `Back_end/src/lib/turnstile.ts` |
| Google Places | enriquecimento de dados | prospect/diagnóstico |

Toda integração é acionada de forma que a falha dela não derrube a ação
principal: automação, e-mail e webhook são disparados em `try/catch` silencioso
e registrados na trilha.

**Núcleo × n8n (decisão do proprietário, 2026-10-02).** O motor de
automações e os canais do núcleo são código da LeadForge: o relógio das
rotinas é o agendador interno (`Back_end/src/lib/agendador`), e o Telegram é uma
integração nativa — webhook, vínculo e entrega no próprio app, falando direto
com a Bot API (`Back_end/src/lib/telegram/bot-api.ts`, `fetch`, sem biblioteca de bot).
O n8n é **complementar**: serve a integrações opcionais com outros sistemas,
e nenhuma função do núcleo depende dele estar no ar. Não se cria dependência
nova de n8n. A rota legada `api/internal/notificacoes/telegram/vincular` fica
até ser removida.

## Domínios principais

| Domínio | Módulo | Papel |
| --- | --- | --- |
| **Metas** | `Back_end/src/lib/goals` | metas anuais do espaço, progresso, fechamento e funil reverso |
| **CRM** | `Back_end/src/lib/crm` | funil de negócios (`Deal`) com pipelines e etapas configuráveis, Kanban com DnD, contatos, metas, catálogo |
| **Propostas** | `Back_end/src/lib/propostas` | gerador de proposta com itens congelados, versionamento, link público, aceite auditado (IP/UA/versão), aprovação de margem |
| **Contratos** | `Back_end/src/lib/contratos` | gerado a partir da proposta aceita: template + cláusulas por serviço, assinatura auditada, prazo, renovação, ativação de serviços e tarefas |
| **Financeiro** | `Back_end/src/lib/financeiro` | contas a receber/pagar, recorrência, cobranças, distribuição de lucro, dashboard financeiro |
| **Fechamento por horas** | `Back_end/src/lib/faturamento-horas` | apuração de horas REALIZADAS (projeto × chamado, faturável × não faturável) em `BillingRun`/`BillingLine` com snapshot de taxa, idempotência no banco, relatórios e exportação; a fatura só nasce por ação explícita — ver `docs/financeiro-horas.md` |
| **Growth Engine (Crescimento SaaS)** | `Back_end/src/lib/saas-referral`, `saas-credits`, `saas-coupons`, `saas-announcements`, `saas-billing/adjustments.ts` | indicações e afiliados por produto (`SaasGrowthProgram`, antifraude, cookie `lf_ref` de 30 dias, estados `PENDING → ELIGIBLE → APPROVED`/`CANCELED`/`REJECTED`), recompensa por assentos, crédito (carteira com razão idempotente) ou comissão de afiliado paga manualmente, reversão no estorno, cupom e crédito aplicados na cobrança como linhas negativas conferidas pelo gatilho do banco (piso de R$ 1,00), anúncios com imagem, posições, cupom e métricas, e Resultados em `Gestão SaaS › Crescimento` — ver `docs/features/Feature-038-growth-engine-crescimento.md` e `docs/features/Feature-039-comunicacao-html.md` |
| **Convênios do SaaS** | `Back_end/src/lib/saas-agreements`, `Back_end/src/saas-agreements` | convênio com lista de regras tipadas (dias grátis, desconto, OAB, CPF, planos), adesão com condições congeladas e OAB/CPF só como HMAC, aprovação e benefício por cliente, desconto pela mesma linha `discount.<resgate>` dos cupons (nunca somam), em `Gestão SaaS › Crescimento › Convênios` — ver `docs/features/Feature-078-convenios.md`. Dados do parceiro, arquivos e indicadores (`profile.ts`, `files.ts`, `results.ts`): `docs/features/Feature-079-convenios-gestao.md` |
| **Tarefas/Jornada** | `Back_end/src/lib/tarefas`, `Back_end/src/lib/jornada` | Kanban de tarefas com SLA, dependências, checklists e apontamento de tempo; jornada de trabalho e relatórios |
| **WhatsApp** | `Back_end/src/lib/whatsapp` | inbox multiatendimento, departamentos, respostas rápidas, fluxos, sincronização com o gateway |
| **Campanhas** | `Back_end/src/lib/campanhas` | tráfego pago: orçamento, metas, diário, monitoramento e relatório |
| **Analytics** | `Back_end/src/lib/analytics` | tráfego do site do cliente via Umami self-hosted isolado (provider desacoplado); aba Analytics dentro de Campanhas — ver `docs/architecture/umami-analytics.md` |
| **Calendário Editorial** | `Back_end/src/lib/calendario-editorial`, `Back_end/src/lib/planejamento-editorial`, `Back_end/src/lib/social-publications` | planejamento de conteúdo, geração assistida, mídias e publicação agendada |
| **Ciclo de vida SaaS** | `Back_end/src/lib/ciclo-vida` | estado do cliente do produto (teste, aguardando pagamento, ativo, carência, somente leitura, suspenso, cancelado) DERIVADO de teste e faturas; espelhado no pipeline "Aquisição Digital", com cobrança do fim do teste, bloqueio ao suspender e um e-mail por transição — ver `docs/architecture/ciclo-vida-cliente.md` |
| **Provider Framework** | `Back_end/src/lib/provedores` | revenda white-label de software de terceiros: registry de providers (capabilities API/manual), fila `ProviderOperation` (criar/suspender/reativar/encerrar) dirigida pelo ciclo de vida, executor com lease e operação manual do admin; o provider é efeito colateral e nunca autoridade — ver `docs/architecture/provedores.md` |
| **Pagamentos** | `Back_end/src/lib/pagamentos` | gateway provider-agnóstico (hoje Mercado Pago): criação, webhook, cancelamento |
| **Tracking** | `Back_end/src/lib/tracking` | Meta Pixel + Conversions API com hash, atribuição, eventos de compra do CRM |
| **Usuários** | `Back_end/src/lib/usuarios`, `Back_end/src/lib/auth`, `Back_end/src/lib/2fa`, `Back_end/src/lib/vinculos` | contas, papéis, permissões por espaço, 2FA, vínculos societários |
| **Projetos** | `Back_end/src/lib/projetos` | Kanban de projetos com modelos, documentos e exportação (board do espaço solar, via `showProjects` — não confundir com a área de Projetos/`ProjectPlan` de `showProjectWorkspace`) |

Domínios de apoio: `precifica` (motor de preço, custo/hora, margens, SLA),
`comercial` (serviços, combos, trilha de eventos, follow-up, expiração),
`clientes`, `onboarding`, `empresa`, `arquivos`, `documentos`, `acessos`,
`automacoes`, `tickets`, `reunioes`, `templates`, `cupons`, `prospect`,
`ferramentas`, `diagnostico`, `marca`, `seo`, `uploads`, `security`,
`rate-limit`, `email` (envio SMTP + Central de E-mails — CC, aliases,
templates; `docs/central-de-emails.md`).

Os domínios comerciais se encadeiam num fluxo único, registrado em trilha
(`logCommercialEvent`): **proposta → contrato → cobrança**, com o CRM à margem
recebendo o resultado. Nenhuma cobrança de contrato nasce antes de ele estar
assinado; proposta sem recorrência é avulsa (sem contrato) e gera a cobrança
inicial já no aceite. Exceções
do produto self-service, sem proposta nem contrato: o checkout dos pacotes
do site (pagamento direto) e a 1ª mensalidade ao fim do teste grátis
(`Back_end/src/lib/ciclo-vida`).

### Aceite → cobrança inicial → próximo passo (FIX.12)

Regras decididas pelo proprietário (2026-10-22):

- **Avulso** (sem item recorrente): o aceite cria UMA Invoice inicial
  (`isInitialCharge`, `recurring=false`, `lineType SETUP`, token no INSERT,
  vence em 3 dias) e responde `next: { kind: "PAYMENT", url: "/cobranca/<token>" }`.
- **Recorrente/híbrido**: aceite → contrato → assinatura → cobrança. O aceite
  responde `SIGN_CONTRACT` (`/contrato/<token>`); a assinatura cria o setup/
  entrada (cobrança inicial, não recorrente) e responde `PAYMENT`. A mensalidade
  segue independente no motor recorrente.
- **Valores** vêm da `ProposalVersion` aceita (`acceptedVersion`), nunca da
  proposta editável; `resolveInitialCharge` (`lib/propostas/initial-charge.ts`)
  é a regra pura. Proposta aceita não muda de condição financeira.
- **Entrada** (`commercialTermsSnapshot.downPayment`, evolução compatível do
  v2): `FIXED` (centavos) ou `PERCENTAGE` (bps) sobre o setup/avulso; o saldo é
  uma 2ª fatura não inicial no prazo `balanceDueDays` declarado na proposta.
- **Setup parcelado (plano v2)**: a cobrança inicial é a 1ª parcela e as demais
  nascem na mesma transação, na cadência do plano (`setupInstallmentCount/
  CadenceMonths` da versão aceita); a soma das parcelas é o setup. Com entrada,
  o saldo é parcelado do mesmo jeito (1ª parcela no prazo `balanceDueDays`).
  Unicidade das parcelas: `Invoice_setup_followup_active_key` (proposta + vencimento).
- **Desconto Pix só com configuração explícita ativa** (`isPixDiscountActive`,
  `lib/propostas/commercial-terms.ts`): Pix habilitado, `discountEnabled !== false`
  e `discountBps > 0`. Snapshot v2 antigo sem a chave segue `discountBps > 0`
  (semântica do formulário); proposta v1 (sem snapshot) NÃO tem desconto. Preview,
  proposta pública, PDF/contrato, cálculo, Invoice e checkout usam a mesma regra.
- **Desconto Pix** vale só para Pix; fatura emitida com desconto só quita no Pix
  (`allowedMethodsForCharge`, validado em `/api/pagamentos/criar`). Na
  recorrência só a 1ª ocorrência é descontada; a série nasce com o valor cheio e
  cada ocorrência futura copia a anterior. Cadência anual fica no valor cheio
  (a semente é a própria cauda). Desconto para toda a série exige regra comercial
  explícita (não existe hoje).
- **Consolidação de faturas**: só aceita fatura de fechamento por horas; uma
  Invoice com `isInitialCharge` ou `proposalId` nunca entra (ver
  `consolidation-rules.ts` na frente de consolidação). Quem mexer nessa regra
  deve manter a exclusão, ou preservar a marca e o vínculo.
- **Página pública é só leitura**: aceite sem cobrança é reparado por POST
  idempotente (o aceite repetido), disparado pelo cliente-side.
- **Idempotência**: lock por proposta + índices únicos parciais
  (`Invoice_initial_charge_active_key`, `Invoice_setup_balance_active_key`,
  `ContractedService_*_active_key`); P2002 relê a existente.
- **Fatura vencida não muda a proposta**: ela segue ACCEPTED; o vencimento é
  inadimplência da Invoice. Pagamento atrasado também libera o serviço.
- **ContractedService** que depende de cobrança inicial só nasce após o
  pagamento (`initialSetupChargeSatisfied`).
- O aceite nunca depende de e-mail nem do gateway: falha vira
  `billing.emission_failed` e o reconciliador/refresh repara.

### Exclusão definitiva na Prospecção (decisão do proprietário, 2026-10-06)

Exceção consciente à regra geral de soft delete: uma **pesquisa de
prospecção** pode ser excluída de vez, por admin (`requireAdmin`), uma a uma
ou em lote ("Excluir as com falha"). Motivo: depois que a empresa foi para o
CRM, o registro de prospecção é redundante, e pesquisa que falhou é só ruído.

- Sai junto, numa transação: as empresas coletadas pela pesquisa, as
  execuções, a trilha delas e os logs técnicos do worker.
- **O CRM nunca é tocado.** Antes de apagar, a chave da empresa convertida
  vai para o cliente (`Client.googleMapsPlaceId`; o CNPJ já está em
  `cpfCnpj`), e a camada 0 da busca consulta o CRM — quem já é cliente não
  volta como prospecção. Empresa coletada e não importada pode reaparecer.
- Fica registrado na trilha de auditoria (`PROSPECT_SEARCH_DELETED`), só com
  contagens. Arquivar continua existindo, reversível, para qualquer usuário.

Vale só para `ProspectSearch` e o que ela gerou — nenhum outro módulo.

### Reset das versões de oferta do LegisPro (decisão do proprietário, 2026-11-23)

Segunda exceção consciente, de uso único (Feature-050): antes do lançamento,
as versões de oferta do `erp_juridico` acumuladas nos ajustes de preço são
apagadas e a versão em vigor passa a ser a número 1.

- Só por SQL operacional rodado pelo dono na VPS
  (`Back_end/database/sql/saas-reset-versoes-oferta.aplicar.sql`), depois de
  backup e do inventário. Não existe botão nem rota.
- Versão com cliente (organização, concessão, assinatura, cobrança, pedido,
  transição) **nunca** é apagada: se houver uma, o script aborta inteiro. O
  mesmo se a liberação do cadastro vigente ou agendada for de versão antiga.
- A versão em vigor mantém `id`, conteúdo e preço; só o número muda. As
  travas de imutabilidade são desligadas só para o comando que precisa e
  religadas na mesma transação.
- Trilha `saas.offer_versions_reset`, só com números e contagens.

Fora desse script, versão de oferta continua imutável e nunca é apagada.

## Experiência do Cliente SaaS (Features 048 e 052–057)

Aba **Gestão SaaS › Experiência** (`/dashboard/saas/experiencia`, só Master
com 2FA). Cada frente é um módulo `Back_end/src/lib/saas-*` com a forma
padrão (`repository.ts`, `types.ts`, `validation.ts`) e borda Nest fina.

| Frente | Módulo | O que garante |
| --- | --- | --- |
| Trial e isenção (048) | `saas-catalog/{trial-policy,exemption}.ts`, `saas-billing/{cancellation,renewal-terms,access}.ts` | Política de trial só por inserção (1–90 dias, com motivo); cancelamento pelo titular (2FA, idempotente); isenção por concessão `reason`, fora do MRR; acesso bloqueado chega ao LegisPro pela ponte |
| Onboarding e fatos (052) | `saas-onboarding/*`, `SaasProductUsageSnapshot` | Passos configuráveis sobre catálogo FECHADO de fatos verificáveis; fatos do LegisPro vêm numerados pela ponte e alimentam o risco |
| Notificações do cliente (053) | `saas-client-notifications/*` | `notifyOrganization` idempotente (`dedupKey`), nunca lança; leitura sempre pela organização da sessão/slug; sino do LegisPro só `FINANCIAL` e `SYSTEM` (decisão do dono) |
| NPS e satisfação (054) | `saas-nps/*` | Retrato de produto/plano gravado na resposta; frequência por pessoa; comentários só Master; exportação auditada; nunca há recompensa pela nota |
| Lista de espera (055) | `saas-waitlist/*` | Rota pública com Turnstile, limite persistente, resposta uniforme; descadastro; convite só manual |
| Fidelidade (056) | `saas-loyalty/*` | Marco só com cobrança `paid`; crédito pela carteira (`loyalty_*`), carência, validade FIFO, estorno; sem indicação |
| Recuperação (057) | `saas-recovery/*`, `saas-experience/overview.ts` | Só canal interno; sem regra nada é enviado; regularizou cancela pendentes; receita recuperada contada uma vez por organização |

Jobs novos (`agendador/jobs.ts`, rota em `api/cron` espelhada no Nest):
`saas-comunicados`, `saas-fidelidade-processar` (hora em hora) e
`saas-recuperacao` (diário, 10:15). Plano de cada frente:
`docs/features/Feature-0NN-*.md`.

## Helpers estruturais

Usados em todo o sistema. Antes de escrever equivalente, use estes (catálogo
completo de componentes e helpers: `docs/padroes-de-reuso.md`):

| Helper | Módulo | Para quê |
| --- | --- | --- |
| `getCurrentTenantId()` | `Back_end/src/lib/tenant/context.ts` | resolve o tenant da requisição (sessão → membership → padrão) |
| `getActiveSpaceId()` | `Back_end/src/lib/spaces/server.ts` | resolve o espaço ativo pelo cookie `lf_space` |
| `requireAuth()` | `Back_end/src/lib/auth-guard.ts` | exige sessão; devolve o usuário |
| `requireAdmin()` | `Back_end/src/lib/auth-guard.ts` | exige papel admin |
| `requireMachineAuth(req)` | `Back_end/src/lib/machine-auth.ts` | valida o segredo das rotas de máquina |
| `handleApiError(error)` | `Back_end/src/lib/api.ts` | converte exceção em resposta HTTP |

Complementares no mesmo nível: `prisma` (`Back_end/src/lib/prisma.ts`, singleton do
client), `logCommercialEvent` (`Back_end/src/lib/comercial/eventos.ts`, trilha do fluxo
comercial) e `Back_end/src/lib/shared/` (utilitários de recorrência e datas).

## Testes

Três camadas, todas presentes (contagens da observação):

- **Unitários (Vitest)** — arquivos `*.test.ts(x)` ao lado do código que testam
  (74). Concentram-se na lógica pura: máquinas de estado, cálculo de preço,
  mapeamentos, hash de CAPI, filtros de chat.
- **Integração (Vitest + Postgres real)** — arquivos `*.integration.test.ts` (4),
  em `social-publications` (claim atômico, concorrência) e `whatsapp/departments`.
  Exigem banco de verdade; sem o Postgres no ar eles falham por conexão.
- **E2E (Playwright)** — specs em `e2e/` (5), incluindo acessibilidade (axe-core)
  e performance.

O `Back_end/gateway/` tem sua própria suíte (5 arquivos na observação, `vitest.config.ts`
próprio).

A verificação completa roda pelo Makefile (`make check` / `make ship`); o CI da
`main` repete os mesmos passos com um Postgres de serviço.

---

**Princípio arquitetural: evoluir o monólito modular existente por mudanças incrementais e reutilização, evitando arquiteturas paralelas.**
