# Cobrança SaaS: ligar e desligar o modo `live`

Feature-033.A1. A cobrança dos SaaS (LeadForge Flow e LegisPro) é controlada
por **`SAAS_BILLING_MODE`**. Padrão e fail-closed: `off`.

| Valor | Quando vale | O que usa |
| --- | --- | --- |
| `off` (ou ausente, ou qualquer outro texto) | sempre | nada: rotas de assinatura, cotação e webhook respondem 404 |
| `simulated` | só fora de produção | provedor falso local |
| `sandbox` | só fora de produção | Mercado Pago com credencial de **usuário de teste** |
| `live` | qualquer ambiente, **mas só com as duas credenciais abaixo** | Mercado Pago com credencial **real** (dinheiro de verdade) |

`live` sem `SAAS_MERCADOPAGO_ACCESS_TOKEN` **e** `SAAS_MERCADOPAGO_WEBHOOK_SECRET`
fica `off` (nunca cai em outro modo). Em `live` o adaptador consulta
`/users/me` na primeira chamada e **recusa** credencial de usuário de teste;
em `sandbox` recusa credencial real. Em produção `simulated` e `sandbox` ficam
sempre `off`.

## Variáveis (só na VPS, nunca no repositório)

- `SAAS_BILLING_MODE=live`
- `SAAS_MERCADOPAGO_ACCESS_TOKEN` — token de produção da aplicação do SaaS
  (credencial própria; nunca a da agência).
- `SAAS_MERCADOPAGO_WEBHOOK_SECRET` — segredo do webhook da mesma aplicação.
- `SAAS_CHECKOUT_BACK_URL` — URL pública de retorno do checkout.

## Ligar com segurança (nesta ordem)

1. **Sandbox primeiro**, fora de produção: `SAAS_BILLING_MODE=sandbox` com
   credencial de usuário de teste e o roteiro E2E (cartão e Pix de teste).
2. Publicar o código com `SAAS_BILLING_MODE=off` (ou ausente). Conferir que
   `/conta/plano` mostra "Assinatura ainda não disponível" e que
   `POST /api/saas/webhooks/mercadopago` responde 404.
3. No painel do Mercado Pago, cadastrar a URL do webhook
   (`https://<domínio>/api/saas/webhooks/mercadopago`) com eventos de
   assinaturas e pagamentos, usando o mesmo segredo.
4. Definir as variáveis e **`SAAS_BILLING_MODE=live`**; reiniciar o app.
5. Primeira compra real com o plano interno de teste (R$ 5,00), pelo cartão do
   dono; depois por Pix; estornar e conferir cobrança e direito.

## Desligar (emergência)

`SAAS_BILLING_MODE=off` e reiniciar. As rotas voltam a 404 e nada é cobrado.
Assinaturas recorrentes **já autorizadas continuam no Mercado Pago**: cancele-as
no painel do Mercado Pago ou religue para que o job de conciliação as reconcilie.
