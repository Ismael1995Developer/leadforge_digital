# Bug-044 — Isenção ignorada na contratação e plano Basic trocado por `plano=free`

| Campo       | Valor                                                                        |
| ----------- | ---------------------------------------------------------------------------- |
| Status      | Corrigido no código (P0 comercial); identidade única LegisPro em andamento   |
| Gravidade   | S1                                                                           |
| Tipo        | Defeito antigo                                                               |
| Área        | Back_end, Front_End                                                          |
| Branch      | `fix/bug-044-isencao-plano-credencial-legispro`                              |
| Aberto em   | 2026-11-27                                                                   |
| Relacionado | Feature-048.7 (isenção), Feature-036 (checkout único), Bug-042, Feature-033 |

## 1. Relato

Esperado: organização com isenção ativa no LegisPro não recebe cotação,
assinatura, cobrança nem tentativa de pagamento. A escolha `basic` da landing
chega ao checkout como Basic.

Observado (produção, relatado pelo dono): a assinatura
`cmwzbml5c0026bo5za9abkvre` ficou `pending_payment` com cobrança de 5990
centavos mesmo com isenção ativa; há tentativa pendente
`cmwzbmlcv002cbo5zn2xutqoq`. `/assinar?produto=erp_juridico&plano=basic&ciclo=monthly`
responde 307 para `/checkout?...&plano=free`, que parece plano gratuito.

## 2. Reprodução

Testes de integração em `leadforge_test` (`self-service.integration.test.ts`,
bloco "isenção de cobrança"); o comportamento "antes" vem da leitura do código:

1. Isentar a organização e pedir cotação ou contratar com cotação obtida antes
   da isenção: antes, cotava e criava `pending_payment` com cobrança aberta.
2. Contratar (pendente) e depois isentar: antes, a assinatura e a cobrança
   aberta continuavam (só assinaturas pagas eram encerradas).
3. Isenção gravada com cobrança aberta já existente (estado do incidente):
   antes, `startPayment` criava a tentativa no provedor.

## 3. Evidências

| Verificação | Resultado |
| ----------- | --------- |
| `buildQuote` (`saas-billing/quote.ts`) | Não consultava `SaasPackageAssignment` |
| `createSubscriptionIntent` (`saas-billing/repository.ts`) | Só barrava assinatura viva; isenção não contava |
| `startPayment` (`saas-billing/payments.ts`) | Só olhava a cobrança e a assinatura |
| `loadCheckoutState` (`saas-checkout/state.ts`) | Isento era `ready`: o checkout abria normalmente |
| `setExemption` (`saas-catalog/exemption.ts`) | Encerrava só `LIVE` pago; `pending_payment` ficava com cobrança aberta |
| `/assinar` (`Front_End/src/app/assinar/route.ts`) | Gravava o código interno `free` (o Basic pago) na URL |
| `/checkout` (`Front_End/src/app/checkout/page.tsx`) | Sem plano válido, caía em `free/monthly` em silêncio |

## 4. Causa raiz

A isenção só era lida no cálculo do direito; nenhum passo da cobrança a
consultava. Na URL, o código interno `free` (pacote Basic, pago) vazava como
nome público, e o checkout tinha um padrão silencioso para plano ausente.

## 5. Correção

1. `saas-billing/exemption-guard.ts`: mesmo critério de `getExemptionView`
   (pacote simulado `active`, sem prazo ou com prazo futuro). Erro `EXEMPT`
   (409) em `buildQuote`, `createSubscriptionIntent` (sob o lock da intenção)
   e `startPayment` (dentro da transação, antes de criar a tentativa).
2. `loadCheckoutState`: isento vai para `/conta/plano`.
3. `setExemption` (concessão): abandona a assinatura `pending_payment` do
   produto; a cobrança aberta vira `void` pela transição terminal existente.
4. `publicPlanCode`: na URL o pacote `free` sai como `basic` (`/assinar`,
   `signupDestination`, `/conta/plano`, retorno do login no checkout).
   `parseSignupPlanChoice` continua aceitando os dois.
5. `/checkout` sem plano válido mostra aviso e link para os planos; nenhuma
   contratação é oferecida.

## 6. Alcance

- Qualquer organização isenta que tenha aberto o checkout.
- Dados em produção NÃO foram alterados. Limpeza manual a decidir com o dono:
  assinatura `cmwzbml5c0026bo5za9abkvre` e tentativa
  `cmwzbmlcv002cbo5zn2xutqoq` (reaplicar a isenção pelo painel aciona o item 3).
- Pagamento que chegar depois de uma cobrança anulada segue a conciliação
  existente (nunca é ignorado).

## 7. Andamento

| Data       | O que aconteceu | PR |
| ---------- | --------------- | -- |
| 2026-11-27 | Causa confirmada no código; correção e 4 testes de integração (`leadforge_test`) + testes de URL. 391 testes das suítes vizinhas verdes; `tsc`, ESLint e Prettier verdes | — |
