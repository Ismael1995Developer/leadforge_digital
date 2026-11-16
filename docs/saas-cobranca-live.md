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
   assinaturas e pagamentos, usando o mesmo segredo. **Com a aplicação dividida
   com a agência (situação atual), a URL é a da agência** — ver "Aplicação do
   Mercado Pago dividida com a agência".
4. Definir as variáveis e **`SAAS_BILLING_MODE=live`**; reiniciar o app.
5. Primeira compra real com o plano interno de teste (R$ 5,00), pelo cartão do
   dono; depois por Pix; estornar e conferir cobrança e direito.

## Desligar (emergência)

`SAAS_BILLING_MODE=off` e reiniciar. As rotas voltam a 404 e nada é cobrado.
Assinaturas recorrentes **já autorizadas continuam no Mercado Pago**: cancele-as
no painel do Mercado Pago ou religue para que o job de conciliação as reconcilie.

## Formas de pagamento (Feature-033)

| Forma | Como cobra | Observação |
| --- | --- | --- |
| Cartão de crédito | Assinatura recorrente (`/preapproval`) | O Mercado Pago debita a cada período |
| Pix | Cobrança avulsa por período (`/v1/payments`) | QR Code e copia-e-cola na tela; a renovação avisa por e-mail 5 dias antes e no dia |
| Cartão de débito | Checkout Pro só com débito | Atrás de `SAAS_PAYMENT_DEBIT_ENABLED=true`; ligar só depois de homologar no sandbox |
| Boleto | — | Não existe |

Webhook (`POST /api/saas/webhooks/mercadopago`): cadastre no painel do Mercado Pago
os tópicos **`payment`** (Pix e débito) e **`subscription_preapproval`** /
**`subscription_authorized_payment`** (cartão recorrente). A URL e o segredo são os
do passo 3 acima. Pagamento que não é nosso é ignorado; pagamento aprovado numa
tentativa já encerrada vira pendência de conciliação (nunca é ignorado em silêncio).

### Aplicação do Mercado Pago dividida com a agência (Bug-030)

Hoje o SaaS usa **a mesma aplicação** do Mercado Pago que os pagamentos da agência
(`SAAS_MERCADOPAGO_ACCESS_TOKEN` = `MERCADOPAGO_ACCESS_TOKEN`). O painel do MP tem
**uma URL só** de webhook por aplicação. Enquanto for assim:

- A URL cadastrada no painel é **`https://<domínio>/api/pagamentos/webhook`** (a da
  agência). Eventos: **Pagamentos**, **Planos e assinaturas**, **Contestações** e
  **Reembolsos**.
- A rota da agência autentica a notificação e, **antes** de procurar uma order,
  descobre se ela é do SaaS (Pix/débito com referência `lfp_`/`lfd_`, pagamento de
  assinatura recorrente, preapproval, contestação). Se for, grava em
  `SaasWebhookEvent` e processa pela **mesma lógica** de
  `/api/saas/webhooks/mercadopago`, com a mesma chave: a mesma notificação
  chegando pelas duas rotas processa uma vez só. Falha ao processar a do SaaS
  responde **503** (o MP tenta de novo).
- Notificação que não é order da agência nem cobrança do SaaS vira **aviso
  (WARN)** com o id e o tipo — nunca "Falha crítica" no sino.
- `SAAS_MERCADOPAGO_WEBHOOK_SECRET` tem de ser **igual** a
  `MERCADOPAGO_WEBHOOK_SECRET` (é um segredo por aplicação). A rota do SaaS
  continua de pé para quando houver aplicação própria; aí ela passa a ser a URL do
  painel daquela aplicação.

### Pix pago com a tela fechada (conciliação)

Sem webhook, a assinatura ativa pela conciliação: `POST /api/cron/saas-conciliacao`
(protegida por `x-cron-secret`) relê no MP cada tentativa aberta, inclusive Pix
pago com a tela fechada. Ela roda **a cada 10 min** pelo agendador interno do
LeadForge (`Back_end/src/lib/agendador/jobs.ts`, chave `saas-conciliacao`), que só
liga com **`INTERNAL_SCHEDULER=on`** e **`CRON_SECRET`** definidos no `.env` da
VPS. O LeadForge **não** usa `/etc/cron.d` (o `/etc/cron.d/legispro-crons` é do
LegisPro). Para agendar fora do app, o equivalente seria uma linha
`*/10 * * * *` chamando a rota com o cabeçalho `x-cron-secret`.

A tela de pagamento consulta o Mercado Pago em ritmo crescente (5 s até 30 s,
parando aos 10 min) e respeita o `Retry-After` do 429; a mesma tentativa
conferida há menos de 5 s não volta ao provedor (vale entre abas).

Trocar a forma de pagamento vale **na hora**: saindo do cartão, a assinatura do
Mercado Pago é cancelada antes de qualquer gravação (se falhar, nada muda); o Pix
aberto é cancelado; voltando ao cartão nasce uma assinatura nova, que paga a
cobrança vigente (sem cobrar em dobro).

## Homologação no sandbox (antes do `live`)

Fora de produção, com `SAAS_BILLING_MODE=sandbox`, credencial de **usuário de
teste** (vendedor e comprador de teste do Mercado Pago) e a URL pública do app
(túnel) cadastrada como webhook:

1. Criar conta em `/cadastro?produto=erp_juridico`, confirmar o e-mail e criar a
   organização (o cadastro exige o Turnstile de teste).
2. Ativar a verificação em duas etapas (aviso em `/conta/plano` → `/conta/seguranca`).
3. Contratar **cartão de crédito** com o cartão de teste do Mercado Pago (titular
   `APRO`): a assinatura deve ativar pelo webhook e a cobrança ficar paga.
4. Contratar **Pix**: pagar o QR de teste (ou aprovar o pagamento pelo painel do
   sandbox) e conferir a ativação; repetir o evento no painel não pode reprocessar.
5. (Opcional) ligar `SAAS_PAYMENT_DEBIT_ENABLED=true` e testar o **débito**; se o
   Checkout Pro não aceitar débito no sandbox, o débito fica desligado no lançamento.
6. Gestão SaaS › organização › **Assinatura e cobranças**: conferir status, valor,
   vencimento, forma de pagamento e eventos; testar **Estornar** e o webhook `refunded`.

Não existe automação desse roteiro no CI: ele depende de credencial e de rede do
Mercado Pago e roda à mão, uma vez, antes de ligar o `live`.

## Compra real de teste: oferta interna de R$ 5,00

A primeira compra em `live` usa uma oferta **oculta** de R$ 5,00, sem criar um
pacote novo no motor. Como funciona: cada organização é paga pela **versão da
oferta em que está vinculada**, e publicar uma versão **não** a libera para o
cadastro público. Então:

1. Gestão SaaS › Planos › (produto) › novo rascunho: Plus a R$ 5,00/mês; publicar.
   A versão fica oculta (o cadastro e a landing continuam na versão liberada).
2. Vincular a **organização de teste do dono** a essa versão (troca de versão da
   organização, com o aceite do próprio titular).
3. Pagar com o cartão de crédito do dono e, depois, por Pix; conferir ativação,
   e-mails e a cobrança em Gestão SaaS.
4. **Estornar** pelo botão da Gestão SaaS (só o Master, com motivo) ou pelo painel
   do Mercado Pago; o webhook `refunded` atualiza a cobrança e o direito.
5. Encerrar a assinatura de teste e devolver a organização à versão normal. A versão
   de R$ 5,00 permanece publicada, mas sem ninguém nela e sem liberação ao público.
