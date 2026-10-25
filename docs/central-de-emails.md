# Central de E-mails — documentação técnica

Mapa da fundação até a Etapa 17 (projetos, financeiro ampliado, legados,
templates e biblioteca visual). Complementa `docs/architecture.md`
(linha SMTP / `Back_end/src/lib/email`). Não substitui o README legado
(`Back_end/src/lib/email/README.md` / `docs/CONFIGURACAO_EMAIL.md`).

## Arquitetura

Por Space (sempre `tenantId` + `space`):

| Capacidade | Persistência / código |
| --- | --- |
| Destinatários de **CC** | `EmailCopyRecipient` + `EmailCopyRecipientEvent` |
| Destinatário **principal funcional** por Client | `ClientFunctionalEmailRecipient` |
| CC legado por evento | `SpaceEmailEventConfig` |
| From (aliases fechados) | `events.ts` → `senderProfile` → `sender.ts` |
| Política de cópia | `ccClass`: `SAFE_CC` \| `NO_CC` |
| Override de template | `SpaceEmailTemplateOverride` + flag `EMAIL_TEMPLATE_OVERRIDES_ENABLED` |
| Layout visual compartilhado | `Back_end/src/lib/email/layout/shell.ts` (`emailShell`, `emailButton`, `emailInfoRow`) |

A Central **não** substitui TO de forma genérica. Templates nunca controlam
TO/CC/BCC/From/Reply-To/headers/attachments/SMTP.

### Tenant

`tenantId` permanece estruturalmente no sistema (queries e escopo).
Hardening operacional single-tenant (`leadforge`) é **projeto futuro separado**.
Nesta fundação: preservar filtros `tenantId` + `space`; não remover tenant.

### Spaces / Client

| Space | clientScope |
| --- | --- |
| marketing / solar | MULTI_CLIENT |
| myfamily | DEDICATED_CLIENT |
| particular | NONE |

Regra Client (quando finalidade ALLOWED):

```text
functionalRecipient ?? Client.email atual
```

Hoje só `FINANCE` é ALLOWED (billing). Tickets mantêm regra própria
(equipe / solicitante / aprovador).

## templateCapability

| Valor | Significado |
| --- | --- |
| `FULL_OVERRIDE_ALLOWED` | Preview + Space override (sob flag) |
| `PREVIEW_ONLY` | Preview CODE_RENDERER; sem override STRING ainda |
| `SYSTEM_ONLY` | Sem override; token/ação sensível |

**SYSTEM_ONLY:** `auth.password_reset`, `proposal.sent`, `contract.sent`,
`ticket.approval_requested`, `ticket.approval_escalated`.

## Eventos principais

### Já integrados (envio real)

| eventKey | TO | Sender | CC | Notas |
| --- | --- | --- | --- | --- |
| `ticket.opened` | equipe | SUPPORT | SAFE_CC | Override FULL |
| `billing.charge_issued` | FINANCE ?? Client.email | FINANCE | SAFE_CC | Link `/cobranca/[token]` |
| `billing.payment_confirmed` | FINANCE ?? Client.email | FINANCE | SAFE_CC | Recibo; sem link |
| `proposal.sent` / `contract.sent` | Client / signatário | PROPOSALS | NO_CC | SYSTEM_ONLY |
| `crm.deal_manual` | digitado | CONTACT | SAFE_CC | |
| `client.welcome` | Client.email | CONTACT | SAFE_CC | 1ª ACTIVE |
| `project.review_requested` | equipe (abertura OS) | UPDATES | SAFE_CC | IN_REVIEW |
| `project.approved` | equipe | UPDATES | SAFE_CC | APPROVED |
| `project.stage_completed` | equipe | UPDATES | SAFE_CC | QA\|BETA\|WARRANTY |
| `project.documentation_delivered` | Client.email | CONTACT | SAFE_CC | PDF anexo ao concluir o Beta |
| `ticket.execution_completed` | solicitante | UPDATES | SAFE_CC | Parecer da Task; **não** encerra OS |

### Legados no registry (Etapa 15)

`auth.password_reset` (NO_REPLY, NO_CC), `activity.missing_task`,
`retention.archived`, `editorial.reminder`, `report.manual`,
`jornada.report`, `site.contact`, `site.notification`,
`intake.solar_*`, `intake.ultratech_*`, `email.settings_test`.

Envios existentes preservados; `senderProfile` aplicado onde seguro.
Sem novos crons / marketing.

