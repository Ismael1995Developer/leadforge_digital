# Central de E-mails — documentação técnica

Mapa da fundação até a Etapa 17 (projetos, financeiro ampliado, legados,
templates e biblioteca visual). Complementa `docs/architecture.md`
(linha SMTP / `src/lib/email`). Não substitui o README legado
(`src/lib/email/README.md` / `doc/CONFIGURACAO_EMAIL.md`).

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
| Layout visual compartilhado | `src/lib/email/layout/shell.ts` (`emailShell`, `emailButton`, `emailInfoRow`) |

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

### Legados no registry (Etapa 15)

`auth.password_reset` (NO_REPLY, NO_CC), `activity.missing_task`,
`retention.archived`, `editorial.reminder`, `report.manual`,
`jornada.report`, `site.contact`, `site.notification`,
`intake.solar_*`, `intake.ultratech_*`, `email.settings_test`.

Envios existentes preservados; `senderProfile` aplicado onde seguro.
Sem novos crons / marketing.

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

## Biblioteca visual (17)

Helpers em `src/lib/email/layout/shell.ts` (navy `#0B1F66`, laranja `#F2531B`,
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

Aplicar só em `leadforge_test` / CI. Não migrar `leadforge_dev` nem produção
nesta etapa. Event types de string (`CommercialFlowEvent`) não exigem migration.

## Segurança

- Escopo tenant + space (+ clientId quando houver).
- Token / poder de ação → NO_CC + SYSTEM_ONLY quando aplicável.
- From fechado por aliases; Reply-To explícito só quando o domínio define.
- smtp-guard bloqueia SMTP real em teste.
- Sem PII de e-mail em `CommercialFlowEvent`.
