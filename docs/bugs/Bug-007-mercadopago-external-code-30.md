# Bug-007 — Mercado Pago recusa a cobrança: `external_code` do item acima de 30 caracteres

| Campo       | Valor                                                                    |
| ----------- | ------------------------------------------------------------------------ |
| Status      | Corrigido no código                                                      |
| Gravidade   | S2                                                                       |
| Tipo        | Regressão                                                                |
| Área        | Back_end                                                                 |
| Branch      | `fix/bug-007-mercadopago-external-code`                                  |
| Aberto em   | 2026-11-01                                                               |
| Relacionado | Bug-002 (§ 3.3), commit `e342d1b9` (introduziu), `lib/pagamentos`        |

## 1. Relato

Na página pública de cobrança de uma fatura (horas da MyFamily, R$ 4.869,38),
o botão "Pagar com Pix" devolve: _Não foi possível processar o pagamento.
'$.items[0].external_code' - length must be <= 30, but got 32_. Nenhuma order é
criada, então o cliente não consegue pagar.

## 2. Reprodução

Teste unitário com uma referência do tamanho real (`invoice:` + cuid de 25
caracteres), em `Back_end/src/lib/pagamentos/mercadopago.test.ts`:

```
× mercadoPagoItemExternalCode > nunca passa de 30 caracteres; com id real fica só o id da fatura
  (antes: "invoicecmhf3k2x10000abcd1234efgh", 32 caracteres)
✓ depois: "cmhf3k2x10000abcd1234efgh"
```

## 3. Evidências

| Verificação                                       | Resultado                                                                            |
| ------------------------------------------------- | ------------------------------------------------------------------------------------ |
| Mensagem do Mercado Pago na tela                  | `items[0].external_code` com 32 caracteres; máximo 30                                |
| Documentação da Orders API (MCP do Mercado Pago)  | `items[].external_code`: "Max. 30 characters"; `external_reference`: máximo 64       |
| Referência da fatura                              | `invoice:${invoice.id}` (`faturamento-horas/repository.ts`, `cancel-invoice-payment.ts`) |
| Teste do Bug-002 para o campo                     | usava `invoice:inv-123` (14 caracteres), por isso não pegou o limite                 |

## 4. Causa raiz

`mercadoPagoItemExternalCode` (`Back_end/src/lib/pagamentos/mercadopago.ts`)
devolvia a referência normalizada inteira: `invoice:<cuid>` vira `invoice` +
25 caracteres = 32. O campo entrou no corpo da order em `e342d1b9`
(2026-10-28, Bug-002 § 3.3) e desde então toda order de fatura é recusada,
seja Pix, cartão ou boleto, porque os três métodos enviam o mesmo item.

## 5. Correção

`mercadoPagoItemExternalCode` respeita o máximo de 30 caracteres. Quando a
referência normalizada cabe, ela continua igual, inclusive no caso curto já
testado. Quando não cabe, fica só o id depois do último `:` (o da fatura) e o
que ainda passar de 30 é cortado.

`mercadoPagoExternalReference` respeita o máximo de 64 caracteres do
`external_reference`, cortando no começo, porque os ids ficam no fim. Isso
corrige o checkout de pacote de site (§ 6), aprovado pelo dono no mesmo dia.
A baixa da fatura compara a referência devolvida pelo Mercado Pago com essa
mesma função (`cobranca/repository.ts`, `provider_reference_mismatch`), então
o envio e a conferência continuam iguais. Para faturas nada muda: a referência
tem 32 caracteres. A baixa do pacote de site usa o `Payment.reference` gravado
no nosso banco, e não o valor devolvido.

Os dois testes que reproduzem falharam antes (32 e 65 caracteres) e passam
depois. As suítes de `lib/pagamentos`, `lib/cobranca`, `src/pagamentos`,
`lib/sitePackages` e `lib/bio-instagram` passam contra o `leadforge_test`
(16 arquivos, 109 testes).

## 6. Alcance

- **Faturas** (`invoice:<id>`): corrigidas por esta mudança.
- **Bio Instagram** (`reference = visitorToken`): o `external_code` também
  respeita o limite agora.
- **Pacote de site** (`sitepkgcheckout:<clientId>:<sitePackageId>`): normalizada,
  a referência tem 65 caracteres, e o máximo do `external_reference` é 64. A
  conta vem dos três ids, todos cuid de 25 caracteres, e não de uma recusa
  vista em produção. Também está corrigido nesta entrega (§ 5).
- Não há dado gravado a reparar: a order era recusada antes de existir.

## 7. Andamento

| Data       | O que aconteceu                                                             | PR |
| ---------- | --------------------------------------------------------------------------- | -- |
| 2026-11-01 | Relato do dono com print; causa achada; teste e correção; registro aberto   |    |
| 2026-11-01 | Dono aprova corrigir também o `external_reference` (pacote de site, 65 > 64) |    |
| 2026-11-01 | Mergeado na `main` (`ed507ca2`); falta o deploy manual | #505 |