### Notificação por e-mail é permissão do usuário (2026-10-13)

`activity.missing_task` (tarefa ociosa) e `editorial.reminder` (lembrete de
posts) são os dois e-mails que o sistema manda a um **usuário interno pela
identidade dele**. Desde 2026-10-13 só saem para quem o admin habilitou, um a
um, em **Usuários → Notificações por e-mail** (`User.emailNotifications`,
catálogo e regra em `Back_end/src/lib/notificacoes/email-permissions.ts`):

- a lista nasce **vazia**: ninguém recebe até ser habilitado (sem backfill —
  quem recebia antes passou a depender da permissão);
- **usuário de IA nunca recebe**, em canal nenhum: a tela não oferece a opção,
  a validação e o repositório recusam, e o envio confere `kind` de novo;
- `editorial.reminder` não olha mais departamento ("social mídia") nem papel
  (admin): a permissão é o destinatário. Só contas do tenant dos posts;
- `activity.missing_task`: sem permissão a entrega vira não entregável
  (terminal) — habilitar depois não dispara o lembrete de uma ausência antiga.

**Fora desta permissão, de propósito:** e-mails de chamado (`ticket.*`), que
seguem a configuração de Tickets e os CCs desta Central; e-mails ao cliente, ao
solicitante ou a caixa configurada; e `auth.password_reset`, pedido pelo
próprio usuário. O sino do painel não é e-mail e continua igual para humanos
— o lembrete de tarefa atrasada apenas deixou de ser criado para tarefa
atribuída a IA.

### Financeiro — não implementados (auditoria 14A)

| Candidato | Classificação |
| --- | --- |
| `billing.due_soon` | DO_NOT_CREATE (sobreposição com `CHARGE_LEAD_DAYS`) |
| `billing.overdue` | NEEDS_DECISION (sem cron de reminder; risco de spam) |
| `billing.blocked` / `unblocked` | IN_APP_ONLY |
| `billing.cancelled` | NEEDS_DECISION (colisão com trilha gateway) |

## Projetos (13B)

- Gatilhos: `maybeAdvanceProjectPlanToReview`, `approveProjectPlan`,
  `completeProjectPlanStage` (só `stage.code` QA/BETA/WARRANTY).
- Idempotência: `CommercialFlowEvent` (`project.*` + metadata).
- TO: `resolveOpeningRecipients` (equipe do Space) — nunca Client.
- Sem e-mails de Task / QA result / Beta result nesta etapa.

### Ciclo de vida do projeto

Etapas `BACKLOG → PLANNING → DEVELOPMENT → QA → BETA → WARRANTY → CLOSING`
(`Back_end/src/lib/planejamentos/`). Só projetos do ciclo novo (`betaDays`/
`warrantyDays` gravados) têm os gates abaixo; legados avançam como antes.

- BACKLOG → PLANNING: definição mínima (problema, objetivo, descrição,
  escopo in/out, complexidade, estratégia).
- PLANNING → DEVELOPMENT: aprovação `APPROVED` **na revisão corrente**
  (`approval.revision === planningRevision`). Aprovar não inicia o
  DEVELOPMENT sozinho.
- Revisão: mudança material na definição, riscos, dependências ou Task
  planejada (criar/excluir, estimativa, caminho crítico, etapa,
  obrigatoriedade, título/descrição) chama `bumpPlanningRevision` sob o lock
  do plano. Só em BACKLOG/PLANNING e fora de `DRAFT`; uma revisão por
  operação; status/prazo/responsável não contam.
- Link público (`/aprovar-planejamento/[token]`, `project.planning_approval_requested`):
  token só como hash SHA-256, validade 14 dias, uso único; recusado se
  expirado, substituído por solicitação mais nova, de revisão antiga ou se o
  Client do projeto mudou. Pedir ajustes exige comentário.
- O envio nunca aprova sozinho (decisão do proprietário, 2026-10-09): sem
  Client vinculado, "Enviar planejamento para aprovação" recusa e pede o
  cliente. Projeto interno de verdade usa a ação separada "Liberar sem
  cliente (projeto interno)" (`internalRelease: true`, só admin, com
  confirmação), recusada em projeto que tem Client.
- "Cliente visualizou": `ProjectPlanningApproval.viewedAt` grava a 1ª
  abertura da página pública de link válido (não a abertura do e-mail, que
  não é confiável). A tela mostra enviado → visualizado → respondido.
