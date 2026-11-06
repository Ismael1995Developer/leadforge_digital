# Feature-015 — Assinaturas SaaS (Ciclo 5)

| Campo        | Valor                                                                                                      |
| ------------ | ---------------------------------------------------------------------------------------------------------- |
| Status       | Planejada, aguardando integração de Bug-017, Feature-013 e Feature-014                                     |
| Área         | Back_end / database (Front_End só no incremento 4)                                                         |
| Branch       | `feat/feature-015-assinaturas-saas` (a criar depois dos commits A, B e C)                                  |
| Criado em    | 2026-11-06                                                                                                 |
| Responsável  | proprietário (pedido) / Opus (plano) / Sonnet (execução)                                                   |
| Relacionados | `docs/planning/saas-ecosystem/05`, `06`, `11`, `13`, `14`; Feature-011, 013, 014; `cybersecurity/contas-saas.md` |

## 1. Objetivo

Criar assinaturas SaaS pagas (Plus e Premium) e complementos por produto,
independentes dos contratos e das faturas da agência. O Free permanece
permanente e sem fatura; a promoção de 90 dias continua um benefício sem
cobrança. Nesta feature **nenhuma cobrança real ocorre**: o provedor é
simulado e o modo `live` não existe no código.

## 2. Escopo

- **Entra:** assinatura, cobrança por período, tentativa de pagamento, trilha
  financeira, máquina de estados, direitos derivados, upgrade/downgrade,
  renovação, cancelamento, inadimplência, estorno, webhook, reconciliação.
- **Fica de fora:** escolha do provedor real (D3), política de estorno
  comercial (D4), NFS-e (D5), cobrança proporcional (D21), preço comercial e
  publicação de oferta (D6 comercial), aplicação dos direitos nas rotas do Flow,
  membros da organização, ERP Jurídico/LegisPro, Ciclo 6, trial de 7 dias e
  faturamento da agência (não são tocados).

## 3. Fluxo atual (auditado em 2026-11-06)

| Capacidade | Estado | Evidência |
| --- | --- | --- |
| Versão de oferta imutável | IMPLEMENTADO | `schema.prisma` `SaasOfferVersion`; triggers da migration `20261104220000` |
| Publicar versão em produção | AUSENTE | `publishOfferVersion` (`lib/saas-catalog/repository.ts:96`) só é chamado em teste |
| Preço na oferta | AUSENTE | `parseOfferSnapshot` (`publication.ts:89-127`) descarta campos extras |
| Free e promoção de 90 dias | IMPLEMENTADO | `provisionFreeOrganization` (`repository.ts:356-494`) |
| `resolveEffectiveRights` | IMPLEMENTADO (puro) | `lib/saas-catalog/resolve.ts:196-273`; `generatesInvoice: false` |
| Plus/Premium e complementos | SIMULADO | `CHECK simulated = true` em `SaasPackageAssignment` e `SaasAddonGrant` |
| Mudança de `standing`, expiração | PARCIAL | o resolvedor entende; nada grava nem agenda |
| Upgrade/downgrade, troca de versão | AUSENTE e bloqueado | `packageCode` e vínculo de versão imutáveis por trigger |
| Módulos do pago preservados no downgrade | AUSENTE | só a promoção vencida vira `read_export` (`resolve.ts:283-296`) |
| Direitos aplicados nas rotas do Flow | AUSENTE | único chamador é a tela admin (`repository.ts:831`) |
| Cobrança avulsa Mercado Pago | IMPLEMENTADO | `lib/pagamentos/mercadopago.ts` |
| Webhook assinado e releitura | IMPLEMENTADO | `mercadopago.ts:480-519`, `pagamentos.controller.ts:259-375` |
| Dedupe por `eventId`, janela de `ts` | AUSENTE | — |
| Estorno/chargeback | AUSENTE | `PaymentGateway` sem `refund`; `refunded` cai em `pending` (`mercadopago.ts:53-69`) |
| Recorrência com cobrança automática | AUSENTE | série de faturas por link, flag desligada |

## 4. O que já existe e será reutilizado

