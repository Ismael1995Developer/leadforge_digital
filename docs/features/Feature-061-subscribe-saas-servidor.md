# Feature-061 — Subscribe da assinatura SaaS pelo servidor

| Campo        | Valor                                                        |
| ------------ | ------------------------------------------------------------ |
| Status       | Em execução                                                  |
| Área         | Back_end / Front_End                                         |
| Branch       | `feat/feature-061-subscribe-saas-servidor`                   |
| Criado em    | 2026-11-25                                                   |
| Responsável  | dono / agente                                                |
| Relacionados | Feature-059 (funil LegisPro), PR #616, PR #621 (1811efa1)    |

## 1. Objetivo

A primeira cobrança paga de uma assinatura SaaS (LegisPro `erp_juridico` e
Flow `leadforge_flow`) vira um evento `Subscribe` no pixel institucional
`1558366032601563`, enviado pelo servidor quando o Mercado Pago confirma o
pagamento, inclusive Pix pago com a aba fechada. O navegador manda o mesmo
evento com o mesmo `event_id`, para a Meta deduplicar. O `Purchase` deixa de
sair no pagamento da assinatura.

## 2. Escopo

- **Entra:** `Subscribe` no servidor (webhook e conciliação) via
  `metaCapi.ts` e `META_CAPI_ACCESS_TOKEN`; aceite de marketing e atribuição
  (fbp/fbc) guardados ao contratar; `Subscribe` no navegador do checkout do
  LegisPro no `1558366032601563`; saída do `Purchase` do checkout do LegisPro.
  Remoção do que o #621 levou para a `main` e o 061 substitui: rota
  `/api/saas/assinaturas/meta-inscricao`, `tracking/legispro-subscribe.ts` e o
  Subscribe no `1484249093573500`.
- **Fica de fora:** `StartTrial` (o catálogo tem política de teste, mas a
  cobrança não tem estado de teste; vira feature própria se o dono quiser);
  `LEGISPRO_META_CAPI_TOKEN` no Subscribe (o token segue só no
  CompleteRegistration);
  Subscribe no navegador do Flow (não há tela de sucesso do Flow, e o Flow
  está congelado desde 2026-11-24: o servidor cobre); deploy, merge, `.env`
  de produção.

## 3. Fluxo atual

- Contratação: `POST /api/saas/assinaturas`
  (`Front_End/src/app/api/saas/assinaturas/route.ts:24`) → `subscribe()`
  (`Back_end/src/lib/saas-billing/self-service.ts:310`). Nada de consentimento
  ou atribuição é guardado.
- Pagamento: rota `/api/saas/webhooks/mercadopago` (Next), cron do Nest
  (`cron.controller.ts:488`) e ponte da agência chamam
  `processReceivedEvents` (`saas-billing/webhook.ts`). Depois do commit:
  `notifyLegisproAfterSettlement` e `notifyBillingAfterChange`
  (`webhook.ts:357-359`). A conciliação faz o mesmo em
  `payments.ts:711-712`. Nenhum envia CAPI.
