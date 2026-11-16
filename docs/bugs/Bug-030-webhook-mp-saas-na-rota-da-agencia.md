# Bug-030 — Pagamento do SaaS chega pela rota da agência e vira "Falha crítica"

| Campo       | Valor                                                                         |
| ----------- | ----------------------------------------------------------------------------- |
| Status      | Corrigido no código (aguardando merge e deploy)                               |
| Gravidade   | S2 (cobrança SaaS sem webhook; ativação dependia da tela aberta)              |
| Tipo        | Defeito antigo (nunca funcionou com a aplicação do MP dividida)               |
| Área        | Back_end + Front_End                                                          |
| Branch      | `fix/bug-030-webhook-mp-repasse-saas`                                         |
| Aberto em   | 2026-11-16                                                                    |
| Relacionado | Feature-033 (cobrança SaaS live), `docs/saas-cobranca-live.md`                |

## 1. Relato

Primeira compra real do LegisPro (Pix, 16/11/2026 às 10:49). O sino do painel
mostrou "Falha crítica: pagamentos · mercadopago-webhook". A assinatura só
ativou porque a tela de pagamento consultou o Mercado Pago, depois de 14
respostas 429. `SaasWebhookEvent` ficou vazio: a rota
`/api/saas/webhooks/mercadopago` nunca recebeu nada.

## 2. Reprodução

`Back_end/src/pagamentos/pagamentos.webhook.test.ts` chama o controller da
agência com uma notificação `payment` do SaaS. Contra o controller da `main`:

```
× Pix do SaaS: repassa, responde 200 e NÃO procura order nem gera CRITICAL
× falha ao processar a do SaaS: 503 para o MP tentar de novo
× sem como classificar (MP fora do ar): 503, sem CRITICAL
× preapproval é tópico do SaaS: não é mais ignorado na entrada
× nem order nem SaaS: WARN com id e tipo, sem CRITICAL
Tests  5 failed | 3 passed (8)
```

Com a correção: 8 passam.

## 3. Evidências

| Verificação | Resultado |
| ----------- | --------- |
| Rota viva da agência | Nest, `Back_end/infra/nest-api-prefixos.txt` (`/api/pagamentos`) |
| Leitura da agência | Orders API (`lib/pagamentos/mercadopago.ts`, `getPayment` → `/v1/orders/{id}`); um Pix do SaaS é um `/v1/payments` |
| Credenciais | SaaS e agência com o mesmo token e a mesma aplicação; o painel do MP tem uma URL de webhook por aplicação |
| Poll da tela | 8 consultas a cada 4 s contra limite de 20/min, sem `Retry-After` |

## 4. Causa raiz

1. O MP só notifica `/api/pagamentos/webhook` (aplicação compartilhada).
2. `pagamentos.controller.ts` tratava toda notificação `payment` como order da
   agência: `gateway.getPayment` (Orders) lançava "não existe" e o catch
   registrava `logCritical`, que vira `system.critical` no sino
   (`observability/critical-alert.ts`).
3. Tópicos de assinatura que não contêm "payment" (`subscription_preapproval`,
   contestação) eram descartados na entrada.
4. O SaaS dependia da conciliação (a cada 30 min) ou do poll da tela, que
   estourava o limite sem respeitar `Retry-After`.

## 5. Correção

- `lib/saas-billing/agency-webhook-bridge.ts`: `forwardMercadoPagoNotification`
  classifica a notificação já autenticada pela agência (releitura no MP) e, se
  for do SaaS, grava com `recordVerifiedEvent` — o mesmo `eventId` da rota do
  SaaS (`mercadoPagoNotificationEvent`), então a mesma notificação pelas duas
  rotas processa uma vez — e processa com `processReceivedEvents`.
- O provider passa a reconhecer pagamento de assinatura recorrente (referência
  = id da `SaasSubscription`, via `resolveHooksFor`) e contestação
  (`/v1/chargebacks/:id`).
- Controller da agência: tópicos do SaaS entram; SaaS processado → 200; falha
  no SaaS ou MP indisponível → 503; "não existe" na Orders → WARN
  (`mercadopago-webhook-nao-reconhecida`), sem CRITICAL. Falha real da agência
  continua CRITICAL.
- 429 com `Retry-After` (`HolderError.retryAfterSeconds` → `respond.ts`); a
  mesma tentativa conferida há menos de 5 s não volta ao MP; a tela consulta em
  5 s → 30 s, parando aos 10 min (`Front_End/src/components/flow/poll.ts`).
- Conciliação `saas-conciliacao` a cada 10 min (`agendador/jobs.ts`).

Testes: `pagamentos.webhook.test.ts` (8), cenários "Bug-030" em
`mercadopago-flow.integration.test.ts` (Pix, duplicado nas duas rotas, estorno,
contestação, preapproval, order da agência, modo desligado), provider
(contestação, assinatura recorrente, mesmo `eventId`), `poll.test.ts`,
`Retry-After` em `route.test.ts`, cache em `self-service.integration.test.ts`.

## 6. Alcance

- Dados: nenhum registro corrompido. A compra real já está ativa (pela tela).
- Notificações perdidas antes do deploy: a conciliação relê as tentativas
  abertas; nada a reparar.
- Configuração (dono): URL do webhook no painel continua
  `/api/pagamentos/webhook` com Pagamentos, Planos e assinaturas, Contestações e
  Reembolsos; `SAAS_MERCADOPAGO_WEBHOOK_SECRET` = `MERCADOPAGO_WEBHOOK_SECRET`;
  `INTERNAL_SCHEDULER=on` e `CRON_SECRET` na VPS.

## 7. Andamento

| Data | O que aconteceu | PR |
| ---- | --------------- | -- |
| 2026-11-16 | Relato da primeira compra real; reprodução e correção | — |