| Necessidade | Existente | Decisão |
| --- | --- | --- |
| Catálogo e versão | `lib/saas-catalog` | Estender: `pricing` opcional no snapshot |
| Direitos | `resolveEffectiveRights` | Estender: projetar a assinatura real; `read_export` no fim do pago |
| Trilha de direitos | `SaasGrantEvent` | Reusar; trilha financeira é `SaasBillingEvent` (nova) |
| Provisionamento Free | `provisionFreeOrganization` | Reusar sem alteração |
| Titularidade | `organizationIdForUser` (`lib/client-hub/access.ts`) | Reusar |
| Contador de limite | `rate-limit-store.ts` (`RateLimitBucket`) | Reusar no webhook |
| Locks e idempotência | `pg_advisory_xact_lock` (`crm/stage-lock.ts`), `SELECT … FOR UPDATE`, P2002 | Reusar o padrão |
| Datas de ciclo | `shared/recurrence.ts` (`addMonths` com clamp) | Reusar |
| Fila de e-mail | `EmailDeliveryQueue.idempotencyKey` | Reusar |
| Agendador | `agendador/jobs.ts` | Estender com dois jobs |
| `Invoice` / `Payment` | agência | **Não serve**: acoplado a `Client`, `Contract` e tenant fixo; lido por seis relatórios; editável; reconciliação sem prefixo |
| Provider Framework | `lib/provedores` | **Não serve**: operações de conta, chaveado em `Client`, sem cobrança |

## 5. Arquitetura escolhida

- **D18 (definida):** tabelas SaaS independentes, sem `tenantId`, como o resto de `Saas*`.
- **Peças novas:** `SaasSubscription`, `SaasCharge`, `SaasPaymentAttempt`,
  `SaasBillingEvent` (inc. 1); `SaasRefund` e `SaasSubscriptionItem` (incrementos
  posteriores). Módulo `Back_end/src/lib/saas-billing` e `Back_end/src/saas-billing`.
- **Preço** em `pricing` dentro do snapshot imutável da versão, em centavos
  inteiros; recusado no Free. A fixture INTERNAL_TEST usa valores fictícios.
- **Provedor:** contrato `SaasBillingProvider` (`createCharge`, `getCharge`,
  `cancelCharge`, `refund?`, `verifyWebhook`) e provedor `fake`. Modo
  `SAAS_BILLING_MODE = off | simulated`; `simulated` recusado em produção.
- **Alternativas descartadas:** estender `Invoice` com origem (A); `Payment`
  compartilhado com prefixo (C).

## 6. Regras de negócio

- Preço é calculado só no servidor; o cliente envia `packageCode` e ciclo.
- Free e promoção nunca geram cobrança (`CHECK amountCents > 0`).
- **D25:** a promoção encerra apenas quando a assinatura paga é efetivamente
  ativada (pagamento confirmado). Cobrança pendente não encerra a promoção.
- **D26:** complementos acompanham o período principal, sem proporcionalidade
  até a D21.
- **D27:** data comercial em America/Sao_Paulo; instantes persistidos em UTC.
- Renovação só com assinatura ativa e consentimento válido; a promoção nunca
  renova nem cobra.
- Downgrade e fim de pago não apagam dado: módulos só do pago ficam em
  leitura e exportação.
- Atraso SaaS nunca liga `Client.billingBlocked` e o inverso também vale.
- Régua proposta: D+1 a D+3 `PAST_DUE`, D+4 a D+5 `READ_ONLY`, D+6 `SUSPENDED`
  (editável por versão).

### Máquina de estados

`PENDING_PAYMENT`, `ACTIVE`, `PAST_DUE`, `READ_ONLY`, `SUSPENDED`,
`CANCEL_AT_PERIOD_END`; terminais `ENDED`, `REFUNDED`, `ABANDONED`.
Transição é função pura `transition(state, event, now, policy)`, persistida
sob `pg_advisory_xact_lock('saas-sub:'+id)` e `SELECT … FOR UPDATE`. Evento
fora de ordem vira no-op registrado, nunca exceção. A tabela completa de
eventos está no plano do Opus (`C:\Users\CLIENTE\.claude\plans\pasted-content-id-b210-leadforge-eager-mist.md`, seção 3) e deve ser copiada para este documento ao iniciar o incremento 2.

## 7. Dados e migrations

Migrations apenas aditivas, uma por incremento. Nenhuma altera `Invoice`,
`Payment` ou tabela da agência. A migration do incremento 1 cria as quatro
tabelas, índices parciais (uma assinatura viva por organização e produto; uma
cobrança aberta por assinatura), `UNIQUE (subscriptionId, periodStart)`,
triggers de imutabilidade da cobrança e append-only do evento, e estende a
checagem de versão igual à vinculada. Aplicar com `migrate deploy` depois de
backup; nunca `migrate dev` no `leadforge_dev`.

