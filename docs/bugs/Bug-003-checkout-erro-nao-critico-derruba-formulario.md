# Bug-003 — Erro não crítico do Payment Brick apagava o formulário (boleto "não funciona")

| Campo       | Valor                                                              |
| ----------- | ------------------------------------------------------------------ |
| Status      | Corrigido                                                          |
| Gravidade   | S1                                                                 |
| Tipo        | Defeito antigo                                                     |
| Área        | WebSite (`components/pagamentos/CheckoutBrick.tsx`)                |
| Branch      | `fix/bug-001-env-local-e-mercadopago`                              |
| Aberto em   | 2026-10-28                                                         |
| Relacionado | Bug-002; relato do dono "o boleto não funciona"                    |

## 1. Relato

O dono relatou que o boleto não funcionava. A opção "Boleto" aparece no
checkout, mas o pagamento por boleto não se completava.

## 2. Reprodução

Em produção (`https://leadforgedigital.com.br/pagamento/teste`), só
observação, sem pagar:

1. Escolher **Boleto**: o formulário aparece.
2. Digitar um CEP: o Brick consulta
   `api.mercadolibre.com/countries/BR/zip_codes/<cep>`, que responde **401**.
3. O Brick chama `onError` com `{ type: "non_critical", cause: "get_address_data_failed" }`.
4. O `CheckoutBrick` trocava o formulário inteiro por "Erro ao carregar o
   formulário.". O cliente não tinha como seguir.

O mesmo acontecia no cartão com qualquer erro não crítico (ex.:
`missing_payment_information` quando a bandeira não é reconhecida).

## 3. Evidências

| Verificação                                                       | Resultado                                                         |
| ----------------------------------------------------------------- | ----------------------------------------------------------------- |
| Produção: Boleto + CEP                                            | Formulário some; "Erro ao carregar o formulário."                 |
| Tipos do SDK (`IBrickError`)                                      | `type: "non_critical" \| "critical"`; `onError` é chamado "para todos os casos de erro" |
| Local com a correção: Boleto + CEP (401) + endereço à mão          | Order `pending / waiting_payment`, "Abrir boleto", cancelamento OK |
| Local com a correção: cartão de teste (APRO)                      | `approved / accredited`                                           |
| Local com a correção: cartão recusado (OTHE)                      | Mensagem "O banco emissor recusou o pagamento…"                   |
| Local com a correção: Pix                                         | QR Code, polling e cancelamento OK                                |
| `CheckoutBrick.test.tsx` no código antigo                          | Falha (erro não crítico chamava `onResult`)                       |

## 4. Causa raiz

`onError` do `CheckoutBrick` tratava todo erro do Brick como fatal e chamava
`onResult({ ok: false })`, o que faz os consumidores (`CobrancaCheckout`,
`CheckoutTeste`, `PacoteCheckout`, `BioGeneratorForm`) desmontarem o Brick.
Erro não crítico é para o Brick mostrar no próprio formulário. A consulta de
CEP do Mercado Pago responder 401 é do lado deles; o defeito nosso era
derrubar o formulário por causa disso.

## 5. Correção

- `onError` só derruba o formulário quando `type === "critical"`; registra
  `type` e `cause` no console (códigos do MP, sem dado do pagador).
- Junto, encontrado no mesmo teste: a recusa mostrava ao cliente o código
  técnico ("PAY01…: rejected_by_issuer"). `mensagemParaPagador` traduz os
  motivos do MP para orientação em português; o código cru fica no console.
- Testes: `CheckoutBrick.test.tsx` (não crítico mantém o formulário; crítico
  derruba) e `mensagem-pagador.test.ts`.

## 6. Alcance

Todos os checkouts que usam o `CheckoutBrick`: link de cobrança, pacote do
site, gerador de bio e página de teste. Boleto era o caso mais frequente
(todo cliente digita CEP).

## 7. Andamento

| Data       | O que aconteceu                                        | PR   |
| ---------- | ------------------------------------------------------ | ---- |
| 2026-10-28 | Reproduzido em produção, corrigido e testado ponta a ponta | #490 |
