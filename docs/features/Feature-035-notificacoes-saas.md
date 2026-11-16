# Feature-035 — Notificações de negócio do SaaS no painel da agência

| Campo        | Valor                                                                 |
| ------------ | --------------------------------------------------------------------- |
| Status       | Em execução                                                           |
| Área         | Back_end (`lib/saas-notifications`, notificações) + Front_End (sino)  |
| Branch       | `feat/feature-035-notificacoes-saas` (empilhada sobre o Bug-030)      |
| Criado em    | 2026-11-16                                                            |
| Responsável  | dono (pedido) / Claude (execução)                                     |
| Relacionados | Bug-030 (webhook), Feature-033 (cobrança live), plano aprovado em 2026-11-16 |

## 1. Objetivo

A equipe da LeadForge passa a ver no sino (e, se quiser, por e-mail) o que
acontece com os clientes SaaS: cadastro, pagamento, Pix pendente/vencido,
recusa de cartão, pedido de estorno, assinatura encerrada e a ponte do LegisPro.
Hoje só aparece "Falha crítica" — que, para pagamento do SaaS, nem era falha
(Bug-030).

## 2. Escopo

- **Entra:** tipos `saas.*` estáveis, categoria configurável, e-mail opt-in,
  link interno, deduplicação, emissão depois do commit (nunca derruba a ação).
- **Fica de fora:** pedido de cancelamento pelo cliente (não existe fluxo;
  decisão do dono: só o cancelamento efetivado), Telegram (sem canal para isso),
  push que pede permissão sozinho.

## 3. Fluxo atual

- `logCritical` → `alertOnCritical` (`observability/critical-alert.ts:77`) é o
  único aviso do SaaS no sino, para os donos do tenant.
- Nenhum `createNotification` em `saas-billing`, `saas-signup` ou
  `saas-legispro-bridge`; só trilha (`logCommercialEvent`) e e-mails ao titular
  (`saas-billing/mail.ts`).

## 4. O que já existe e será reutilizado

| Necessidade | Existente | Decisão |
| --- | --- | --- |
| Criar sem duplicar | `createNotificationsIdempotent` (`notificacoes/repository.ts:102`) | usar |
| Preferência | `NOTIFICATION_CATEGORIES`, `filterUsersWithNotificationEnabled` | estender (2 categorias) |
| E-mail opt-in | `User.emailNotifications` + `EMAIL_EVENTS` + `claimDelivery` | estender |
| Destinatários | consulta de donos em `critical-alert.ts:77-86` | extrair para `tenant/owners.ts` |
| Rótulo do plano | `loadPackageLabels` | usar |
| Varredura de cobrança | `runBillingNotices` (`mail.ts:234`) e `notifyBillingAfterChange` | seguir o mesmo molde e os mesmos gatilhos |
| Precedente | `saas.churn_risk` (`saas-risk/repository.ts:140`) | mesmo `entityType` |

## 5. Arquitetura escolhida

Módulo novo `Back_end/src/lib/saas-notifications/` (`types.ts`, `recipients.ts`,
`notify.ts`, `billing.ts`), puro TS com Prisma injetado:

- `listAgencySaasRecipients()` — donos humanos ativos do tenant da agência
  (`getDefaultTenantId()`) + Masters humanos ativos, sem repetir (decisão do dono).
- `notifySaasEvent()` — preferência → uma notificação por destinatário
  (`dedupKey` = `<base>:<userId>`, espaço `marketing`), `metadata.href` por pessoa
  (Master → `/dashboard/saas/organizacoes/:id`; dono não Master → `/dashboard`),
  `metadata.severity`; e-mail para quem optou. Nunca lança.
- `runSaasBusinessNotices()` — varredura idempotente ao lado de
  `runBillingNotices`: pago, Pix pendente, Pix vencido, recusa, encerramento.