## 8. Segurança

Guard explícito em toda rota (`requireAuth` com e-mail verificado e 2FA ativo
para o titular; `requireMasterAdmin` no admin; webhook público consciente com
limite de requisições). Corpo do webhook nunca é fonte de verdade: releitura no
provedor. Assinatura com `timingSafeEqual`, janela de ±5 min e fail-closed sem
segredo. Valor divergente não aprova. Payload cru e dado pessoal não são
gravados nem logados (digest e campos permitidos). Segredo só em variável de
ambiente. Transação e lock por assinatura contra duplicidade. Pré-requisitos de
lançamento: SEC-002, 005, 007, 009 e D10 (restore testado).

## 8.1 UX/UI e performance

Só no incremento 4 (telas do painel de cadastro). Estados: carregando, vazio,
erro, sucesso; contraste AA; ação destrutiva (cancelar) com confirmação.

## 9. Etapas de entrega

| Etapa | Objetivo | Arquivos prováveis | Risco | Critério de aceite |
| --- | --- | --- | --- | --- |
| 015.1 | Fundação: schema aditivo, preço no snapshot, `priceCharge` puro | `schema.prisma`, migration, `lib/saas-catalog/publication.ts`, `lib/saas-billing/{types,pricing,validation}.ts` | Médio | migration aditiva; snapshot antigo válido; unique de assinatura viva e de `periodStart` testados; zero alteração em agência |
| 015.2 | Máquina de estados, períodos, direitos, job `saas-assinaturas` | `lib/saas-billing/{state-machine,periods,repository}.ts`, `resolve.ts`, `agendador/jobs.ts` | Alto | toda transição testada; job idempotente; volta ao Free sem perder dado |
| 015.3 | Provedor fake, webhook, inbox, reconciliação | `lib/saas-billing/provider/*`, `webhook.ts`, `reconcile.ts`, `src/saas-billing/*`, `env.ts` | Alto | ciclo completo em teste; replay e corrida sem efeito duplo; zero linha em `Invoice`/`Payment` |
| 015.4 | API do titular e telas | a definir no início | Médio | — |
| 015.5 | Mudança de plano e complementos | a definir | Alto | depende da D21 |
| 015.6 | Publicação controlada de versão e troca de versão | a definir | Alto | cadastro Free funciona num banco real |
| 015.7 | Estorno e chargeback | a definir | Alto | depende da D4 |
| 015.8 | Adaptador do provedor escolhido em sandbox | a definir | Alto | depende da D3 |
| 015.9 | Leitura consolidada e relatório SaaS | a definir | Baixo | — |
| 015.10 | Gate de lançamento; `live` só em PR próprio | — | Crítico | todos os pré-requisitos |

Estimativa dos incrementos 1 a 3: 5 a 7,5 dias de sessões do Sonnet, 3 PRs,
sem custo de infraestrutura nem de provedor.

## 10. Validação

Por incremento: Vitest focado, integração no `leadforge_test` com o
`.env.prospect.test.local` carregado, concorrência com `?connection_limit=3` e
`make check` uma vez antes do commit. O incremento 3 inclui teste ponta a ponta
com relógio injetado. Nada toca SMTP real, Mercado Pago real ou `leadforge_dev`.

## 11. Riscos e pontos em aberto

- **Abertas:** D3 (provedor), D4 (estorno), D5 (NFS-e), D21 (upgrade no meio
  do ciclo). O plano funciona sem elas até o incremento 3.
- **Pré-requisitos de lançamento herdados do Ciclo 4:** isolamento dos logs de
  autenticação SaaS; contrastes WCAG AA remanescentes; Node 20 no CI; projetos
  não anunciados no Hub; navegação e logout do Hub.
- Nenhuma versão de oferta é publicável em produção hoje (015.6).
- `loadEffectiveRights` recusa linha com `simulated = false`; a projeção da
  assinatura real precisa conviver com a simulada sem a tocar.

## 12. Andamento

| Data | Etapa | Entregue | PR | Observação |
| ---- | ----- | -------- | -- | ---------- |
| 2026-11-06 | Planejamento | Auditoria, plano do Opus, decisões D18 e D25 a D27 registradas, este documento | — | Sem código, sem migration. Início depende da integração dos commits A, B e C |