- Cancelamento (decisão do proprietário, 2026-10-07; `cancelProjectPlan`):
  só admin, motivo obrigatório; cancela as tarefas planejadas abertas (as de
  chamado seguem o chamado) e fecha cronômetro aberto delas depois do
  commit. Cancelado não avança, não volta etapa, não envia nem aceita
  aprovação de planejamento e não recebe chamado de correção; aparece só na
  aba "Cancelados". Nenhum e-mail ao Client. Reativar volta à mesma etapa,
  sem reabrir tarefas. Só projeto cancelado pode ser excluído — exclusão
  lógica (`deletedAt`). Trilha em `ProjectPlanStageTransition`
  (CANCEL/REACTIVATE).
- Finanças estimadas (`summarizePlanningFinance`): horas = só Tasks; dias de
  Beta/Garantia nunca viram horas; taxas fixas de Beta e de garantia
  estendida (acima de 30 dias) somam em centavos. `executionValueCents`
  fica `null` até a integração com o Precifica — sem preço/hora inventado
  e sem Invoice automática.
- Triagem de chamado vinculado a projeto em garantia mostra "Projeto em
  garantia" (nome, início, fim previsto, dias) — só contexto.

### Documentação do projeto (fim do Beta)

Concluir o Beta (`completeProjectPlanStage`, depois do commit) chama
`deliverProjectDocumentation` (`planejamentos/project-documentation-delivery.ts`):

- PDF montado por `buildProjectDocumentation` (puro) e desenhado por
  `renderDocumentPdf` (`relatorios/report-pdf.ts`): definição do Backlog,
  planejamento técnico, riscos, dependências relevantes ao Client (sem
  descrição) e as tarefas de todas as etapas com descrição e resultado.
  Só horas estimadas — nenhum valor em R$, nenhuma hora apontada. Canceladas
  e tarefas de chamado ficam de fora (decisão do proprietário, 2026-10-07).
