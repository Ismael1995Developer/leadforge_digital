# Feature-072 — Checkout hospedado da Ultratech na LeadForge

| Campo        | Valor                                                                  |
| ------------ | ---------------------------------------------------------------------- |
| Status       | Em revisão (PR aberto)                                                 |
| Área         | Back_end / Front_End / WebSite                                         |
| Branch       | `feat/feature-072-ultratech-checkout-hospedado`                        |
| Criado em    | 2026-12-15                                                             |
| Responsável  | dono do produto / agente                                               |
| Relacionados | Feature-069.2 (preço no servidor), checkout self-service (PR 4E.4/4E.5) |

## 1. Objetivo

O site da Ultratech deixa de cobrar com Mercado Pago próprio. O pagamento do
projeto de microgeração e da assinatura de plano passa a acontecer na
LeadForge, como já acontece com o LegisPro: o site recebe um link e só leva o
navegador até ele.

## 2. Escopo

- **Entra:** `checkoutUrl`/`checkoutExpiraEm` nas respostas de
  `/api/public/projetos-solar` e `/api/public/planos-ultratech`; página
  `/checkout/ultratech/[token]`; Invoice sob demanda no espaço `solar`; botão
  "Voltar para a Ultratech" com URL fixa; registro do pagamento no
  projeto/cliente e e-mails do plano depois da baixa.
- **Fica de fora:** remoção das rotas antigas de repasse
  (`/projetos-solar/pagamento`, `/planos-ultratech/pagamento`), só depois que a
  Ultratech nova estiver publicada; webhook de volta para a Ultratech (ela não
  tem banco e não guarda estado de pagamento).

## 3. Fluxo atual

Intake cria Project/Client no `solar` e devolve `valorDevido` → a Ultratech
assina um token próprio, cobra no Mercado Pago dela e repassa o resultado para
`/projetos-solar/pagamento` ou `/planos-ultratech/pagamento`
(`lib/intake/solar-payment.ts`, `solar-plano-payment.ts`), que gravam o Payment
com `reference` = projectId/clientId e conferem o valor (Feature-069.2).

## 4. O que já existe e será reutilizado

| Necessidade | Existente | Decisão |
| ----------- | --------- | ------- |
| Token assinado e sem estado | `lib/checkout/session-token.ts` | Mesmo molde, domínio próprio |
| Página de cobrança (cartão, Pix, boleto, 3DS) | `/cobranca/[token]` + `CobrancaCheckout` | Usar sem mudar o fluxo |
| Valor autoritativo no gateway | `resolveInvoiceCheckout` + `/api/pagamentos/criar` | Usar |
| Baixa idempotente com conferência de valor | `settleInvoiceFromApprovedPayment` → `afterInvoiceSettled` | Estender com um passo isolado |
| Invoice sob demanda e idempotente | `lib/checkout/invoice.ts` | Mesmo molde (lock + marcador) |
| E-mails do plano pago | `lib/intake/solar-plano-emails.ts` | Usar |

## 5. Arquitetura escolhida

Opção (a): Invoice no espaço `solar` + `/cobranca/<shareToken>`, com a página
de token assinado na frente. `lib/intake/ultratech-checkout-token.ts` (token),
`lib/intake/ultratech-checkout.ts` (link, página, Invoice, pós-baixa),
rotas `checkout/ultratech/[token]` (page) e
`api/public/checkout/ultratech/[token]/invoice` (POST).

Descartada a opção (b) (cobrança direta com novo prefixo de `reference`):
exigiria mexer no controller do Nest, na reconciliação e no `GET :id`, que são
o núcleo do pagamento.

## 6. Regras de negócio

- Valor = devido calculado no servidor na intake (`precoEstimado` /
  `valorPlano`); o token carrega o valor em centavos e o link vira 404 se o
  devido mudar.
- Sem valor (zero, sob consulta) → `checkoutUrl: null`.
- Uma Invoice aberta por pedido; plano trocado cancela a pendente antiga.
- Pedido já pago pelo repasse antigo não ganha nova cobrança.
- Vencimento em 3 dias; `chargeSentAt` preenchido (o cron não reenvia).
  Vencida, segue a regra normal de bloqueio do espaço.
- Aprovado abaixo do devido não dá baixa (fica para revisão).

## 7. Dados e migrations

Sem migration. Vínculo em `Project.data.checkoutUltratech` /
`Client.data.checkoutUltratech` (`invoiceId`, `valorCentavos`, `pagoEm`,
`paymentId`, `emailsEnviados`) e `Payment.metadata.ultratech`.

## 8. Segurança

Token HMAC (`AUTH_SECRET`, domínio próprio, TTL 48 h, comparação em tempo
constante); nenhum id solto na URL; `referrer: no-referrer`; rota POST pública
com rate limit e sem ler o corpo; 404 genérico para qualquer token ruim;
transação com advisory lock contra corrida; URL de retorno fixa (sem open
redirect) e status de lista fechada; intake segue com `x-intake-secret`
(`secretMatches`), 401/503.

## 8.1 UX/UI e performance

Página nova com marca Ultratech, valor, "Ir para o pagamento" (estado
carregando/erro) e "Pagar depois e voltar". `/cobranca` mostra o botão de
volta só nas faturas do checkout da Ultratech. Consulta nova por caminho JSON
restrita a tenant + espaço, só na página de cobrança e na baixa.

## 9. Etapas de entrega

| Etapa | Objetivo | Critério de aceite |
| ----- | -------- | ------------------ |
| 072.1 | Link na intake, página, Invoice e pós-baixa | Testes de integração verdes |

## 10. Validação

`ultratech-checkout-token.test.ts` (unitário) e
`ultratech-hosted-checkout.integration.test.ts` (banco de teste): link,
404 genérico, valor do servidor, idempotência (inclusive concorrente), troca
de plano, legado, baixa, e-mails uma vez, valor menor, retorno fixo, 401/503.

## 11. Riscos e pontos em aberto

- A origem de `LEADFORGE_INTAKE_URL` na Ultratech precisa ser igual à de
  `NEXT_PUBLIC_BASE_URL` aqui; senão o site descarta o link.
- Plano pago: o cliente recebe também o recibo genérico da cobrança.

## 12. Andamento

| Data | Etapa | Entregue | PR | Observação |
| ---- | ----- | -------- | -- | ---------- |
| 2026-12-15 | 072.1 | Checkout hospedado | (este PR) | Sem migration, sem deploy |
