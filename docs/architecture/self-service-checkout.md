# Self-service SaaS — compra direta no motor do ciclo de vida (PR 4E)

Objetivo: a compra direta do site (`ctaType = MERCADO_PAGO`) percorre o mesmo
motor do teste grátis — Deal em Aquisição Digital → Invoice → Mercado Pago →
ciclo de vida → entitlement → recorrência (4C) — sem pipeline, engine de
recorrência, gateway ou barramento de eventos novos.

Trava: `SELF_SERVICE_CHECKOUT_ENABLED` (padrão **false**, parser estrito; ver
`lib/checkout/flag.ts`). Desligada, o fluxo legado (`sitepkgcheckout:`) segue
exatamente como antes.

## Fontes da verdade

| Assunto | Autoridade |
|---|---|
| Cliente | `Client` (identity: CPF/CNPJ → e-mail → WhatsApp, sem merge) |
| Plano/preço | `SitePackage` resolvido no servidor, **congelado** em `Deal.metadata.purchase` |
| Valor devido/pago | `Invoice` + `Payment` (webhook reconsulta o MP) |
| Estado operacional | ciclo de vida derivado; a etapa do Deal é projeção |
| Direito contratado | `ClientFeatureEntitlement` (origem `SITE_PACKAGE`) — ≠ acesso efetivo (`effectiveAccess`) |

## Fluxo sem trial (compra direta)

1. `POST /api/public/site-packages/lead` → `submitSitePackageLead` → Client
   (identity) + `startAcquisition(mode=DIRECT)`: Deal em `checkout_iniciado`
   (lock por tenant+espaço+cliente+pacote), `metadata.purchase`, UTM
   sanitizado, `metadata.attribution.origin`. Responde `checkoutUrl`
   (`/checkout/<token>`, HMAC sobre `AUTH_SECRET`, 48 h).
2. `/checkout/<token>`: resumo do plano; **nada é cobrado**.
3. "Ir para o pagamento" → `POST /api/public/checkout/<token>/invoice` →
   `ensureCheckoutInvoice`: sob o lock do Deal cria (ou reaproveita) a Invoice
   RECEIVABLE (`RECURRING_FEE`, +3 dias), marco `checkout.invoice_created`, e
   move o Deal para `aguardando_pagamento`. Segue para `/cobranca/<shareToken>`.
4. Pagamento (cartão, Pix, boleto): caminho já existente
   (`/api/pagamentos/criar` → webhook → `settleInvoiceFromApprovedPayment` →
   `afterInvoiceSettled` → lifecycle ATIVO → recorrência).
5. No reconcile ATIVO (pós-commit, fora do lock): `ensureSelfServiceActivation`
   — `ContractedService`, cliente ACTIVE, direito dos add-ons incluídos.
   Cancelado: `endSelfServiceEntitlements` (encerra sem apagar).

## Fluxo com trial

`startAcquisition(mode=TRIAL)` (mesmo serviço): etapa `teste_7_dias`, datas,
marco + boas-vindas do ciclo. Fim do teste: o ciclo gera a 1ª cobrança; o
pagamento é o mesmo caminho acima. Deal convertido da Prospecção
(`checkout_iniciado`) inicia o teste por `startTrialForAcquisitionDeal`
(`POST /api/painel/crm/[id]/iniciar-teste`).

## Achados importantes

- `lifecycleDealsByClient` só reconcilia negócios com `trialStartedAt` ou em
  etapa **do ciclo**; `checkout_iniciado` é entrada, fora dele. Por isso o
  passo de pagamento move o Deal para `aguardando_pagamento` (não se alterou a
  seleção do ciclo).
- Entitlement era preso a contrato: migration `20261016130000` (aditiva,
  `contractId` nulo + origem `SITE_PACKAGE` + índice único parcial). Os
  consumidores que filtravam `contract` (4D.2, 4D.1, capacity, Postiz,
  analytics) usam `entitlement-origin.ts`.
- `client.welcome` NÃO é enviado na ativação: o e-mail `lifecycle.active` do
  ciclo já confirma o pagamento e entrega o acesso.

## Segurança

Preço/escopo sempre do servidor; `space/tenant` do corpo ignorados no
`/pagamentos/criar` (pacote) e idempotência por `attemptId`; view pública sem
documento/telefone; token assinado com expiração e `timingSafeEqual`; rotas
públicas com rate-limit; webhook inalterado (assinatura fail-closed,
reconsulta, valor/escopo conferidos).

## Pendências para o 5A (providers)

Provider por pacote hoje é derivado de `ExternalAddon.provider`; ativação no
provider segue manual (fila Bolten 4B). Trial **e** compra no mesmo pacote
(`ctaType` é exclusivo); portal do cliente; remoção do legado `sitepkgcheckout:`
após validação em produção.