- Arquivado na aba Arquivos do espaço (`SpaceFile`, título "Documentação do
  projeto — {nome}") e enviado ao Client por `project.documentation_delivered`,
  com o PDF anexo. Projeto sem Client: só arquiva.
- Anexo da fila por referência (`EmailQueueAttachment` → caminho no volume
  de uploads), lido no SMTP por `loadEmailAttachments`; o JSON da fila nunca
  guarda os bytes. Arquivo ausente conta como tentativa falha.
- Idempotência por conclusão do Beta: claim `project.documentation_generated`
  (`projectPlanId` + `betaCompletedAt`). Reabrir o Beta e concluí-lo de novo
  gera uma versão nova. Falha em qualquer etapa (pdf, arquivo, e-mail, Client
  sem e-mail) vira `project.documentation_failed` na trilha — a conclusão do
  Beta nunca é desfeita.

### Parecer da Task (`completionReport`)

Relatório de conclusão da Task (`Back_end/src/lib/tarefas/completion-report.ts`),
usado no e-mail `ticket.execution_completed`. O chamado só resolve quando
todas as Tasks vinculadas estão concluídas (`tickets/task-closure.ts`).

## Biblioteca visual (17)

Helpers em `Back_end/src/lib/email/layout/shell.ts` (navy `#0B1F66`, laranja `#F2531B`,
600px). Usados pelos templates de projeto; cobranca/welcome mantêm shell
compatível.

**React Email:** não adotado — HTML string + helpers existentes bastam;
evitar dependência e reescrita dos templates.

## Feature flag

`EMAIL_TEMPLATE_OVERRIDES_ENABLED` (default false): só afeta envio real dos
eventos FULL_OVERRIDE. Falha de template → CODE_RENDERER; SMTP continua
autoridade de entrega.

## Migrations

| Migration | Conteúdo |
| --- | --- |
| `…210000_space_email_event_config` | SpaceEmailEventConfig |
| `…220000_email_copy_recipients` | EmailCopyRecipient |
| `…230000_space_email_template_override` | SpaceEmailTemplateOverride |
| `…240000_client_functional_email_recipient` | ClientFunctionalEmailRecipient |
| `…180000_email_business_hours_queue` | EmailDeliveryQueue (fila horário comercial) |

Aplicar só em `leadforge_test` / CI. Não migrar `leadforge_dev` nem produção
nesta etapa. Event types de string (`CommercialFlowEvent`) não exigem migration.

## Horário comercial (regra master)

E-mails **automáticos externos** (Client / solicitante / aprovador) só saem
SMTP dentro do expediente da empresa (`CompanyInfo` + feriados +
`CompanyCalendarException` via `getTicketCalendar` /
`tickets/business-calendar`). Fora da janela: fila persistente
`EmailDeliveryQueue` (`WAITING` → cron `/api/cron/email-horario-comercial`).

- Default externo: `BUSINESS_HOURS_ONLY` (`resolveDeliveryPolicy`).
- Exceções explícitas no registry: `IMMEDIATE_ALLOWED`
  (`ticket.approval_requested`, `ticket.approval_escalated`,
  `project.planning_approval_requested`).
- Internos: `INTERNAL_UNRESTRICTED` (equipe/admin) — sem fila.
- TO/CC resolvidos no momento real do envio (`Client.email` /
  FINANCE atual); `eventOccurredAt` ≠ `sentAt`.
- Operação de negócio nunca bloqueia; só o SMTP externo espera.
- Observabilidade: Configurações → E-mails → “Fila — horário comercial”.

Entrada única: `sendAutomaticEmail` (`Back_end/src/lib/email/automatic-delivery.ts`).
Evento com horário: grava a linha da fila primeiro (unique
`tenantId + space + idempotencyKey`) → SEND XOR QUEUE. Dentro do expediente
a mesma chamada faz claim (CAS em `claimedAt`, lease 2 min) e envia; fora,
fica `WAITING` com `scheduledFor` = próxima abertura. Reinício do processo
não perde nada: o estado é só o banco.

Worker (`processEmailDeliveryById`), nesta ordem, antes do SMTP:

1. claim — dois workers no mesmo item: só um envia;
2. revalidação do negócio: `invoice_active` (cobrança só com fatura ainda
   `PENDING`; paga ou cancelada → `CANCELLED`) e `invoice_paid` (recibo só
   com fatura ainda `PAID`);
3. calendário de novo (`evaluateBusinessHours`, mesma fonte da decisão) —
   feriado cadastrado depois reagenda;
4. TO re-resolvido (`recipientHint`): `Client.email` atual; FINANCE =
   destinatário funcional ?? `Client.email`; solicitante do chamado atual.

Falha SMTP: `WAITING` + 15 min, até 5 tentativas; não desfaz o evento de
negócio. Entrega é "pelo menos uma vez": SMTP aceito e queda antes de
`markEmailDeliverySent` pode reenviar após o lease.

### Política por evento externo automático (auditoria)

| Política | Eventos |
| --- | --- |
| `BUSINESS_HOURS_ONLY` (pela fila) | `client.welcome`, `project.created`, `project.documentation_delivered`, `billing.charge_issued`, `billing.payment_confirmed`, `ticket.queue_entered`, `ticket.execution_started`, `ticket.execution_completed` |
| `IMMEDIATE_ALLOWED` (explícito no registry) | `ticket.approval_requested`, `ticket.approval_escalated`, `project.planning_approval_requested` |
| `INTERNAL_UNRESTRICTED` | `ticket.opened` (equipe), `project.review_requested`, `project.approved`, `project.stage_completed` e demais `toRole` de equipe/admin |
| Manual (ação humana, fora da fila) | `proposal.sent`, `contract.sent` — tokens e NO_CC inalterados |

A política vem só do registry (`resolveDeliveryPolicy`): nenhum chamador
consegue se promover a imediato.

### Pendências (não implementadas nesta fase)

- `ticket.decision_approved|rejected|deferred`, `ticket.approval_requester_copy`
  e `ticket.priority_changed` são `BUSINESS_HOURS_ONLY` no registry, mas
  ainda enviam direto por `sendEmail` — migrar para `sendAutomaticEmail`
  junto com os testes de rota.
- Confirmação de abertura ao solicitante fora do horário: `ticket.opened` é
  só da equipe; exige evento, template e ligação novos.
- Emergência: nenhum bypass criado. Depende de um domínio de emergência
  definido pelo negócio (quem declara, quais eventos, trilha).
- UX de envio manual fora do horário (proposta/contrato): hoje sai na hora,
  por decisão humana.

## Segurança

- Escopo tenant + space (+ clientId quando houver).
- Token / poder de ação → NO_CC + SYSTEM_ONLY quando aplicável.
- From fechado por aliases; Reply-To explícito só quando o domínio define.
- smtp-guard bloqueia SMTP real em teste.
- Sem PII de e-mail em `CommercialFlowEvent`.