- Navegador (desde o #621, mergeado e publicado em 2026-11-25):
  `CheckoutLegispro.tsx` chama `trackLegisproPurchase` e
  `trackLegisproSubscribe` quando `lastPaidCharge` aparece. Os dois vão ao
  `1484249093573500` com `event_id` diferentes (conversão dupla), e o
  Subscribe chama `POST /api/saas/assinaturas/meta-inscricao`, que só envia
  com `LEGISPRO_META_CAPI_TOKEN` (ausente na VPS).

## 4. O que já existe e será reutilizado

| Necessidade | Existente | Decisão |
| --- | --- | --- |
| Envio CAPI sem requisição, com consentimento persistido | `sendMetaCapiStoredEvent` (`tracking/metaCapi.ts`) | Usar. Já tem trava de produção (`NODE_ENV` + domínio), token `META_CAPI_ACCESS_TOKEN`, pixel `META_PIXEL_ID`, `META_CAPI_TEST_EVENT_CODE`, erro sanitizado, timeout. Só entra `"Subscribe"` em `MetaCapiEventName`. |
| Trava "uma vez só" | `SaasBillingEvent.dedupKey @unique` (mesma do e-mail de pagamento, `mail.ts:419`) | Usar: `meta:subscribe:<subscriptionId>`. Uma por assinatura cobre renovação, upgrade e nova tentativa. |
| Guardar aceite e atribuição | `SaasBillingEvent.safeFields` | Usar: linha `meta:attribution:<subscriptionId>` gravada só com aceite. Sem tabela nem migration nova. |
| Gancho pós-pagamento | `notifyBillingAfterChange` / `notifyLegisproAfterSettlement` | Mesmo padrão: função nova que dispara sem esperar e nunca lança, chamada ao lado delas. |
| Leitura do aceite | `hasMarketingConsentFromRequest` + cookie `lp_mkt_consent` (como no #621) | Usar. |
| Leitura de fbp/fbc | cookies `_fbp`/`_fbc` e `lp_meta_attr` (`readLegisproAttribution`) | Usar, com a validação de formato que já existe. |
| Trava no navegador | `claimOnce` em `legispro-funnel.ts` | Usar. |
| Do #621 (já na `main`) | `subscribe:{chargeId}`, valor da cobrança, aceite `lp_mkt_consent`, `readLegisproAttribution` | Aproveitar isso. Rota `meta-inscricao`, `legispro-subscribe.ts` e o Subscribe no `1484249093573500` são removidos. |

## 5. Arquitetura escolhida

- **`Back_end/src/lib/tracking/saas-subscribe.ts` (novo, server-only):**
  - `rememberSubscribeAttribution(db, { subscriptionId, consent, fbp, fbc, userAgent })`:
    sem aceite, não grava nada. Com aceite, grava a linha de atribuição
    (`createMany` + `skipDuplicates`).
  - `sendSaasSubscribe(db, subscriptionId, now)`: confere no banco o produto
    (`erp_juridico` ou `leadforge_flow`), a **primeira** cobrança paga da
    assinatura (`status paid`, `BRL`, `amountCents > 0`, `paidAt` há no
    máximo 7 dias, que é a janela da Meta) e a linha de atribuição. Reserva
    `meta:subscribe:<subscriptionId>` e só então chama
    `sendMetaCapiStoredEvent`. O resultado (`sent`/`skipped`/`failed`, sem
    token) fica numa segunda linha do livro.
  - `notifySubscribeAfterSettlement(db, subscriptionId)`: dispara sem
    esperar, engole erro.
- **Ganchos:** uma linha em `webhook.ts` e uma em `payments.ts` (conciliação),
  ao lado dos ganchos atuais.
- **Contratação:** `POST /api/saas/assinaturas` chama
  `rememberSubscribeAttribution` depois do `subscribe()`, sem afetar a
  resposta.
- **Payload:** `event_name: Subscribe`, `event_id: subscribe:{chargeId}`,
  `action_source: website`, `event_source_url` do checkout do produto,
  `user_data` só com fbp/fbc/user-agent, `custom_data`: `value =
  amountCents/100`, `currency BRL`, `content_name` = plano,
  `content_ids = ["produto:plano:ciclo"]`, `content_type product`,
  `content_category` = produto.
- **Navegador:** em `legispro-funnel.ts`, `trackSaasSubscribe` faz
  `fbq('trackSingle', '1558366032601563', 'Subscribe', params, { eventID })`
  com os mesmos valores. Inicializa o pixel institucional se ele não estiver
  carregado (o `MetaPixel` do layout só carrega com o aceite da LeadForge,
  não com o `lp_mkt_consent`). Sai o `trackLegisproPurchase`.
  `InitiateCheckout` e `CompleteRegistration` continuam no
  `1484249093573500`, sem mudança.
- **Alternativas descartadas:** tabela nova de conversões (o livro
  `SaasBillingEvent` já tem trava única e histórico); disparo pela página de
  sucesso (perde o Pix com a aba fechada); módulo do LegisPro com token
  próprio (decisão do dono: toda cobrança é da LeadForge).

## 6. Regras de negócio

- Um `Subscribe` por assinatura, na primeira cobrança paga. Renovação,
  upgrade, nova tentativa e reprocessamento do webhook não repetem.
- Valor sempre da cobrança gravada. Sem BRL ou com valor zero, não envia.
- Sem aceite de marketing na contratação, não envia.
- Sem token, fora de produção ou com a Meta fora do ar: não envia e o webhook
  segue com 2xx. Falha da Meta não derruba nada.
- `Purchase` continua só no CRM (negócio ganho), nunca na assinatura SaaS.

## 7. Dados e migrations

Sem migration. Duas linhas novas por assinatura no `SaasBillingEvent`
(`type: meta_attribution` e `meta_subscribe`), `source` `customer`/`job`.
Nenhum registro antigo é alterado. Assinatura paga antes do deploy não envia
nada: não tem linha de atribuição e passou da janela de 7 dias.

## 8. Segurança

- Rotas: nenhuma nova. A de contratação mantém `requireSessionAuth` e
  `guardMutation`. A rota `meta-inscricao` do #621 não entra.
- Dados pessoais: sem e-mail, telefone ou nome no payload. fbp/fbc são ids de
  navegador e só são guardados com aceite. User-agent: ver D2. IP não é
  guardado.
- Segredo: o token só é lido dentro de `metaCapi.ts` e nunca entra em log,
  teste, livro ou resposta.
- Idempotência e concorrência: chave única no banco. Webhook e conciliação ao
  mesmo tempo: só um consegue reservar.
- Desenvolvimento: `isMetaServerTrackingAllowed` bloqueia fora de
  `NODE_ENV=production`. Os testes mockam o `fetch`.

## 8.1 UX/UI e performance

Sem tela nova. Uma consulta pequena por pagamento confirmado, fora da
transação e depois do commit.

## 9. Etapas de entrega

| Etapa | Objetivo | Arquivos | Risco | Aceite |
| --- | --- | --- | --- | --- |
| 061.1 | Servidor: atribuição na contratação, Subscribe no pós-pagamento | `tracking/metaCapi.ts`, `tracking/saas-subscribe.ts` (+ testes), `saas-billing/webhook.ts`, `saas-billing/payments.ts`, `api/saas/assinaturas/route.ts` | Médio | Testes do item 10 verdes |
| 061.2 | Navegador: Subscribe no 1558366032601563, sai o Purchase; remove a rota `meta-inscricao` e o `legispro-subscribe.ts` | `checkout/legispro-funnel.ts` (+ teste), `CheckoutLegispro.tsx`, `api/saas/assinaturas/meta-inscricao/`, `tracking/legispro-subscribe*.ts`, `env.example` | Baixo | Teste do funil verde; conferência no navegador com Pixel Helper, sem evento real |
| 061.3 | Documentação | este plano, Feature-059, `tracking/README.md` | Baixo | `make check` verde, PR aberto |

## 10. Validação

- Unitários (`saas-subscribe.test.ts`, `legispro-funnel.test.ts`): payload
  com `value`/`currency`/`content_ids`/`content_category`; URL e corpo com
  `1558366032601563` e sem `1484249093573500`; Purchase não sai mais no
  checkout.
- Integração com Postgres de teste (`saas-subscribe.integration.test.ts`):
  - cobrança paga em BRL → um `fetch`;
  - pending, rejected e zero real → nenhum;
  - mesma assinatura processada duas vezes → um `fetch`;
  - renovação → nenhum;
  - LegisPro e Flow → o mesmo pixel, com `content_category` diferente;
  - sem token ou sem aceite → `skipped`, e `processReceivedEvents` marca o
    evento como `processed`.
- `fetch` da Graph API sempre mockado; nenhum teste chama a Meta.
- Por etapa, `make check-rapido`; no fim, `make check`.
- Validação na Meta só depois, com o `test_event_code` que o dono passar
  (`META_CAPI_TEST_EVENT_CODE` já existe no `metaCapi.ts`).

## 11. Riscos e pontos em aberto

- **D1 — aceite do `lp_mkt_consent` (decidido, 2026-11-25):** vale também
  para o pixel institucional e para a CAPI.
- **D2 — user-agent (decidido, 2026-11-25):** guardado da contratação junto
  da atribuição, só com aceite. IP não é guardado.
- **D3 — PR #621:** foi mergeado e publicado antes desta branch nascer. A
  061 remove o que ele trouxe de Subscribe/Purchase. As outras mudanças dele
  (valor no `StartTrial` dos pacotes do site etc.) ficam como estão.
- **Cron no Nest:** o reprocessamento pelo cron roda no container `api`. Se
  ele não tiver `META_CAPI_ACCESS_TOKEN`/`META_CAPI_API_VERSION`, esse caminho
  só pula; o webhook do Next cobre o caso normal. Item para
  `docs/servidor-ajustes-pendentes.md`.

- **Achado fora do escopo (InitiateCheckout da landing):** o
  `legispro-funnel.ts` faz `trackSingle` no `1484249093573500`, mas nenhum
  código chama `fbq('init', '1484249093573500')`. Sem `init`, o fbevents
  descarta o evento: o InitiateCheckout no navegador provavelmente nunca
  chegou a esse dataset. Não corrigido aqui (o pedido mantém o funil como
  está); decidir numa correção à parte.
- **Validação no navegador:** o Pixel só dispara nos domínios de produção
  (`isMetaBrowserTrackingAllowed`), então em localhost não há evento para
  ver. A conferência com o Pixel Helper e o "Testar eventos" fica para a
  validação com o `test_event_code` do dono.

## 12. Andamento

| Data | Etapa | Entregue | PR | Observação |
| ---- | ----- | -------- | -- | ---------- |
| 2026-11-25 | 061.1 | Atribuição na contratação; Subscribe no pós-pagamento (webhook e conciliação), uma vez por assinatura | — | Unitários 19/19, integração 10/10. `check-rapido`: 9 estouros de 5 s em suítes de outros domínios (Financeiro, Tickets, Precifica, Tarefas); isoladas, 95/95 |
| 2026-11-25 | 061.2 | Subscribe no pixel institucional pelo navegador; sai o Purchase; removidos `meta-inscricao` e `legispro-subscribe.ts` do #621 | — | Checkout 20/20 (6 testes novos de comportamento) |
| 2026-11-25 | 061.3 | Documentação: README de tracking, Feature-059, ajustes do servidor | — | |