| Tipo | Chave | Severidade | Padrão |
| --- | --- | --- | --- |
| `saas.signup_completed` | `saas:signup:{orgId}` | info | ligado |
| `saas.subscription_paid` | `saas:paid:{chargeId}` | info | ligado |
| `saas.pix_pending` | `saas:pix-pending:{chargeId}` | aviso | desligado (categoria própria) |
| `saas.pix_expired` | `saas:pix-expired:{attemptId}` | aviso | ligado |
| `saas.payment_failed` | `saas:pay-fail:{attemptId}` | aviso | ligado |
| `saas.refund_requested` | `saas:refund:{refundRequestId}` | alto | ligado |
| `saas.subscription_cancelled` | `saas:cancel:{subId}:{status}` | alto | ligado |
| `saas.legispro_provisioned` | `saas:legispro:{orgId}:ok` | info | ligado |
| `saas.legispro_provision_failed` | `saas:legispro:{orgId}:fail:{dia}` | alto | ligado |

Alternativas descartadas: emitir dentro da transação de cobrança (efeito
colateral não pode derrubar pagamento); só Masters (o pedido nomeia os donos).

## 6. Regras de negócio

- Nunca o cliente final, nunca agente de IA; o titular segue só com `mail.ts`.
- Sem CPF, e-mail, telefone, token ou id do Mercado Pago no texto/metadados.
- Troca de forma de pagamento (`method_changed`/`link_expired`) não é falha.
- `system.critical` continua sem preferência e só para falha técnica real.

## 7. Dados e migrations

Não há migration: `Notification.type` é texto livre e a preferência é por chave.

## 8. Segurança

Sem rota nova. Destinatários resolvidos no servidor; texto sem dado pessoal;
falha de notificação vira `logWarn`, nunca CRITICAL nem exceção para o caller.

## 8.1 UX/UI e performance

`NotificationBell`: link por `metadata.href` para `saas_organization` e ponto
de cor por severidade. Diálogo de preferências mostra as categorias novas sem
mudança. Consultas da varredura limitadas (`take`) e restritas à assinatura
quando disparadas por um pagamento.

## 9. Etapas de entrega

| Etapa | Objetivo | Critério de aceite |
| --- | --- | --- |
| 035.1 | Destinatários, `notifySaasEvent`, categorias, e-mail opt-in | testes de destinatário/preferência/e-mail |
| 035.2 | Emissão: cadastro, varredura de cobrança, estorno, ponte | uma notificação por evento, sem duplicar |
| 035.3 | Sino: link e severidade | teste do componente |

## 10. Validação

Integração no `leadforge_test` (destinatários, preferência, dedupe, e-mail com
`@backend/lib/email/sender` mockado), teste do sino, `make check` completo.

## 11. Riscos e pontos em aberto

- Notificação de evento antigo: a varredura olha só 7 dias (pago) e 3 dias
  (falhas), como `runBillingNotices`, para o primeiro deploy não despejar avisos
  velhos.

## 12. Andamento

| Data | Etapa | Entregue | PR | Observação |
| ---- | ----- | -------- | -- | ---------- |
| 2026-11-16 | — | Plano aprovado (plano conjunto Bug-030/035/036) | — | — |
| 2026-11-16 | 035.1 | `tenant/owners.ts` (consulta de donos extraída do `critical-alert`), `saas-notifications/notify.ts` (destinatários, preferência, `metadata.href`/`severity`, e-mail opt-in `saas.business` deduplicado por `NotificationDelivery`), categorias `saas.pix_pending` (desligada) e `saas` | — | `brl`/`billingBrand` foram para `saas-billing/format.ts` (evita ciclo com `mail.ts`) |
| 2026-11-16 | 035.2 | `saas-notifications/events.ts`: varredura `runSaasBusinessNotices` (pago, Pix pendente/vencido, recusa, encerramento) chamada por `notifyBillingAfterChange` e pelo job `saas-assinaturas`; cadastro (`provision.ts`), estorno pedido (`requestRefundAsHolder`), ponte (`sync.ts`, que passa a devolver `ownerEmailSent`) | — | — |
| 2026-11-16 | 035.3 | Sino: "Ver no painel" para `saas_organization` (só caminho `/dashboard…`) e ponto por severidade (`saasNotification.ts`) | — | — |
