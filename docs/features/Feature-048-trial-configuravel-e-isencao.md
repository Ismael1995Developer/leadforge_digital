# Feature-048 — Trial configurável, cancelamento pelo cliente, suspensão após reembolso e isenção (Gestão SaaS)

| Campo        | Valor                                                                                                   |
| ------------ | ------------------------------------------------------------------------------------------------------- |
| Status       | Mesclada na main (#613 e #614, 2026-11-24); telas conferidas pelo dono; deploy e migrations na VPS por conta dele                                                                     |
| Área         | Back_end + Front_End + database + legispro                                                              |
| Branch       | `feat/feature-048-trial-configuravel-e-isencao` (+ branch no repo legispro para 048.6)                  |
| Criado em    | 2026-11-23                                                                                              |
| Responsável  | dono (pedido) / Claude (execução)                                                                       |
| Relacionados | Feature-018.3 (concessões), 019.4 (liga/desliga cadastro), 022.7 (estorno), 024.9 (ponte), 032.3, 033 §11.1, 036, 038 |

## 1. Objetivo

1. O dono **liga e desliga o trial** de cada produto SaaS (Flow e LegisPro) na
   Gestão SaaS e escolhe quantos dias ele dura (1 a 90), sem publicar versão
   nova da oferta. Trial desligado: o cliente paga para usar e tem o
   **reembolso integral em até 7 dias** do primeiro pagamento (regra que já
   existe).
2. O **cliente consegue cancelar** a assinatura pelo painel: usa até o fim do
   período já pago e não é cobrado de novo. Hoje isso não existe (§3).
3. **Quem recebe reembolso fica com a conta suspensa** naquele produto. Ao
   entrar, vê a mensagem de conta suspensa. Os dados são preservados.
4. O dono **isenta um cliente** de cobrança, com motivo, com ou sem prazo, e
   pode ativar e desativar a isenção. Vale também para quem já paga.

Origem: o "Prompt master de auditoria legal/LGPD/SaaS" colado pelo dono; desta
feature fazem parte os itens de trial, renovação, cancelamento e reembolso
(fases 4.2, 4.3, 4.5 e 4.6). O resto da auditoria é outra frente.

## 2. Escopo

- **Entra:** política de trial por produto; cadastro e "Adicionar produto"
  obedecendo a política; LegisPro sem trial nasce sem acesso até pagar;
  textos de trial ou de garantia de 7 dias; cancelamento pelo cliente (e
  desistir do cancelamento); suspensão do produto após reembolso, com
  mensagem no login (LegisPro e Flow); isenção com coluna de motivo, sem
  prazo opcional, ativar/desativar; selo "Isento"; MRR e notificações.
- **Fica de fora:**
  - trials já em andamento: a data final está congelada em
    `SaasPromotionGrant.endsAt` e não muda;
  - trial do site / CRM WhatsApp IA (`SitePackage.trialDays`, "7 dias
    grátis"): outro sistema, fica como está (D6);
  - prazo e regra do estorno de 7 dias: não mudam;
  - reembolso proporcional ao cancelar no meio do período (ver §11, jurídico);
  - resto da auditoria (LGPD, menores de 18, cookies, exclusão de conta).

## 3. Fluxo atual

### 3.1 Trial (= "promoção" da versão da oferta)

- Duração e módulos ficam no snapshot congelado da versão:
  `CommercialOfferVersion.promotion { durationDays, modules }`
  (`Back_end/src/lib/saas-catalog/types.ts:127`), 90 dias nos dois produtos
  (`saas-catalog/draft-catalog.ts:48` e `:108`). O editor de oferta não edita
  a promoção (`saas-catalog/validation.ts:180-246`).
- O cadastro (`saas-signup/provision.ts:176`) chama
  `provisionFreeOrganization` (`saas-catalog/repository.ts:369`), que **exige**
  promoção e lança `PROMOTION_WINDOW` sem ela (`repository.ts:455`); o replay
  também exige (`repository.ts:407-418`, `provision.ts:195-202`). "Adicionar
  produto" faz o mesmo (`saas-signup/add-product.ts:69-79`).
- O direito soma os módulos da promoção dentro da janela
  (`saas-catalog/resolve.ts:84`); ao pagar, a promoção é perdida (D25,
  `saas-billing/standing.ts:96`).
- "90 dias" escrito à mão em `Front_End/src/app/cadastro/painel/CadastroPainel.tsx:151,175,196`.
- Precedente de liga/desliga com motivo e histórico: cadastro Free por produto
  (`SaasOfferRelease`, `POST api/painel/saas/ofertas/:productKey/cadastro`,
  `Back_end/src/saas-catalog/saas-catalog.controller.ts:350`; tela
  `Front_End/src/components/panel/saas/planos/SaasCadastroCard.tsx`).

### 3.2 Renovação (conferida em 2026-11-23: funciona)

- O cliente paga **adiantado o período de uso** (mês ou ano): cada
  `SaasCharge` cobre `periodStart`–`periodEnd`, e o acesso vai até
  `currentPeriodEnd`.
- Job `saas-assinaturas` (a cada 60 min, `Back_end/src/lib/agendador/jobs.ts:56`;
  `processSubscriptionCycle`, `saas-billing/repository.ts:937`) cria a
  cobrança de renovação **7 dias antes** do fim do período
  (`renewalLeadDays`, `saas-billing/policy.ts:24`; `renewalChargeDue`,
  `state-machine.ts:437`). Cartão: débito automático pela assinatura do
  Mercado Pago (`/preapproval`). Pix/débito: e-mail 5 dias antes e no dia,
  com link (033 §11.1).
- Não pagou: `past_due` → D+4 só leitura → D+6 suspensa → 30 dias depois
  encerra (`policy.ts:20-26`, `nextDueEvent`, `state-machine.ts:394`).
- Mudança de plano só vale no próximo período, sem proporcional (D21).

### 3.3 Cancelamento pelo cliente (lacuna confirmada)

- A máquina de estados tem `CANCEL_REQUESTED` → `cancel_at_period_end`
  (acesso até o fim do período, sem nova cobrança), `CANCEL_REVOKED` e
  `PERIOD_END_REACHED` → `ended`, e o job já encerra no fim do período
  (`state-machine.ts:285-311`, `:398`).
- **Mas nada dispara `CANCEL_REQUESTED`**: não há rota, serviço nem botão
  (busca em `Back_end/src` e `Front_End/src`; só existe cancelar *mudança de
  plano* e *extra*, `saas-billing/changes.ts:338` e `:596`).
- Além disso: o cancelamento só é aceito em `active` (em atraso não cancela);
  não cancela a recorrência no Mercado Pago; e uma cobrança de renovação já
  aberta (criada 7 dias antes) continuaria valendo.

### 3.4 Reembolso e o que acontece depois

- 7 dias do **primeiro pagamento**, integral, o Master não pode negar
  (`saas-billing/refunds.ts:28`, `:220`); pedido pelo titular em
  `requestRefundAsHolder` (`saas-billing/self-service.ts:824`). Ao confirmar,
  cancela a recorrência no Mercado Pago (`refunds.ts:355-362`) e a assinatura
  vai para `refunded` (`state-machine.ts:328`).
- Depois do reembolso o cliente **não fica bloqueado**: os módulos pagos
  passam a leitura (D2) e o pacote `free` continua operando. No LegisPro a
  ponte sempre envia `essencial` (`saas-legispro-bridge/modules.ts:33-45`).
- O LegisPro tem `Tenant.status` (`ACTIVE | SUSPENDED | CANCELED`,
  `legispro/prisma/schema.prisma:102`), mas o login só confere o status do
  **usuário** (`legispro/src/app/api/auth/login/route.ts:70`,
  `src/lib/auth.ts:196`), não o do escritório.
- Texto da garantia aparece no Flow (`Front_End/src/components/flow/FlowContratar.tsx:634`),
  não no checkout do LegisPro (`components/checkout/CheckoutLegispro.tsx`).

### 3.5 Isenção (base existe)

`adminAssignPackage` (`saas-catalog/admin-grants.ts:60`; rota
`POST organizacoes/:id/pacote`, `controller.ts:239`; tela
`OrganizacaoGestao.tsx:248`) concede pacote sem cobrança
(`SaasPackageAssignment`, `simulated = true`, `periodEndsAt`), e esse pacote dá
direito real (`repository.ts:562-609`). Limites: recusa quem tem assinatura em
vigor (`admin-grants.ts:71-81`); o direito não aceita assinatura + pacote
concedido juntos (`repository.ts:604`); não grava motivo.

## 4. O que já existe e será reutilizado

| Necessidade | Existente encontrado | Decisão |
| --- | --- | --- |
| Liga/desliga por produto com histórico | `SaasOfferRelease` + `setSignupAccess` + `SaasCadastroCard` | **Copiar o padrão**, não a tabela: release aponta para versão e o canal é lido por `currentSignupRelease`; misturar exigiria filtro novo em toda leitura |
| Duração e módulos do trial | `snapshot.promotion` | **Usar**; a política decide se concede e quantos dias (teto = versão) |
| Concessão do trial | `grantInitialPromotion`, `provisionFreeOrganization`, `add-product.ts` | **Estender** |
| Janela da promoção | `assertPromotionWindow` (`publication.ts:496`) | **Estender**: duração ≤ da versão |
| Cancelamento | `CANCEL_REQUESTED`/`CANCEL_REVOKED`/`PERIOD_END_REACHED`, `applySubscriptionEvent` | **Usar**: falta só serviço, rota e tela |
| Cancelar recorrência no MP | `provider.cancelSubscription` (`self-service.ts:570`, `refunds.ts:362`) | **Usar** |
| Estorno de 7 dias | `refunds.ts`, `requestRefundAsHolder` | **Usar sem mudar** |
| Status do escritório no LegisPro | `Tenant.status`, rota `platform/tenants/[slug]/entitlements` | **Usar**: a ponte passa a enviar o status |
| Isenção | `adminAssignPackage`, `SaasPackageAssignment`, `SaasGrantEvent` | **Estender** |
| Extras do isento | `adminGrantAddon` | **Usar** |
| Transação e lock | `saasTransaction`, advisory lock por organização | **Usar** |
| UI | `PanelPage`, `Card`, `Button`, `Badge`, `Modal` | **Usar** |

## 5. Arquitetura escolhida

- **Onde mora:** regra em `Back_end/src/lib/saas-catalog` (`trial-policy.ts`
  novo; isenção em `admin-grants.ts`), `saas-billing` (cancelamento em
  `self-service.ts`; acesso do produto em `access.ts` novo, puro),
  `saas-legispro-bridge` (status no sync); borda no NestJS; telas em
  `Front_End/src/components/panel/saas/...` e `components/flow`; LegisPro no
  repo `legispro` (login e sessão).
- **Peças novas:**
  - tabela `SaasTrialPolicy` (append-only: `productId`, `enabled`,
    `durationDays?`, `reason`, `actorUserId`, `effectiveFrom?`, `seq`). Sem
    linha = hoje (ligado, dias da versão): publicar não muda nada sozinho;
  - `resolveTrialPolicy` / `setTrialPolicy`; rotas
    `GET/POST api/painel/saas/ofertas/:productKey/trial`; `SaasTrialCard`;
  - `cancelSubscriptionAsHolder` / `revokeCancellationAsHolder` + rotas do
    titular + botão "Cancelar assinatura" (Flow e tela de plano do LegisPro,
    que já chama a API da LeadForge pela 041);
  - `productAccess(organização, produto)` → `active | awaiting_payment |
    suspended_refund` (puro, a partir de assinatura, trial e isenção);
  - coluna `reason` em `SaasPackageAssignment` (D4).
- **Alternativas descartadas:** desligar trial publicando versão sem promoção
  (versão e transição só por um interruptor); variável de ambiente (sem
  histórico, exige deploy); cupom de 100% (vai só até 90% e gera cobrança);
  flag "isento" na assinatura com cobrança zero (mexe no motor de renovação e
  na recorrência do Mercado Pago); apagar ou desligar módulos para "suspender"
  (perderia o estado e confundiria com fim de plano).

## 6. Regras de negócio

**Trial**
1. Política por produto, decidida no backend na hora da concessão.
2. Ligado: 1 a 90 dias, limitado à duração da versão (D2). Módulos da versão.
3. Desligado: organização nova nasce sem `SaasPromotionGrant`; evento de
   provisão com `trial: false`.
4. Trial em andamento nunca é encurtado.
5. Replay do cadastro devolve o que foi gravado.
6. **LegisPro sem trial (D1):** sem acesso operacional até o primeiro
   pagamento. O escritório entra em `awaiting_payment`: login leva à tela de
   planos/pagamento. O pacote `free` do LegisPro não opera sozinho. Flow
   continua com o Free (não pedido mudar).

**Cancelamento (período pago = período de uso)**
7. O cliente cancela quando quiser. Efeito: `cancel_at_period_end`, acesso até
   `currentPeriodEnd`, nenhuma cobrança nova; no fim o job encerra.
8. Ao cancelar: cancela a recorrência no Mercado Pago e cancela a cobrança de
   renovação aberta, se houver. Falha no provedor não desfaz o pedido do
   cliente: vira item de conciliação e o job tenta de novo.
9. Pode desistir até o fim do período (`CANCEL_REVOKED`); a recorrência é
   recriada para o próximo período sem cobrar em dobro (mesmo caminho da
   troca de forma de pagamento, 033 §11.1 item 4).
10. Em atraso (`past_due`, `read_only`, `suspended` por inadimplência): o
    cancelamento encerra na hora, cancela a cobrança aberta e não cobra o
    período não usado.
11. **Mensal e anual seguem o mesmo padrão (decisão do dono, 2026-11-23):**
    reembolso integral só dentro de 7 dias do primeiro pagamento; depois
    disso, cancelar não devolve valor proporcional — o cliente usa até o fim
    do período pago (inclusive no anual).
12. Confirmação por e-mail e registro em `SaasBillingEvent` (protocolo).

**Regras de renovação no checkout**
12a. Antes do botão de pagar (Flow e LegisPro), um quadro "Como funciona a
     renovação" mostra, calculado no backend (`getQuote`): plano, valor e
     ciclo; data da primeira cobrança e da próxima renovação; como renova em
     cada forma (cartão: débito automático; Pix/débito: e-mail 5 dias antes e
     no dia, com link); que a cobrança da renovação é gerada 7 dias antes;
     que pode cancelar quando quiser e usa até o fim do período pago; que o
     reembolso integral vale só nos 7 primeiros dias do primeiro pagamento,
     sem proporcional depois (mensal e anual); e o que acontece se não pagar
     (só leitura em D+4, suspensão em D+6).
12b. O texto tem versão (`SAAS_RENEWAL_TERMS_VERSION`) e entra no hash do
     consentimento já gravado na assinatura (`consentQuoteHash`/`consentAt`);
     o checkbox "Li e aceito os termos da assinatura" (já existe,
     `CheckoutLegispro.tsx:952`) passa a citar esse quadro. Sem caixa
     pré-marcada.

**Reembolso**
13. Reembolso confirmado → produto `suspended_refund`: o login mostra
    "Conta suspensa", sem acesso aos dados pelo app; nada é apagado.
    Contratar de novo reativa (a mensagem traz o link de planos).
14. Vale por produto: reembolso do LegisPro não suspende o Flow da mesma
    organização.

**Isenção**
15. Pacote concedido sem cobrança, com motivo obrigatório (coluna), autor,
    início e fim **opcional** (D5).
16. Ativar e desativar a qualquer momento; desativar não apaga nada e o
    cliente volta ao estado sem isenção (LegisPro: `awaiting_payment`).
    Reativar cria nova concessão com novo motivo.
17. Isentar quem paga (D3): cancela a recorrência no provedor e encerra a
    assinatura na hora, sem estorno automático; a isenção começa na hora.
    Provedor falhou = nada gravado + conciliação.
18. Isento: sem cobrança, renovação, e-mail de cobrança nem MRR; selo
    "Isento" (com data ou "sem prazo").

## 7. Dados e migrations

- Migration nova, não destrutiva:
  - tabela `SaasTrialPolicy` + índice `(productId, seq)` + trigger append-only;
  - `SaasPackageAssignment.reason String?` (nullable: linhas antigas ficam
    nulas).
- Cancelamento e suspensão: sem schema novo; usam estados que já existem
  (`cancel_at_period_end`, `ended`, `refunded`) e eventos em
  `SaasBillingEvent`.
- LegisPro: sem migration; usa `Tenant.status` existente (`SUSPENDED`) e um
  valor de motivo no payload da ponte.
- Conferir na 048.1 se há CHECK/trigger amarrando a janela da promoção à
  duração da versão; se houver, migration ajusta para `<=`.

## 8. Segurança

- Guards: `requireMasterAdmin` + 2FA nas rotas do Master; rotas do titular
  com o guard do titular já usado em `self-service.ts`.
- Organização e produto vêm do banco, nunca do corpo.
- Zod em todos os corpos (política, cancelamento, isenção).
- Idempotência: política igual não grava linha; cancelamento repetido devolve
  o mesmo resultado (`dedupKey`); isenção pelo estado; cancelamento no
  provedor idempotente.
- Transação + lock por organização; chamada ao provedor fora da transação,
  com conciliação em caso de falha.
- Ponte LegisPro: canal de máquina que já existe (token da plataforma); o
  status é aplicado só pelo servidor do LegisPro.
- Suspensão checada no login **e** em `getCurrentUser` (sessão aberta não
  continua operando).
- Logs sem dado pessoal; motivo só na trilha.

## 8.1 UX/UI e performance

- **Gestão SaaS › Planos:** card "Período de teste" (interruptor, dias,
  motivo, vigência, confirmação, histórico).
- **Organização › Gestão:** "Isentar de cobrança" (pacote, sem prazo ou até
  data, motivo; aviso quando há assinatura paga) e "Desativar isenção";
  `Badge` "Isento" na lista.
- **Plano do cliente (Flow e LegisPro):** "Cancelar assinatura" com
  confirmação que diz a data até quando usa e que não haverá nova cobrança;
  depois, "Desistir do cancelamento". Dentro dos 7 dias do primeiro
  pagamento, o botão de estorno aparece ao lado, explicando que o estorno
  suspende a conta.
- **Login LegisPro / entrada do Flow:** "Conta suspensa. O reembolso foi
  concluído; seus dados estão preservados. Para voltar a usar, contrate um
  plano." Sem trial e sem pagamento: "Conclua a contratação para começar".
- **Cadastro/checkout:** trial com os dias reais ou "Garantia de 7 dias".
- Performance: leituras indexadas; nada de N+1.

## 9. Etapas de entrega

| Etapa | Objetivo | Arquivos prováveis | Risco | Critério de aceite |
| --- | --- | --- | --- | --- |
| 048.1 | `SaasTrialPolicy` + coluna `reason`, `resolveTrialPolicy`; inerte | `schema.prisma`, migration, `saas-catalog/trial-policy.ts` (+ teste) | Baixo | Sem linha = hoje; última vigente vale |
| 048.2 | Cadastro e "Adicionar produto" obedecem a política | `saas-catalog/repository.ts`, `publication.ts`, `saas-signup/provision.ts`, `add-product.ts` | Médio | Desligado: sem promoção, replay ok; dias certos; sem política = hoje |
| 048.3 | Rotas Master + card "Período de teste" + textos (trial/garantia) + quadro "Como funciona a renovação" no checkout (regras 12a/12b) | controller, `validation.ts`, `SaasTrialCard.tsx`, `public-offer.ts`, `CadastroPainel.tsx`, `CheckoutLegispro.tsx`, `FlowContratar.tsx`, `saas-billing/quote.ts` | Médio | Só Master; histórico; datas e valores vindos do backend; versão no consentimento; visto no navegador |
| 048.4 | Cancelamento pelo cliente (backend + telas) | `saas-billing/self-service.ts`, `state-machine.ts` (cancelar em atraso), `repository.ts`, provedor MP, rotas, `FlowPlano.tsx`, plano do LegisPro | **Alto** | Cancela recorrência e cobrança aberta; usa até o fim; desistir funciona; repetir não duplica |
| 048.5 | Acesso do produto (`active`/`awaiting_payment`/`suspended_refund`) e envio pela ponte | `saas-billing/access.ts`, `saas-legispro-bridge/sync.ts`, `client.ts`, entrada do Flow | Médio | Reembolso → suspenso; LegisPro sem trial e sem pagar → aguardando |
| 048.6 | LegisPro: login e sessão respeitam o status do escritório, mensagens | repo `legispro`: `api/platform/tenants/[slug]/entitlements`, `api/auth/login/route.ts`, `lib/auth.ts`, tela de login | Médio | Suspenso não entra e vê a mensagem; sessão aberta cai |
| 048.7 | Isenção no backend: motivo, sem prazo, ativar/desativar, isentar quem paga | `saas-catalog/admin-grants.ts`, controller, provedor MP | **Alto** | Isento sem cobrança; provedor falhou = nada gravado; repetir não duplica |
| 048.8 | Isenção na tela + selo + MRR/notificações | `OrganizacaoGestao.tsx`, lista de organizações, `saas-metrics/*`, `saas-notifications` | Médio | Selo; MRR sem isento; nenhum e-mail de cobrança ao isento; visto no navegador |

`make check-rapido` por etapa; `make check` uma vez no fim, antes do PR. O
LegisPro tem PR próprio (048.6), publicado **antes** de a LeadForge enviar o
novo status (o LegisPro ignora campo desconhecido até lá).

## 10. Validação

- Unitário: `resolveTrialPolicy`, `productAccess`, transições de
  cancelamento (inclusive em atraso), schemas Zod.
- Integração (Postgres de teste, provedor fake): cadastro com trial
  on/off/dias; LegisPro sem trial → `awaiting_payment`; cancelar (com e sem
  cobrança aberta), desistir, replay; provedor falhando → conciliação;
  reembolso → `suspended_refund` só no produto reembolsado; isenção (sem
  assinatura, com assinatura, sem prazo, desativar, reativar); 403 sem
  Master; 404 organização inexistente.
- LegisPro: testes do login e do `getCurrentUser` com escritório suspenso.
- Navegador: card de trial, cancelar/desistir, login suspenso, modal de
  isenção, selo. Sem e-mail real nem Mercado Pago real.

## 11. Decisões e pontos em aberto

Respondidas pelo dono (2026-11-23):

- **D1:** LegisPro sem trial fica sem acesso até pagar. Acrescentado: quem
  recebe reembolso fica com a conta suspensa e vê a mensagem no login.
- **D2:** dias do trial configuráveis, 1 a 90.
- **D3:** isentar quem paga encerra a assinatura na hora.
- **D4:** motivo em coluna.
- **D5:** isenção pode ser sem prazo e pode ser ativada e desativada.
- **D6:** trial do site / CRM WhatsApp IA fica como está.
- Renovação e cancelamento conferidos (§3.2, §3.3): renovação ok;
  cancelamento pelo cliente **não existe** e entra na 048.4.

Hipóteses adotadas (corrigir se discordar): Flow sem trial continua com o
Free; reembolso suspende só o produto reembolsado; contratar de novo reativa
a conta suspensa.

Jurídico (revisão profissional, não decidido aqui):
- art. 49 do CDC conta 7 dias da contratação ou do recebimento; o sistema
  conta do primeiro pagamento (com trial isso favorece o cliente; sem trial as
  datas coincidem);
- plano **anual**: o dono decidiu o mesmo padrão do mensal (7 dias de
  reembolso integral, sem proporcional depois). Fica registrado que órgãos de
  defesa do consumidor costumam questionar isso para pessoa física; o quadro
  de renovação no checkout (12a) deixa a regra explícita antes da compra;
- Termos (`Front_End/src/app/politicas/termos/page.tsx:172`) dizem só
  "conforme política específica": texto da garantia, do cancelamento, da
  suspensão e da isenção deve passar por revisão.

Riscos: CHECK de banco na janela da promoção (§7); a leitura do direito
recusa assinatura + pacote concedido juntos (048.7 encerra antes de conceder,
na mesma transação); a ordem de publicação LegisPro → LeadForge (§9).

## 12. Andamento

| Data | Etapa | Entregue | PR | Observação |
| ---- | ----- | -------- | -- | ---------- |
| 2026-11-23 | Plano | Auditoria e plano escritos | — | Decisões D1–D6 pedidas |
| 2026-11-23 | Plano | Decisões incorporadas; renovação conferida; lacuna do cancelamento e suspensão pós-reembolso viraram 048.4–048.6 | — | Aguardando "pode executar" |
| 2026-11-23 | Plano | Anual = mesmo padrão (7 dias); quadro de regras de renovação no checkout entrou na 048.3. ECA Digital/idade ficou na Feature-049 | — | Aguardando "pode executar" |
| 2026-11-24 | 048.1 | Migration `20261212170000_trial_policy_048` (+`down.sql`, só no `leadforge_test`): `SaasTrialPolicy` (só inserção, gatilhos de imutabilidade, CHECK de 1–90 dias e motivo ≥ 10) e `SaasPackageAssignment.reason` (nula). `saas-catalog/trial-policy.ts`: `pickTrialPolicy`/`effectiveTrialDays` (puras), `resolveTrialPolicy`, `getTrialPolicyView`, `setTrialPolicy` (trava por produto, idempotente, vigência futura, teto = dias da versão, trilha `saas.trial_policy_changed`). INERTE: ninguém chama ainda (048.2) | — | 14 testes (pura + integração: sem linha = hoje, repetir não grava, dias 1–90, agendada fica pendente, histórico imutável pelo banco). Sem linha ou ligada sem dias = comportamento de sempre |
| 2026-11-24 | 048.2 | `provisionFreeOrganization` e `Adicionar produto` passam a consultar `resolveTrialPolicy`: desligado = organização nasce SEM `SaasPromotionGrant` (evento `free_organization_provisioned` com `trial: false`; `promotionId` e `endsAt` nulos); ligado = os dias pedidos, limitados à versão (`assertTrialWindow`, `allowShorter` em `grantInitialPromotion`; quem não passa por política mantém a duração exata da versão). Replay devolve o que foi gravado, mesmo com a política mudada; trial em andamento não é encurtado. Sem política = os 90 dias de sempre | — | 342 testes existentes de catálogo e cadastro seguem verdes; novos: 4 no catálogo (desligado + replay, 14 dias + mudança posterior, sem política, teto da versão) e 3 em `provision-erp` (cadastro desligado, 7 dias, Adicionar produto desligado e 14 dias). Verificado: não há CHECK/trigger prendendo a janela da promoção à versão. Pendente na 048.5: LegisPro sem trial precisa nascer em `awaiting_payment` (hoje o `free` do LegisPro ainda opera) |
| 2026-11-24 | 048.3 | `GET/POST api/painel/saas/ofertas/:productKey/trial` (Master; Zod estrito, motivo ≥ 10, vigência futura) e card `SaasTrialCard` em Gestão SaaS › Planos (estado, pendente, histórico). `saas-catalog/trial-policy.ts` ficou só com a regra pura e a LEITURA (o catálogo a importa) e `trial-policy-admin.ts` com a gestão: o teste de tenant reprovou quando a trilha da agência entrava pelo catálogo. Cadastro: o painel ganhou `provisioned` e deixou de dizer "90 dias" (sem trial explica que o uso começa na contratação e não oferece criar a organização de novo). Quadro "Como funciona a renovação" (regras 12a/12b): `saas-billing/renewal-terms.ts` calcula tudo no servidor (primeira cobrança, fim do período, cobrança da renovação 7 dias antes, aviso de 5 dias, cancelar, reembolso 7 dias sem proporcional, atraso D+4/D+6) e vem em `getQuote.renewalTerms`; a versão do quadro (`renovacao-2026-12`) entra em `SUBSCRIPTION_TERMS_VERSION`, que já está no hash da cotação e no consentimento; `RenewalTermsBox` no checkout do LegisPro com o aceite citando o quadro | — | Testes: política 14 + 4 do catálogo + 4 do cadastro (048.2), card 5, quadro 5 (pura) + 2 (componente), cadastro sem trial; 74 de billing e 342 de catálogo/cadastro verdes; arquitetura e tenant-scope verdes. `WITHDRAWAL_WINDOW_DAYS` foi para `policy.ts` (folha) para evitar import circular. Flow sem UI nova (decisão do dono): o quadro só entra no checkout do LegisPro; o texto de garantia de 7 dias já faz parte do quadro. Sem navegador |
| 2026-11-24 | 048.4 | `saas-billing/cancellation.ts`: `cancelSubscriptionAsHolder` e `revokeCancellationAsHolder` (organização da sessão, 2FA, limite, idempotência por chave, corpo estrito). Ativa → `cancel_at_period_end` (usa até o fim; a renovação aberta é ANULADA no `applySubscriptionEvent`, com o crédito e o ciclo de cupom devolvidos); em atraso/só leitura → o banco só permite atraso→suspensa→encerrada, então a máquina dá o 1º passo e o repositório encadeia o 2º na MESMA transação; suspensa por inadimplência → encerra; chargeback/admin continuam com decisão humana. Recorrência no provedor cancelada DEPOIS da transação: falha vira `SaasReconciliationItem` e repetir o pedido tenta de novo. Rotas `api/saas/assinaturas/cancelar` e `desistir`; botão "Cancelar assinatura"/"Desistir do cancelamento" (`CancelarAssinatura`) no plano do titular (`/conta/plano`, que é a tela que o LegisPro abre). Provedor falso ganhou `cancelSubscription` | — | 7 testes de integração (ativa + repetir, renovação aberta anulada e renovação que não nasce, desistir antes/depois do fim, atraso encerra, recorrência falha→conciliação→repete, isolamento entre organizações, corpo inválido) e 6 de componente; suíte inteira de billing (585) e arquitetura/tenant verdes. **Pendências**: e-mail de confirmação ao cliente NÃO sai (mensagem ao cliente exige autorização do dono); depois de desistir, o cartão renova por link (a recorrência cancelada não é recriada: precisa de novo token do cartão); o cancelamento pelo painel do LegisPro (ponte) ainda não existe: hoje o titular cancela em `/conta/plano`. Sem navegador |
| 2026-11-24 | 048.5 | `saas-billing/access.ts`: `productAccess` (pura) e `loadProductAccess`: `suspended_refund` (reembolsado e sem nova contratação), `awaiting_payment` (SÓ LegisPro nascido com o trial desligado, sem trial vigente e sem pagamento confirmado) e `active` (isenção vale mais que tudo). O `sync` da ponte envia `access` no `provision` (campo opcional; LegisPro antigo ignora; se o cálculo falhar, o campo é omitido e o acesso não muda). Reembolso confirmado e cancelamento que encerra na hora disparam o sync na hora (`notifyLegisproAfterSettlement`) em vez de esperar o job de 15 min | — | 7 testes puros + 2 de integração (LegisPro sem trial → `awaiting_payment`; com trial → `active`; o filtro JSON do evento de origem funciona no Postgres); 79 testes da ponte/reembolso, arquitetura e tenant verdes. Decisão de segurança: `awaiting_payment` NÃO vale para escritório antigo cujo teste já acabou (isso trancaria cliente existente); só quem nasceu sem trial. Flow: o cálculo é geral, mas não há UI nova no Flow (decisão do dono). Falta o lado do LegisPro aplicar o campo (048.6) |
| 2026-11-24 | 048.6 | LegisPro (repo `legispro`, branch `feat/feature-048-acesso-escritorio`, commit à parte): migration `20261125120000_tenant_access_block` (`Tenant.accessBlock`, coluna nula, à parte do `status` do Master); `lib/platform/access-block.ts`; a rota `provision` aplica o campo `access` da LeadForge (ausente ou estranho não muda nada); o login recusa com 403 (`ACCOUNT_SUSPENDED_REFUND` ou `AWAITING_PAYMENT`) SÓ depois da senha correta, sem abrir sessão, e a tela mostra a mensagem e o link de planos; `getCurrentUser` derruba a sessão aberta (fora o Master em suporte/demonstração); só bloqueia a pessoa se TODOS os escritórios dela estão bloqueados; falha de leitura nunca tranca ninguém | — | 5 + 4 + 3 testes novos (módulo, login, provision) e tsc/eslint limpos; as suítes "(banco paralelo)" do LegisPro seguem falhando sem o Postgres local, como na main. Ordem de publicação: LegisPro (com a migration) ANTES da LeadForge. Decisão: o `provision` continua recusando escritório com `status` SUSPENDED/CANCELED do Master (`SLUG_TAKEN`); o bloqueio por pagamento/reembolso não usa esse status justamente para o sync poder liberar depois. Sem navegador |
| 2026-11-24 | 048.7 | `saas-catalog/exemption.ts` (`setExemption`, `getExemptionView`, `exemptionBodySchema`) e rotas `GET/POST api/painel/saas/organizacoes/:id/isencao` (Master): pacote concedido sem cobrança, motivo obrigatório (coluna `reason`), com ou sem prazo, ativar e desativar; trilha `saas.exemption_changed` (com o motivo) e histórico pelos eventos de concessão. Isentar quem paga: recorrência cancelada no provedor ANTES de gravar (falhou = nada gravado + item de conciliação); a assinatura encerra na hora pelo novo evento `ADMIN_END` (ativa → cancelamento agendado → encerrada, atraso → suspensa → encerrada, encadeados na mesma transação para respeitar as transições legais do banco; chargeback/suspensão administrativa recusam e pedem revisão manual). Encerrar a isenção é ATUALIZAR a linha para `ended` (o índice único "um pacote em vigor" não deixa inserir outra), nunca inserir uma linha `ended` ao lado | — | 7 testes de integração (isentar sem assinatura, repetir, desativar, reativar com novo motivo; com prazo e troca de plano; quem paga encerra e a leitura do direito não quebra; atraso; provedor falha → nada gravado + conciliação → repetir conclui; suspensão administrativa recusa; validações) + 3 da máquina (cancelar em atraso e `ADMIN_END`); billing + catálogo + cadastro + arquitetura + tenant: 879 testes verdes. Achado: o `adminAssignPackage` antigo (018.3) insere uma linha `ended` ao "encerrar", o que NÃO tira o pacote de vigor; não mexi nele (fora do escopo) e registro como achado. Falta a tela e o selo (048.8) |
| 2026-11-24 | 048.8 | Gestão da organização ganhou `OrganizacaoIsencao` (isentar com plano, prazo opcional e motivo; aviso e confirmação quando a organização paga; desativar com motivo; histórico) e a lista de organizações mostra o selo "Isento (até data / sem prazo)" (`exempt`/`exemptEndsAt` por produto, calculado no servidor). Isento fora do MRR, da receita por organização e do churn (`saas-metrics/load.ts` ignora a concessão com motivo gravado); e-mail de cobrança não existe para ele (a assinatura foi encerrada e não há cobrança) | — | 5 testes de componente + 1 de integração (isento fora do MRR); resposta fora do contrato vira erro na tela; testes antigos da gestão ajustados com o mock de `/isencao`. **Feature-048 concluída no código.** Pendências para o dono: e-mail de confirmação do cancelamento (exige autorização de mensagem ao cliente); recriar a recorrência do cartão depois de desistir do cancelamento; cancelar pelo painel do LegisPro (hoje em `/conta/plano`); texto jurídico (garantia, cancelamento, suspensão e isenção) para revisão profissional; ver tudo no navegador |
