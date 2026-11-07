# Feature-015 — Assinaturas SaaS (Ciclo 5)

| Campo        | Valor                                                                                                      |
| ------------ | ---------------------------------------------------------------------------------------------------------- |
| Status       | Em execução: 015.1 a 015.5 implementadas (015.1–015.4 no PR #519; 015.5 sem commit)                                               |
| Área         | Back_end / database (Front_End só no incremento 4)                                                         |
| Branch       | `feat/feature-015-assinaturas-saas` (criada a partir de `29f9a19c`)                                  |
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
Transição é função pura `transition(state, event, now, policy)`
(`lib/saas-billing/state-machine.ts`), persistida sob
`pg_advisory_xact_lock('saas-sub:'+id)` com o estado relido depois da trava.
Evento recusado é gravado na trilha como `rejected:<motivo>` (com a mesma chave
de deduplicação) e não derruba o chamador. O banco repete as transições legais
(migration `…saas_subscription_state_machine`).

| De | Evento | Para | Observação |
| --- | --- | --- | --- |
| `pending_payment` | `PAYMENT_CONFIRMED` | `active` | período da cobrança paga; efeitos `package_activated` e `promotion_forfeited` (D25) |
| `pending_payment` | `CHARGE_EXPIRED` ou `CANCEL_REQUESTED` | `abandoned` | cobrança aberta vira `expired` ou `void` |
| `active` | `PERIOD_ENDED_UNPAID` (tempo) | `past_due` | acesso pleno de D a D+3 |
| `past_due` | `GRACE_ELAPSED` (D+4) | `read_only` | leitura e exportação |
| `read_only` | `READ_ONLY_ELAPSED` (D+6) | `suspended` (motivo `delinquency`) | módulos pagos só leem e exportam |
| `suspended` por inadimplência | `SUSPENSION_ELAPSED` (D+36) | `ended` | volta ao Free, dados preservados; só este motivo encerra sozinho |
| `active`, `past_due`, `read_only`, `suspended` | `PAYMENT_CONFIRMED` da renovação | `active` | período contíguo; sem cobrar dobrado |
| `active` | `CANCEL_REQUESTED` | `cancel_at_period_end` | usa até o fim |
| `cancel_at_period_end` | `CANCEL_REVOKED` (antes do fim) | `active` | |
| `cancel_at_period_end` | `PERIOD_END_REACHED` | `ended` | pagamento nesse estado é recusado |
| `active` | `DOWNGRADE_SCHEDULED` | `active` | só premium para plus, vale na renovação |
| pago | `REFUND_CONFIRMED` | `refunded` | só da cobrança do período vigente; de período antigo vira histórico e pendência; janela e valor (D4) ficam com quem chama |
| pago | `CHARGEBACK` | `suspended` (motivo `chargeback`) | sem apagar nada; não encerra nem reativa sozinho |
| pago | `ADMIN_SUSPEND` | `suspended` (motivo `admin`) | idem |
| `suspended` por chargeback ou admin | `ADMIN_REINSTATE` | `active` | decisão humana com autor Master admin e motivo gravados (`SaasAdminAction`, uso único); pagamento não levanta |
| qualquer | `UPGRADE_REQUESTED` | recusado | D21 pendente |
| terminal | qualquer | recusado | `ended`, `refunded` e `abandoned` não reabrem |

Direitos (D2, D25): `loadEffectiveRights` projeta a assinatura com
`standing.ts`. O estado efetivo é o mais restritivo entre o gravado e o que o
relógio exige, então um job atrasado não estende o acesso. Só vale assinatura
com cobrança paga cobrindo o período vigente. Pendente ou abandonada não
concede nada e não encerra a promoção; ativada paga encerra a promoção para
sempre. Quando o direito pago acaba (suspensão, fim, estorno) ou cai de
Premium para Plus, os módulos do pacote anterior ficam em leitura e exportação,
sem criar. Nada é apagado.

Calendário (D27): `calendar.ts` e `periods.ts`. Períodos começam e terminam
na meia-noite de São Paulo e saem da data âncora (31/01 → 29/02 → 31/03);
persistência em UTC. Complementos (D26) não têm período próprio: quando
entrarem (015.5) usam o do pacote, sem proporcional.

Job `saas-assinaturas` (`runSubscriptionJob`): só roda com
`SAAS_BILLING_MODE=simulated` e nunca em produção; desligado não abre
transação. **Não está** em `agendador/jobs.ts` nem tem rota de cron: ligar o
relógio fica para depois da 015.3.

### 015.3 — simulação financeira segura

- **Motivo da suspensão** (`SaasSubscription.suspensionReason`, obrigatório se, e
  somente se, suspensa): `delinquency`, `chargeback` ou `admin`. Prioridade:
  chargeback > admin > inadimplência. Só a inadimplência encerra em D+36 e só ela
  reativa com pagamento; as outras exigem `ADMIN_REINSTATE` (ou estorno). O banco
  recusa `suspended → ended` fora da inadimplência.
- **Pagamento que não pôde ser aplicado** (assinatura terminal, cancelamento
  pendente, suspensão sob revisão, cobrança fechada, período já vencido, valor
  divergente) grava o evento `rejected:<motivo>` e abre uma pendência em
  `SaasReconciliationItem`. Nunca reativa.
- **Provedor** (`provider/types.ts`): `createCharge`, `getCharge`, `cancelCharge`,
  `verifyWebhook`. Só existe o `FakeSaasBillingProvider`, em memória, sem rede,
  sem credencial e sem débito. Sem `live`.
- **Webhook** (`webhook.ts`, sem rota HTTP): `receiveWebhook` verifica o HMAC
  (`x-saas-signature: t=<s>,v1=<hex>`, `HMAC(segredo, "<t>.<corpo>")`) antes de
  ler o corpo, recusa evento fora de ±5 min e guarda só identificador, tipo,
  instante assinado e digest (`SaasWebhookEvent`, chave única por provedor e
  evento). `processReceivedEvents` relê o estado no provedor, aplica sob trava e
  marca o evento. Evento duplicado ou fora de ordem é inócuo. Uma rota pública
  exige `rawBody` no bootstrap do Nest, mudança transversal que fica para o
  provedor real (D3).
- **Tentativas** (`payments.ts`, `SaasPaymentAttempt`): gravadas antes da chamada
  externa, com chave de idempotência; uma em andamento por cobrança; valor e
  moeda iguais aos da cobrança (trigger). `reconcileAttempts` relê o provedor e
  retoma tentativa sem identificador. Webhook e conciliação convergem em
  `applyProviderState`, com a mesma chave de deduplicação do pagamento.
- **Nada ativo:** nenhum job financeiro no agendador e nenhuma rota.

#### Início do primeiro período (análise da 015.3)

Hoje a primeira cobrança congela o período no dia do pedido e a ativação o
copia. Pagar até `firstChargeDueDays` (3) depois custa ao cliente até 3 dias do
primeiro mês. O limite é conhecido, o preço é o do período inteiro e nenhuma
cobrança é alterada. **Não foi alterado**, porque iniciar o período na
confirmação exigiria:

1. criar a cobrança do período só na confirmação (a cobrança precisa existir
   antes, para o provedor cobrar um valor e uma data), ou
2. anular e recriar a cobrança paga com outro período (viola a imutabilidade do
   que foi cobrado), ou
3. esticar o fim do primeiro período pelos dias de atraso (quebra a âncora da
   série e o D27).

Recomendação: manter como está (opção atual) até o proprietário decidir; se a
perda de até 3 dias incomodar, reduzir `firstChargeDueDays` por oferta é a
mudança menor.

### Correções da auditoria 015.1–015.3 (migration `20261107120000_saas_billing_audit_hardening`)

Auditoria de 2026-11-06 (Opus). Todos os achados abaixo têm teste de regressão
em `payments.integration.test.ts` e `mode.test.ts`.

| Achado | Correção |
| ------ | -------- |
| M1 apagar o livro com `SET saas.maintenance` | `saas_ledger_reject_mutation()` sem desvio em `DELETE` de assinatura, cobrança, evento, tentativa, webhook, conciliação e autorização; `UPDATE` de evento; gatilho de comando `BEFORE TRUNCATE` em cada tabela do livro. O desvio continua só no catálogo (direitos, sem dinheiro). A limpeza de teste usa `session_replication_role = replica` (`ledger-test-support.ts`), atrás de `requireTestDatabaseUrl()` |
| M2 estorno de período antigo | `applySubscriptionEvent` preserva a identidade da cobrança: estorno ou chargeback de cobrança que não cobre o período vigente vira histórico (status da cobrança), evento `rejected:charge_not_current` e pendência `non_current_reversal_review`. A assinatura atual não muda. O chargeback da cobrança vigente continua suspendendo (política de revisão preservada). Estorno ou chargeback com a assinatura já terminal segue o mesmo caminho |
| B1 transições por SQL | Cobrança: matriz `open→paid/void/expired`, `paid→partially_refunded/refunded/charged_back`, `partially_refunded→refunded/charged_back`; `paid` exige tentativa aprovada do mesmo valor com identificador externo. Assinatura: voltar de `past_due`, `read_only` ou inadimplência a `active` exige período novo (que já exige cobrança paga); voltar de chargeback ou suspensão administrativa consome uma `SaasAdminAction` (Master admin humano e ativo conferido no banco, motivo ≥ 10 caracteres, uso único, imutável). Sem parâmetro de sessão como prova |
| B2 webhook sem saída | Ao esgotar as 5 tentativas abre `webhook_processing_failed`; o código gravado é `<causa>:<código do erro>`, nunca a mensagem. O reprocessamento (webhook ou `reconcileAttempts`) usa as mesmas chaves de pagamento e segue idempotente |
| B4 modo por parâmetro | `effectiveSaasBillingMode` é o único ponto de decisão: `NODE_ENV=production` dá `off` também quando o chamador passa `simulated`. Vale para pagamento, conciliação, webhook, job e provedor |
| B3 pré-condições | Abaixo |
| B5 `holderUserId` | Abaixo |

Pagamento sem tentativa aprovada também é recusado pelo código
(`payment_not_evidenced`, com pendência `payment_not_applied`), antes de o banco
precisar recusar.

#### Pré-condições das migrations (B3)

Aplicar em ordem: `20261106120000`, `20261106180000`, `20261106230000`,
`20261107120000`. Todas aditivas e com `down.sql`.

- 015.1: nenhuma. Cria tabelas novas.
- 015.2: `SaasCharge.packageCode` e `billingCycle` são `NOT NULL` sem default.
  **Exige `SaasCharge` vazia**; se houver linha, a migration falha sem alterar
  nada. Em banco que já tenha cobrança SaaS, trocar por coluna nullable, backfill
  a partir da assinatura e só então `NOT NULL` (migration nova, nunca editar esta).
- 015.3: o CHECK `suspensionReason` ⇔ `status = 'suspended'` **exige nenhuma
  assinatura suspensa**; se houver, falha alto. Mesmo tratamento: coluna,
  backfill de `delinquency`, depois o CHECK.
- Correção da auditoria: sem pré-condição de dados; só exige as três anteriores.
- Verificado em 2026-11-07: `leadforge_test` estava na `20261105200000`, sem
  nenhuma tabela financeira SaaS; as quatro foram aplicadas só nele, sem
  divergência entre `schema.prisma` e as migrations. `leadforge_dev` e produção
  não foram tocados.

#### Privilégios e gatilhos do livro (M1)

O banco recusa `DELETE`, `UPDATE` (onde proibido) e `TRUNCATE` por gatilho, mas
**quem é dono da tabela ou superusuário pode desativar gatilho** (`ALTER TABLE …
DISABLE TRIGGER`, `session_replication_role = replica`). Isso não se resolve com
código de migration: em produção a aplicação deve conectar com um papel sem
propriedade das tabelas e sem superusuário, só com `SELECT/INSERT/UPDATE`, e a
migration roda com outro papel. Esta fase não altera papéis da VPS; fica como
pré-requisito de lançamento (junto de D10). O teste
`os gatilhos do livro existem, estão ligados…` detecta gatilho desativado
(`tgenabled <> 'O'`) ou trocado pela função com desvio.

#### Titular da assinatura (B5)

`SaasSubscription.holderUserId` continua sem chave estrangeira. O livro SaaS é
independente da tabela global de usuários (D18) e uma FK `RESTRICT` bloquearia a
exclusão de usuário e acoplaria os dois. A titularidade completa (e-mail
verificado, 2FA, vínculo usuário–organização) e o hash da cotação visto pelo
cliente são validados na **015.4**, na borda da API do titular. A única FK
lógica nova é a de `SaasAdminAction.actorUserId`, conferida por gatilho na
inserção (Master admin humano e ativo), sem FK física.

### 015.4 — APIs do titular em modo simulado

Sem tela e sem migration. Tudo atrás de `SAAS_BILLING_MODE=simulated` e fora de
produção: com o padrão (`off`), as quatro rotas respondem 404 (`NOT_FOUND`).
Nenhuma rota de webhook, nenhum checkout real, nenhum Mercado Pago, nenhum job.

| Rota | Método | Para quê | Exige |
| ---- | ------ | -------- | ----- |
| `/api/saas/assinaturas/cotacao` | GET | cotação do servidor para pacote e ciclo (`productKey`, `packageCode`, `billingCycle`) | sessão, e-mail verificado |
| `/api/saas/assinaturas` | GET | assinaturas da organização do titular, cobrança aberta e resumo de direitos | sessão, e-mail verificado |
| `/api/saas/assinaturas` | POST | contrata: assinatura `pending_payment` e a 1ª cobrança, **sem direito** | sessão, e-mail verificado, 2FA ativo, `Idempotency-Key`, CSRF |
| `/api/saas/assinaturas/simulacao` | POST | resposta do provedor FALSO (`approved`/`pending`/`rejected`) à cobrança aberta | idem contratar |

Autenticação e autorização (`holder.ts`): sessão de login (nunca chave de API);
usuário ativo, humano, não Master; e-mail verificado; 2FA ativo para contratar
e simular (consultar não exige). A organização vem do vínculo do cadastro Free
(`organizationIdForUser`), nunca do corpo. A assinatura de outra organização
responde como inexistente. Limite de requisições por usuário e por rota
(`consumeSharedRateLimit`). CSRF (`request-guard.ts`): corpo `application/json`,
`Origin` igual a uma origem configurada (loopback só fora de produção) e nenhum
`Sec-Fetch-Site` cross-site.

Cotação e consentimento (`quote.ts`): o servidor monta a cotação do snapshot
congelado da versão da organização e devolve `quoteHash` (SHA-256 sobre
organização, produto, versão, pacote, ciclo, valor, moeda, versão dos termos e
emissão) e a emissão. Ao contratar, o navegador devolve hash, emissão e
`consent.accepted: true` com a versão dos termos; o servidor refaz a cotação e
compara em tempo constante. Vence em 15 minutos; cotação vencida, de outra
organização, de outra versão ou com valor diferente é recusada (`QUOTE_EXPIRED`,
`QUOTE_MISMATCH`). O hash vira o `consentQuoteHash` e a versão dos termos vai
para a trilha. O valor da cobrança sempre sai de `priceCharge`; o corpo não
aceita valor, moeda, desconto nem organização (schema estrito). A versão dos
termos (`internal-test-2026-11`) é de teste interno, não é texto comercial.

Replay e concorrência: `Idempotency-Key` obrigatória (16–100 caracteres seguros)
vira a chave de idempotência da assinatura; repetir devolve a mesma, a mesma
chave com outro pacote ou outra cotação é `IDEMPOTENCY_CONFLICT`; duas
contratações com chaves diferentes na mesma organização e produto: uma vence, a
outra recebe `ALREADY_SUBSCRIBED` (lock advisory + índice parcial). Cotação
vencida exige nova cotação e nova chave.

Simulação: usa o provedor falso do registro e o mesmo caminho da conciliação
(`startPayment` + `reconcileAttempts` → `applyProviderState`); nenhum atalho
concede direito. `pending` e `rejected` não ativam; só `approved` com valor
igual ativa, e o direito aparece em `loadEffectiveRights`. Repetir `approved`
não paga duas vezes (`no_open_charge`).

Pendências desta fase: sem tela; sem oferta publicada com preço em banco real
(a cotação responde "oferta indisponível"); o provedor falso é em memória, então
a simulação só vale no processo que a atendeu; os termos reais e o texto de
consentimento ficam para a revisão jurídica.

### 015.5 — mudança de plano (D21) e complementos (D26)

Migration `20261108120000_saas_plan_changes_addons` (com `down.sql`), aditiva.
Pré-condição: as migrations até `20261107120000` aplicadas; nada em linhas
existentes impede a aplicação (o CHECK trocado é mais frouxo que o anterior).
O `down.sql` só vale com as tabelas novas vazias e sem pacote agendado para
upgrade.

**Mudança de plano (Plus ⇄ Premium).** A decisão D21 vigente é "a faixa nova
vale no próximo período, sem proporcionalidade". O agendamento usa
`pendingPackageCode`; o evento da máquina de estados passou de
`DOWNGRADE_SCHEDULED`/`UPGRADE_REQUESTED` para `PLAN_CHANGE_SCHEDULED` e
`PLAN_CHANGE_CLEARED` (contrato alterado de propósito, testes atualizados).
A cobrança do próximo período nasce com o pacote agendado e o preço do snapshot;
o direito do destino só chega quando ela é paga (a régua de atraso segue
valendo e nunca libera o destino). Cobrança anterior e período vigente não
mudam. Registro append-only em `SaasSubscriptionChange`: tipo, origem e
destino, autor, data, versão, período efetivo, hash da cotação aceita e chave de
idempotência; só o status avança (`scheduled` → `applied`, `cancelled` ou
`superseded`). Um agendamento por assinatura (índice parcial). Pedir de novo
com outro destino substitui o anterior e mantém o histórico (com dois pacotes o
caminho de substituição é inalcançável hoje; fica pronto para mais pacotes).
Desfazer o agendamento também fica no histórico.

**Trava.** Depois que a cobrança do próximo período existe em aberto, o preço
dela está congelado: mudança de plano e de complemento respondem
`CHANGE_LOCKED` até ela ser paga (ou a assinatura sair do estado ativo). A mesma
regra vale na cotação.

**Complementos.** Definidos no snapshot da versão (`pricing.addons`):
identificador próprio, tipo (`add` soma cota, `grant` liga módulo avulso),
preço mensal e anual em centavos, e os pacotes com que é compatível. Preço de
teste fica só nos testes; nenhuma oferta é publicada. `SaasSubscriptionAddon`
guarda cada contratação (`scheduled` → `active` → `removal_scheduled` →
`ended`, ou `cancelled`); nada é apagado. Um complemento vivo por organização,
produto e chave. Só assinatura paga e ativa contrata; organização só Free não
tem complemento. A contratação e a remoção valem no próximo período: o
complemento entra como linha `addon.<chave>.<ciclo>` da cobrança seguinte e só
vira `active` quando essa cobrança é paga (o banco confere a linha na cobrança
paga). Remover mantém o direito até o fim do período pago e sai da cobrança
seguinte; remover um complemento ainda não cobrado cancela o agendamento.
Complemento incompatível com o pacote do período não se contrata, não se
renova, e mudar para um plano em que ele não cabe exige removê-lo antes. O
complemento acompanha a assinatura: sem pacote operando (leitura, suspensão,
fim) ele não soma limite; o dado permanece (D2). Assinatura terminal fecha os
agendamentos e encerra os complementos, sem apagar histórico.

**Integridade no banco.** `SaasCharge`: o valor do pacote continua sendo o do
snapshot e cada linha `addon.*` precisa bater com o preço do snapshot, ser
compatível com o pacote cobrado e estar contratada na assinatura. As duas
tabelas novas usam a função do livro sem desvio de apagar, com gatilho de
`TRUNCATE`. Mudança só nasce em assinatura ativa, na versão da assinatura e para
o período que começa em `currentPeriodEnd`.

#### Correções da auditoria da 015.5 (migration `20261109120000_saas_015_5_audit_fixes`)

Auditoria do Opus em 2026-11-08; cada achado foi reproduzido antes da correção
(script fora do repositório, banco descartável) e tem teste de regressão em
`self-service.integration.test.ts`.

| Achado | Correção |
| ------ | -------- |
| A1 renovação travada | `cancelPlanChange` recusa com `ADDON_INCOMPATIBLE` ("remova antes") se algum complemento vivo não cabe no pacote vigente, antes de qualquer escrita. Falha de regra ao criar a cobrança de renovação vira pendência `renewal_charge_failed` (uma por período) em vez de erro mudo do job |
| A2 plano perdido | Zerar o pacote agendado por outro caminho (`CANCEL_REQUESTED`) fecha o registro como `cancelled`; o histórico fica coerente depois de `CANCEL_REVOKED` e o índice de um agendamento não trava |
| A3 período vencido | Mudança, cancelamento de mudança e complemento são recusados quando `now >= currentPeriodEnd` (cotação e execução) |
| A4 idempotência | A API consulta o registro pela chave antes de validar a cotação: repetir o mesmo pedido devolve o resultado original sem escrever, mesmo com cotação vencida ou período já renovado; mesma chave com outra cotação é conflito. Cancelar complemento ainda agendado grava `addon_remove` já resolvido, com a chave |
| A5 complemento sem cobertura | Antes de pagar uma cobrança, o complemento ativo que ela não traz é encerrado com evento `addon_ended_uncovered` e pendência `addon_not_covered`, sem conceder direito indevido. O banco recusa marcar a cobrança como paga com complemento ativo descoberto (`saas_charge_addon_coverage`) |

Pré-condição da migration: as anteriores aplicadas; não há coluna nova nem CHECK
sobre linhas existentes. Reversão: `down.sql` (os dois valores novos do enum
ficam, sem efeito).

**A6 (não corrigido, risco baixo).** `SaasSubscriptionAddon.changeId` não tem
chave estrangeira e `pendingPackageCode` aceita valor por SQL direto sem
registro de mudança. Ambos só mexem em preço e pacote da próxima cobrança, que
vêm do snapshot, e o direito continua exigindo cobrança paga. Tratamento
recomendado: FK `changeId` para `SaasSubscriptionChange` (aditiva, as tabelas
são novas) e, se houver necessidade de prova mais forte, um gatilho que exija
registro `scheduled` para qualquer `pendingPackageCode` novo; pode entrar na
015.6 junto da troca de versão.

**APIs (modo simulado, dark por padrão).**

| Rota | Método | Para quê |
| ---- | ------ | -------- |
| `/api/saas/assinaturas/alteracoes/cotacao` | GET | cotação de `plan_change` ou `addon_add` (preço do destino, total previsto da próxima cobrança, período efetivo, hash) |
| `/api/saas/assinaturas/alteracoes` | POST | `plan_change`, `plan_change_cancel`, `addon_add`, `addon_remove` |

Mesmos guardas da 015.4: sessão, e-mail verificado, 2FA para mudar, titular
resolvido no servidor, CSRF, limite por usuário, `Idempotency-Key`, corpo
estrito (sem organização, valor, moeda ou desconto). `plan_change` e
`addon_add` carregam a cotação (hash e emissão) e o aceite dos termos vigentes;
remover e desfazer não alteram preço e não levam cotação. A assinatura de outra
organização responde como inexistente. A visão de status ganhou mudança
pendente, complementos e os últimos pedidos (sem autor, hash ou chave).

**Limites desta fase.** Sem tela. Remover um complemento
agendado para saída não pode ser desfeito (contrata-se de novo depois que sair).
Complemento só tem preço mensal e anual como o pacote; não há desconto.

### 015.6 — publicação controlada e transição entre versões de oferta (PLANO, não implementado)

Plano do Opus em 2026-11-09, sobre o código do commit `b430bcd7`. Nada abaixo
está implementado; a execução depende de aprovação e das decisões D28–D31.

#### 015.6.1 — fundação do versionamento (IMPLEMENTADA, sem troca de versão)

Migration `20261110120000_saas_offer_release_and_charge_version` (com
`down.sql`), aditiva. **Nenhuma organização, assinatura ou cobrança muda de
versão nesta etapa.**

- **Publicar não libera.** `SaasOfferRelease` (só inserção) diz qual versão o
  cadastro Free entrega (`lib/saas-catalog/release.ts`: `releaseSignupVersion`,
  `withdrawSignupRelease`, `currentSignupRelease`). Vale a linha de maior `seq`
  por produto e canal; sem liberação, ou com a última retirada, o cadastro
  responde `LIMITS_NOT_APPROVED` ("nenhuma versão liberada para o cadastro"). O
  cadastro (`completeFreeSignup`) deixou de usar "a versão publicada mais
  recente". Quem já foi provisionado mantém a versão de origem.
- **Quem libera.** Master admin humano, ativo e com 2FA, conferido na função e
  de novo pelo gatilho do banco (que é quem manda), com motivo escrito (≥ 10
  caracteres). Só versão publicada e sem preço comercial aprovado
  (`pricing.stage` ausente ou `internal_test`); `approved` é recusado no banco
  (D6 segue pendente). Sem rota, tela ou script: a porta de entrada
  operacional (script ou endpoint administrativo) é decisão da 015.6.2/015.6.3.
- **Versão na cobrança.** `SaasCharge.offerVersionId` (obrigatória, FK,
  congelada pelo gatilho). O banco exige que seja a versão da assinatura e
  confere o preço (pacote e complementos) contra o snapshot dessa versão. A
  aplicação grava a versão na assinatura e na renovação.
- **Direitos (`loadEffectiveRights`).** O histórico que decide D25 (promoção não
  reabre) e D2 (módulos do Premium pago ficam em leitura e exportação) passa a
  ser lido por organização e produto, em qualquer versão. O direito vigente só
  vem de assinatura viva da versão vinculada; assinatura viva de outra versão
  falha fechada (`SCOPE_MISMATCH`), sem conceder nada. Hoje esse estado não é
  criável por nenhum fluxo.
- **A6 fechado.** FK `SaasSubscriptionAddon.changeId` → `SaasSubscriptionChange`.
  Duas constraint triggers `DEFERRABLE INITIALLY DEFERRED` conferem, no commit,
  que todo `pendingPackageCode` tem um `plan_change` agendado para o mesmo
  destino e que todo `plan_change` agendado bate com o `pendingPackageCode`. Em
  qualquer ordem dentro da transação; sem lock novo.
- **Locks.** Nenhum lock novo. Ordem real conferida: `saas-sub:<id>` (billing,
  webhook, conciliação, mudanças); `saas-sub-intent:<org>:<produto>` só na
  criação da assinatura, sem pegar `saas-sub` depois; o webhook segura a linha
  do evento e depois `saas-sub`; o cadastro Free usa a chave da própria
  concessão. A liberação só insere. Nenhum caminho pega as chaves em ordem
  inversa.

Pré-condições da migration: as anteriores aplicadas; o backfill de
`SaasCharge.offerVersionId` é total (toda cobrança tem assinatura) e a
migration falha alto, sem deixar a coluna `NOT NULL` pela metade, se algo
sobrar nulo; complemento existente precisa apontar para um registro de mudança
real (a FK é nova). Verificado em banco descartável com cobranças e complemento
criados com as regras anteriores (backfill, `NOT NULL`, FKs, drift zero,
`down.sql` e reaplicação). O `down.sql` apaga a coluna da cobrança (derivada da
assinatura) e a liberação; só vale com a tabela de liberações vazia.

Fora desta etapa (015.6.2 e 015.6.3): `SaasVersionTransition`,
`pendingOfferVersionId`, planejador, exceção no vínculo imutável, qualquer troca.
Pendente de decisão: D28 a D31 e D6.

#### 015.6.2 — planejamento e agendamento de transições (IMPLEMENTADA, sem troca de versão)

Migration `20261111120000_saas_version_transitions` (com `down.sql`), aditiva.
**Nenhum `offerVersionId` é trocado**: o estado `applied` existe para a 015.6.3
e o banco o recusa (`saas_transition_apply_not_available`).

- **Planejador puro** (`version-planner.ts`): compara a versão de origem com a de
  destino e o estado da organização, sem ler banco, sem escrever e sem relógio
  global. Devolve bloqueios, avisos, data prevista, preço da próxima cobrança nas
  duas versões, `requiresConsent` e o hash do plano.
- **Políticas.**
  - D28: nada migra sozinho; só existe transição pedida por Master.
  - D29: o total da próxima cobrança (pacote agendado + complementos vivos)
    sobe → a transição nasce `proposed` e só vira `scheduled` com o aceite do
    titular. Igual ou menor, nasce `scheduled`.
  - D30: promoção com janela aberta e sem ativação paga bloqueia
    (`promotion_active`). Ativação paga encerra a promoção (D25) e não bloqueia.
  - D31: pacote do próximo período sem preço no destino (`package_removed`),
    destino sem preço (`destination_unpriced`), complemento vivo removido,
    incompatível ou sem preço no ciclo (`addon_removed`, `addon_incompatible`,
    `addon_unpriced`) bloqueiam. O pacote agendado (015.5) é o que conta;
    complemento com remoção agendada não conta.
  - Também bloqueiam: assinatura que não está `active`, período já vencido,
    mesma versão, destino não liberado e concessões simuladas na origem.
  - D2: módulo que sai, limite menor ou métrica removida viram AVISO
    (`legacyModules`); nenhum dado é apagado.
  - Cobrança do próximo período já aberta: a transição passa para o fim dela
    (`shifted`), e a cobrança aberta não é tocada.
- **Destino.** Nunca vem do corpo: é o alvo de migração liberado
  (`SaasOfferRelease`, canal novo `migration_target`; mesmas regras do cadastro:
  Master humano com 2FA, versão publicada, sem preço aprovado).
- **Registro** `SaasVersionTransition` (só o estado avança): origem, destino,
  autor, motivo, plano calculado, hash, período previsto, consentimento, prazo
  da proposta (30 dias), chave de idempotência, cancelamento. Uma transição viva
  (`proposed` ou `scheduled`) por organização e produto (índice parcial). O banco
  confere autor, vínculo, alvo liberado, assinatura ativa e estados.
- **Simulação** (por organização e em lote até 50): transação `READ ONLY` com
  isolamento repeatable read; qualquer escrita acidental falha.
- **Locks.** `saas-sub-intent:<org>:<produto>` e depois `saas-sub:<id>`, a ordem
  já usada pelo billing; nenhum lock novo. Agendar, cancelar e aceitar passam
  por eles.
- **Proposta vencida (P3).** `proposed` → `expired` (estado de sistema, com
  `expiredAt` e `expireReason`), gravado sob esses locks por agendar, aceitar
  (o vencimento é commitado antes de recusar com `TRANSITION_EXPIRED`) ou pela
  varredura `expireDueProposals` (sem cron). Libera o índice de transição viva.
  O banco só aceita vencer proposta sem aceite e depois do prazo; `expired` é
  final. Enquanto a linha não é encerrada, a 015.5 e o status do titular a
  ignoram.
- **Hash v2.** `saas-transition-quote:v2` inclui pacote vigente e do próximo
  período, ciclo, moeda e as linhas de preço (código e centavos) da origem e do
  destino, além de identificadores, período e módulos que saem. Dois planos com
  o mesmo total e composição diferente têm hashes diferentes. Preço de origem
  que não pode ser calculado bloqueia (`source_unpriced`).
- **Rotas admin (P2).** Agendar e cancelar exigem a cobrança simulada ligada
  (`BILLING_DISABLED`/404 com `off`); em produção nada opera, nem simular, mesmo
  com o modo pedido por parâmetro (`effectiveSaasBillingMode`). Autenticação
  Master, 2FA, CSRF e as conferências de serviço e banco continuam. A simulação
  em lote tem timeout de 20 s (o padrão de 5 s não cobre 50 organizações com
  latência de produção).
- **Complementos (P1).** `loadContractedAddons` lê pela assinatura viva da
  versão vinculada (status `active`/`removal_scheduled`, sem `endsAt` vencido),
  não pela versão gravada na linha do complemento, que fica congelada na versão
  em que nasceu e sobreviverá a uma troca legítima.
- **015.5 × transição.** Enquanto houver transição viva, mudar de plano ou
  contratar complemento só vale se o destino também comporta
  (`TRANSITION_INCOMPATIBLE`), na cotação e na execução. Um aceite de preço maior
  é preso ao hash do plano: se o total da próxima cobrança mudou depois da
  proposta, o aceite é recusado (`TRANSITION_STALE`) e a proposta é refeita.

APIs (todas com `Idempotency-Key` quando escrevem; corpo estrito):

| Rota | Quem | Faz |
| ---- | ---- | --- |
| `POST /api/saas/admin/transicoes` | Master com 2FA, CSRF | `simulate`, `schedule` (lote), `cancel` |
| `POST /api/saas/admin/liberacoes` | Master com 2FA, CSRF; **404 em produção** | liberar ou retirar versão nos dois canais |
| `POST /api/saas/assinaturas/transicao/consentir` | titular com 2FA, CSRF, modo simulado | aceita o preço maior |
| `GET /api/saas/assinaturas` | titular | passa a mostrar a transição pendente (sem autor, motivo ou chaves) |

Critérios para a 015.6.3: recalcular o plano na aplicação e recusar se o hash
mudou (inclusive depois de 015.5); aplicar só com a cobrança do destino paga;
trocar vínculo e assinatura na mesma transação sob os locks acima; relaxar a
guarda de UPDATE para permitir `applied` e a troca imutável do vínculo apenas
com a transição consumida; reconferir que a promoção não reabre (D25).

**Fragilidade conhecida do gate (fora do escopo, não modificada).** O teste `Back_end/src/lib/tickets/closure-auto.integration.test.ts` restaura a configuração de tickets com `update` pelo `id` que leu antes; se outra suíte deixou uma `TicketNotificationConfig` no banco compartilhado, o teste "sem configuração" apaga a linha e a restauração falha ("Record to update not found"). Já falhou uma vez no `make check` da 015.6.1 e passou isolado e na repetição. Não tem relação com a Feature-015; a correção provável é trocar o `update` por `upsert` num ajuste à parte.

Pré-condições da migration: as anteriores aplicadas; sem coluna nova em tabela
existente e sem CHECK sobre linhas existentes (o CHECK do canal ficou mais
frouxo). O `down.sql` só vale com `SaasVersionTransition` vazia e sem liberação
no canal `migration_target`.

#### 015.6.3 — aplicação segura de versões (IMPLEMENTADA, sem preço real e sem cron)

Migration `20261112120000_saas_version_apply` (com `down.sql`). Cobrança de
destino, troca de versão e virada ficam atrás da cobrança simulada
(`SAAS_BILLING_MODE`), fora de produção, sem agendador ligado.

**D32 — três coisas que não se confundem.**

| O quê | Onde vive | Quando muda |
| ----- | --------- | ----------- |
| Pagamento confirmado | `SaasCharge.status = paid` | no `PAYMENT_CONFIRMED`, mesmo 7 dias antes |
| Período financeiro pago | `SaasSubscription.currentPeriod*` | no pagamento (a máquina de estados não mudou) |
| Versão e direitos vigentes | cobrança paga que **cobre `now`** | em `periodStart <= now < periodEnd` |

O resolvedor (`loadEffectiveRights`) deixou de ler "o último pagamento": o
pacote, a versão e os complementos vigentes são os da cobrança paga cujo período
contém `now`. Pagamento antecipado, portanto, não reduz nem concede nada antes do
`periodStart`, **inclusive na 015.5** (upgrade, downgrade e complementos): foi uma
adaptação deliberada da lógica compartilhada, com regressão. No instante do
`periodStart` o destino já vale, sem depender de job; a troca persistida
(assinatura e vínculo) acontece em qualquer passagem sob o lock depois da
vigência (pagamento tardio, o próprio job, pedido de mudança) e é idempotente.
Complemento conta de `startedAt` até `endsAt` (pago antecipado segue até o fim do
período já pago).

**Emissão** (`createRenewalCharge`, `version-apply.ts`): a renovação do período em
que uma transição `scheduled` entra em vigor refaz o plano com os dados atuais
(hash v2, D28–D31, destino ainda liberado, período, consentimento e preço).
Válido: cobrança na versão de destino, preço e linhas congelados, e `chargeId`
único na transição. Inválido (ou falha dentro de um `SAVEPOINT`): a transição
vira `expired` com motivo, abre pendência `transition_invalidated` e a renovação
sai na versão anterior. Aumento só passa com o aceite exato (`consentQuoteHash`)
e valor menor ou igual ao consentido; sem exigência de consentimento, valor
menor ou igual ao das mesmas linhas na origem.

**Pagamento** (`applySubscriptionEvent`): cobrança em versão diferente da da
assinatura só é aceita se uma transição agendada a explicar; senão
`version_unexplained` e conciliação (nada é ativado). Cobrança perdida (anulada,
expirada, estornada, contestada) ou assinatura terminal encerram a transição
ainda não aplicada; a aplicada nunca se desfaz.

**Virada** (`applyTransitionIfDue`, sob `saas-sub:<id>`): assinatura →
vínculo → transição `applied` → evento `version_transition_applied`; a coerência
assinatura × vínculo é conferida dentro da transação. **Cancelar depois da
emissão é recusado** (serviço e banco). Mudança de plano ou complemento fica
`CHANGE_LOCKED` enquanto há cobrança de destino emitida e não aplicada.

**Free** (sem assinatura): `applyFreeTransition` (ação `apply` da rota admin),
Master humano com 2FA, plano refeito, sem cobrança; se surgiu assinatura, a
transição é encerrada. Fora do job.

**Banco.** `SaasVersionTransition.chargeId` (único, FK) e `issuedAt`;
`transition_invalidated` e `transition_not_applied` em `SaasReconciliationKind`.
Guards: cobrança em versão de destino só com transição agendada do período
(e, havendo transição, a cobrança na versão antiga é recusada); `offerVersionId`
da assinatura só muda para o destino de transição agendada com cobrança de
destino paga que cobre o período atual; o vínculo deixou de ser imutável em
bloco e só troca com a mesma transição; `applied` e `expired` com condições
estritas; teto de preço na associação da cobrança; constraint trigger deferida
(assinatura não terminal e vínculo na mesma versão). Nenhum parâmetro de sessão
autoriza nada. O CHECK de estado agora recusa motivo nulo (antes
`length(NULL) >= n` passava). O relógio da aplicação não existe no banco: a
vigência no tempo é conferida na aplicação e o instante fica em `appliedAt`.

**B1 — falso sucesso no COMMIT (corrigido).** No Prisma 5.22 uma
`$transaction(async tx => …)` cuja violação só aparece num gatilho deferido
(A6 da 015.5, coerência de versão da 015.6.3) resolve com o valor do callback,
sem erro e sem log, e a transação é desfeita; lote e comando isolado rejeitam.
Reproduzido em contratação, pagamento, mudança de plano, webhook (contado como
processado) e conciliação (contada como checada), com um gatilho real forçado.
Correção: `transaction.ts` (`saasTransaction`) termina toda transação
interativa com `SET CONSTRAINTS ALL IMMEDIATE`; as 18 chamadas de
`saas-billing` e `saas-signup` passam por ele e `transaction.arch.test.ts`
proíbe `$transaction(` direto nesses módulos. `simulatePayment` também deixou de
anunciar o resultado quando a conciliação falhou (`PAYMENT_NOT_APPLIED`, 502).
Fora do escopo: módulos alheios ao SaaS não foram alterados.

**Operação.** Antes de cotar ou pedir uma mudança (015.5), `settleDueTransition`
aplica, sob lock e numa transação curta, a transição vencida e paga de uma
assinatura **ativa** da própria organização (nunca cria cobrança nem liga job).
Na emissão da renovação, a falha dentro do `SAVEPOINT` guarda só a causa segura
(`safeCause`: código do erro, código Prisma/SQLSTATE e a regra `saas_*` que
falhou; nunca mensagem, SQL ou pilha) na transição, no evento e na pendência, e
a renovação sai na versão anterior; as restrições deferidas são conferidas
dentro do ponto de salvamento.

**Limites conhecidos.** Módulos alheios ao SaaS que usem gatilhos deferidos
herdam o mesmo comportamento do Prisma. A leitura de cotação da 015.5 fica
`CHANGE_LOCKED` entre a emissão e a vigência (por desenho).

#### Diagnóstico: onde a versão está presa hoje

| Onde | Como usa `offerVersionId` | Consequência numa troca de versão |
| ---- | ------------------------- | --------------------------------- |
| `SaasOfferVersion` | imutável (UPDATE/DELETE recusados); `publishedAt` só no INSERT; `UNIQUE(productId, versionNumber)` | publicar = criar linha nova; rascunho nunca vira publicado |
| `SaasOrganizationProduct` | um vínculo por org e produto, imutável | hoje é impossível trocar a versão de uma organização |
| `SaasPromotionGrant`, `SaasProvision` | imutáveis, gravam a versão de origem | o leitor descarta a promoção se a versão não for a do vínculo |
| `SaasPackageAssignment`, `SaasAddonGrant` (simulados) | gatilho exige versão = vínculo | ficariam órfãos |
| `SaasSubscription` | versão congelada pelo gatilho de UPDATE | assinatura não acompanha a troca |
| `SaasCharge` | não guarda versão; o preço é conferido contra a versão da assinatura | sem rastro de qual tabela de preço gerou cada cobrança |
| `SaasSubscriptionChange`, `SaasSubscriptionAddon` | gatilho exige versão = assinatura | mudança e complemento ficam presos à versão antiga |
| `loadEffectiveRights` e `loadSubscriptionProjection` | filtram assinatura, promoção, simulados e complementos pela versão do vínculo | depois da troca somem a assinatura paga, a promoção, o histórico de D25 (`everPaid`) e a leitura D2 dos módulos antigos |
| cadastro Free (`latestPublishedVersionId`) | pega a versão publicada mais recente | publicar qualquer versão (mesmo de teste) a torna padrão de toda organização nova |

O último item é risco já hoje: `publishOfferVersion` só é chamado em teste, mas
quem publicar uma versão com preço de teste muda o padrão do cadastro.

#### Alternativas

| | Atualizar direto | Transição versionada | Versões paralelas |
| --- | --- | --- | --- |
| Ideia | `UPDATE offerVersionId` em tudo | registro de transição; a troca acontece na fronteira de período, com a cobrança da nova versão paga | cada organização fica na versão em que entrou; versão nova só para quem chega |
| Preço pago | reescrito (proibido) | intacto | intacto |
| Consentimento | perdido | novo aceite ou aviso (D29) | intacto |
| Imutabilidade | precisa derrubar gatilhos | uma exceção controlada (vínculo e assinatura) | nenhuma |
| Custo | baixo, mas inaceitável | médio | baixo |

**Recomendação: versões paralelas como regra (grandfathering) e transição
versionada como exceção autorizada.** Nada migra sozinho. Uma transição é um
ato explícito por organização (ou lote), planejado em modo de simulação,
aplicado na fronteira do período e auditado.

#### Invariantes

1. Nenhuma cobrança paga, linha, preço congelado, snapshot ou consentimento é alterado.
2. Cada cobrança diz de qual versão veio o preço (`SaasCharge.offerVersionId`), e o banco confere o preço contra essa versão.
3. Direito novo só com a cobrança da nova versão paga. Até lá valem os direitos atuais.
4. A promoção não reabre: D25 (`everPaid`) e a janela da promoção são lidos pela organização e produto, em qualquer versão.
5. D2: módulo que existia numa versão anterior e não existe na nova continua em leitura e exportação. Nada é apagado.
6. Uma transição viva por organização e produto. Ela trava como a mudança de plano: com cobrança do próximo período em aberto, vale para o período seguinte.
7. Ordem real dos locks (corrigida na auditoria da 015.6.2): `saas-sub-intent:<org>:<produto>` → `saas-sub:<id>` → linhas (cobrança, assinatura, transição, vínculo). O intent só é tomado por quem pode criar ou decidir sem assinatura (criação, agendar, cancelar, consentir, e a troca do Free); job, webhook e conciliação tomam só `saas-sub`, e o webhook segura antes a linha do evento (`SKIP LOCKED`). Com assinatura viva a aplicação da 015.6.3 NÃO pega o intent depois do `sub` (inverteria a ordem do agendamento); o índice de uma assinatura viva por organização e produto impede criação concorrente. Não existe lock `saas-binding`.
8. Publicar não muda o padrão do cadastro. O padrão é um ponteiro de liberação separado, e só uma versão sem preço comercial (`stage` diferente de `approved`) pode ser liberada neste ciclo.

#### Modelo de dados mínimo (migrations aditivas)

1. `SaasOfferRelease`, registro só de inserção. Campos: produto, versão, `channel` (`signup_default` ou `migration_target`), ativação, autor (Master humano conferido por gatilho), motivo. O cadastro Free passa a usar a liberação ativa mais recente, e não a versão publicada mais recente.
2. `SaasCharge.offerVersionId`. Coluna nula; backfill a partir da assinatura; `NOT NULL`; guarda de INSERT confere preço e complementos contra essa versão; ela precisa ser a da assinatura ou a de transição pendente.
3. `SaasSubscription.pendingOfferVersionId`, espelho de `pendingPackageCode`. A guarda de UPDATE passa a aceitar troca de `offerVersionId` só junto de período novo coberto por cobrança paga daquela versão.
4. `SaasVersionTransition`, registro só de inserção, como `SaasSubscriptionChange`. Campos:
   - organização, produto, versão de origem e destino, assinatura (se houver);
   - período efetivo e plano calculado (JSON: mapeamentos e bloqueios);
   - estado (`planned`, `scheduled`, `applied`, `cancelled`, `blocked`);
   - autor, motivo e chave de idempotência.
   Um índice parcial garante uma transição viva por organização e produto.
5. Exceção controlada no `SaasOrganizationProduct`. O UPDATE de `offerVersionId` só passa com uma transição `scheduled` do mesmo par na mesma transação, consumida para `applied`. Nunca por parâmetro de sessão.
6. Reforço A6:
   - FK `SaasSubscriptionAddon.changeId` → `SaasSubscriptionChange`;
   - gatilho de constraint `DEFERRABLE INITIALLY DEFERRED`: no commit, todo `pendingPackageCode` não nulo tem `plan_change` `scheduled` com o mesmo destino, e todo `pendingOfferVersionId` tem transição `scheduled`. Vale em qualquer ordem dentro da transação.

#### Assinaturas, complementos e pendências na transição

- **Planejador puro:** calcula a diferença entre os snapshots de origem e destino para cada organização e produz:
  - **pacote:** o vigente e o agendado existem e têm preço no ciclo → ok; senão `blocked: package_removed`;
  - **complemento vivo:** a chave existe e é compatível com o pacote efetivo → mantém; removido ou incompatível → `blocked: addon_removed` (nunca remove complemento pago sozinho);
  - **mudança de plano agendada:** o destino existe na nova versão → segue; senão `blocked`;
  - **módulo ou métrica removidos:** permitido, mas os módulos saem como `legacy_read_export` (D2);
  - **preço do próximo período maior:** depende de D29 (aviso ou novo aceite); sem decisão, `blocked: price_increase_needs_policy`.
- **Cobrança aberta:** a transição vale para o período cuja cobrança ainda não existe (mesma regra da trava `CHANGE_LOCKED`).
- **Free e promoção:**
  - sem assinatura, a troca do vínculo é imediata na data agendada;
  - com promoção ativa, a transição fica `blocked` até a promoção acabar (D30);
  - a promoção continua avaliada pela própria versão de origem.
- **Aplicação na fronteira:**
  - a renovação nasce com o preço e os complementos da versão de destino;
  - o `PAYMENT_CONFIRMED` dessa cobrança troca a versão da assinatura e do vínculo e marca a transição `applied`, na mesma transação e sob os mesmos locks;
  - sem pagamento, a régua roda e nada muda.
- **Webhook ou conciliação atrasados:** chegam a uma cobrança que já sabe de qual versão é; não há como aplicar preço da versão errada.

#### Incrementos (Sonnet)

1. **015.6.1 — fundação sem mudança de comportamento.**
   - Entregas:
     - `SaasOfferRelease` e o cadastro lendo a liberação;
     - script de publicação só `internal_test`, Master com 2FA, sem UI;
     - `SaasCharge.offerVersionId` com backfill e guarda por cobrança;
     - leitor de direitos por organização e produto (assinatura, `everPaid`, `paidPremium`, complementos por assinatura, promoção pela própria versão);
     - reforço A6.
   - Aceite: toda a suíte atual verde, sem nenhuma troca de versão possível ainda.
2. **015.6.2 — planejador e agendamento.**
   - Entregas:
     - `SaasVersionTransition`;
     - planejador puro com simulação (dry-run) por organização e em lote;
     - agendamento com `pendingOfferVersionId`, autor e motivo;
     - cancelamento do agendamento;
     - leitura da transição no status do titular.
   - Aceite: nada é aplicado ainda; bloqueios explicados por motivo.
3. **015.6.3 — aplicação na fronteira.**
   - Entregas:
     - renovação na versão de destino;
     - troca de versão da assinatura e do vínculo no pagamento;
     - troca imediata para Free sem promoção;
     - `legacy_read_export` no resolvedor;
     - testes de concorrência e reversão para frente.

#### Matriz de testes e critérios de aceite

| Caso | Esperado |
| ---- | -------- |
| publicar versão `internal_test` | não muda o cadastro até uma liberação `signup_default`; versão com `stage=approved` é recusada |
| organização sem transição | direitos idênticos antes e depois do 015.6.1 (regressão) |
| transição com preço igual | renovação na nova versão; cobranças antigas intactas; versão trocada só depois do pagamento |
| transição com preço maior | `blocked` até D29; depois, conforme a política escolhida |
| pagamento recusado ou atraso na renovação da transição | versão antiga mantida; régua normal; transição segue `scheduled` |
| pacote, complemento ou plano agendado ausente no destino | `blocked` com motivo; nada muda |
| módulo removido | leitura e exportação preservadas (D2) |
| promoção ativa | `blocked`; depois do fim, migra sem reabrir a promoção |
| organização que já pagou e migra para versão com promoção | promoção não reabre (D25) |
| cobrança aberta na hora do agendamento | transição vale para o período seguinte |
| corrida: job × transição × webhook × estorno, ordens forçadas, `connection_limit=3` | uma única troca, uma cobrança por período, nenhum direito sem pagamento |
| repetir agendamento ou aplicação | idempotente pela chave; chave com outro destino é conflito |
| SQL direto | trocar versão do vínculo ou da assinatura sem transição é recusado; cobrança com preço de versão errada é recusada |
| A6 | `pendingPackageCode` sem registro agendado é recusado no commit; `changeId` órfão é recusado |
| neutralidade | `Invoice`, `Payment`, `Tenant` e Client Hub inalterados |

Aceite de cada incremento: testes direcionados, `prisma validate`, tipos, lint e
formato; `make check` uma vez antes do commit; migrations só em banco
descartável e `leadforge_test`.

#### Decisões comerciais pendentes (do proprietário)

- **D28 — política de versões.** Grandfathering indefinido (recomendado) ou prazo para migrar todos.
- **D29 — reajuste na transição.** Aviso prévio de N dias com direito de cancelar, ou novo aceite obrigatório. Sem decisão, transição com aumento fica bloqueada.
- **D30 — promoção em curso.** Esperar terminar (recomendado) ou migrar a promoção.
- **D31 — itens removidos na versão nova.** Bloquear (recomendado), mapear para um equivalente ou encerrar com aviso.
- **D6 — preço e limites comerciais.** Segue pendente: só `internal_test` pode ser publicado ou liberado neste ciclo.

#### Riscos e reversão

- **Leitor por organização e produto (015.6.1).** Erro aqui muda direito de todo mundo. Mitigação: regressão completa antes de qualquer transição existir.
- **Backfill de `SaasCharge.offerVersionId`.** As tabelas estão vazias fora de teste, mas a migration é feita em três passos (coluna nula, backfill, `NOT NULL`).
- **Exceção no vínculo imutável.** Mitigação: só com a transição consumida na mesma transação; teste por SQL direto.
- **Reversão.**
  - Antes de aplicar: cancelar o agendamento, sem efeito.
  - Depois de aplicada: não há rollback automático (há cobrança paga na nova versão). A volta é outra transição, para frente, se a versão antiga ainda estiver liberada como `migration_target`.
  - Todas as migrations são aditivas e têm `down.sql`, válido só com as tabelas novas vazias.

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
| 015.2 (feita) | Máquina de estados, períodos, direitos, job `saas-assinaturas` | `lib/saas-billing/{state-machine,periods,repository}.ts`, `resolve.ts`, `agendador/jobs.ts` | Alto | toda transição testada; job idempotente; volta ao Free sem perder dado |
| 015.3 (feita) | Provedor fake, webhook, inbox, reconciliação | `lib/saas-billing/provider/*`, `webhook.ts`, `reconcile.ts`, `src/saas-billing/*`, `env.ts` | Alto | ciclo completo em teste; replay e corrida sem efeito duplo; zero linha em `Invoice`/`Payment` |
| 015.4 (feita, só API) | API do titular em modo simulado | `lib/saas-billing/{holder,quote,request-guard,self-service}.ts`, `Front_End/src/app/api/saas/assinaturas/*` | Médio | rotas dark por padrão; telas ficam para depois |
| 015.5 (feita) | Mudança de plano e complementos | `lib/saas-billing/{changes,change-hooks,change-service}.ts`, `pricing.ts`, `saas-catalog/publication.ts`, `Front_End/src/app/api/saas/assinaturas/alteracoes/*` | Alto | próximo período, sem proporcionalidade; direitos só com cobrança paga |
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
| 2026-11-06 | 015.1 | Migration `20261106120000_saas_subscription_foundation` (`SaasSubscription`, `SaasCharge`, `SaasBillingEvent`, com `down.sql`); `pricing` opcional no snapshot da versão (centavos, BRL); `lib/saas-billing` (`priceCharge`, `subscribeInputSchema`); testes unitários e de integração | — | Sem commit. Aplicada só em bancos descartáveis. Não entram nesta etapa: `SaasPaymentAttempt` (015.3, junto do provedor), `policy` do preço e preços de complementos (015.2 e 015.5), preço na fixture INTERNAL_TEST (nenhuma versão com preço é publicada) |
| 2026-11-06 | 015.2 | Migration `20261106180000_saas_subscription_state_machine` (com `down.sql`): `pendingPackageCode`, pacote e ciclo congelados na cobrança, transições legais, período que não recua, preço igual ao snapshot, período novo só com cobrança paga; `lib/saas-billing` (`state-machine`, `calendar`, `periods`, `policy`, `mode`, `standing`, `repository`); resolvedor com `promotionForfeited` e `endedPaidPackage`; `loadEffectiveRights` projeta a assinatura | — | Sem commit. Job existe mas não está no agendador. Complementos (D26) e upgrade (D21) fora. Banco só descartável |
| 2026-11-06 | 015.3 | Migration `20261106230000_saas_payment_simulation` (com `down.sql`): `suspensionReason`, `SaasPaymentAttempt`, `SaasWebhookEvent`, `SaasReconciliationItem`; `provider/{types,fake,registry}.ts`, `payments.ts`, `webhook.ts`; separação inadimplência, chargeback e administrativa; `ADMIN_REINSTATE`; pendência de conciliação para pagamento não aplicado | — | Sem commit. Receptor é função, sem rota HTTP; nenhum job no agendador; sem Mercado Pago. Primeiro período: análise documentada, sem alteração. Banco só descartável |
| 2026-11-07 | Auditoria 015.1–015.3 | Migration `20261107120000_saas_billing_audit_hardening` (com `down.sql`): livro sem desvio de `DELETE`/`TRUNCATE`, matriz de status da cobrança com evidência de pagamento, reativação com período pago ou `SaasAdminAction`; `effectiveSaasBillingMode`; M2 (cobrança não vigente) e B2 (webhook esgotado) no código; testes de regressão; pré-condições e privilégios documentados | — | Sem commit. Aplicadas as 4 migrations só no `leadforge_test`. 015.4 não iniciada |
| 2026-11-07 | 015.4 | Rotas `/api/saas/assinaturas` (cotação, status, contratar, simular): titular com e-mail verificado e 2FA, organização do servidor, cotação com hash e aceite, CSRF, idempotência e limite por usuário; provedor falso só em `simulated` fora de produção | — | Sem migration, sem tela, sem webhook público. `SAAS_BILLING_MODE=off` mantém as rotas em 404 |
| 2026-11-08 | 015.5 | Migration `20261108120000_saas_plan_changes_addons` (com `down.sql`): agendamento de upgrade/downgrade, `SaasSubscriptionChange`, `SaasSubscriptionAddon`, linhas `addon.*` na cobrança conferidas no banco; complementos no snapshot; rotas `alteracoes` e `alteracoes/cotacao`; eventos `PLAN_CHANGE_*` | — | Sem commit. Banco só descartável e `leadforge_test`. Sem tela, sem provedor real, sem job |
| 2026-11-09 | Correções da auditoria 015.5 | Migration `20261109120000_saas_015_5_audit_fixes` (com `down.sql`): cobertura de complementos na cobrança paga, registro do cancelamento de complemento agendado, dois tipos de pendência; A1 a A5 corrigidos no código | — | Sem commit. A6 documentado. Banco só descartável e `leadforge_test` |
| 2026-11-09 | 015.6 (plano) | Plano do Opus: versões paralelas como regra, transição versionada na fronteira de período, liberação separada da publicação, três incrementos | — | Só documentação. Depende de D28–D31 |
| 2026-11-10 | 015.6.1 | Migration `20261110120000_saas_offer_release_and_charge_version` (com `down.sql`): `SaasOfferRelease`, `SaasCharge.offerVersionId`, FK e coerência do A6; `lib/saas-catalog/release.ts`; cadastro lendo a liberação; histórico D25/D2 por organização e produto | — | Sem commit. Sem troca de versão, preço, rota ou job. Banco só descartável e `leadforge_test` |
| 2026-11-11 | 015.6.2 | Migration `20261111120000_saas_version_transitions` (com `down.sql`): `SaasVersionTransition`, canal `migration_target`; planejador puro, simulação somente leitura, agendamento, proposta com consentimento, cancelamento; rotas admin e de consentimento; compatibilidade com a 015.5 | — | Sem commit. Sem troca de versão, preço real, job ou pagamento. Banco só descartável e `leadforge_test` |
| 2026-11-07 | Correções da auditoria 015.6.2 | P1 (complementos pela assinatura viva), P2 (rotas admin por modo e produção), P3 (`expired` e `expireDueProposals`), hash v2, `source_unpriced`, timeout do lote, ordem real dos locks; a migration da 015.6.2 (ainda não commitada) ganhou `expired`, `expiredAt` e `expireReason` | — | Sem commit antes da correção. Banco só descartável e `leadforge_test` |
| 2026-11-07 | 015.6.3 | Migration `20261112120000_saas_version_apply` (com `down.sql`): `chargeId`/`issuedAt`, guards de cobrança, assinatura, vínculo e transição, coerência deferida; `locks.ts`, `version-apply.ts` (emissão, virada, Free), resolvedor por cobrança paga que cobre `now` (D32) e módulos legados (D2); ação `apply` | — | Sem commit. Sem preço real, provedor, webhook público ou cron. Banco só descartável e `leadforge_test` |
