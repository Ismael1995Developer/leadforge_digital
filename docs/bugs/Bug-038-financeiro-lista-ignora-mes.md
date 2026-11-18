# Bug-038 — A lista do Financeiro ignorava o filtro de mês/ano

| Campo       | Valor                                                                                        |
| ----------- | -------------------------------------------------------------------------------------------- |
| Status      | Corrigido no código (branch da Feature-045)                                                  |
| Gravidade   | S3 — a tela mostrava lançamentos de todos os meses sob cartões que diziam "no mês"           |
| Tipo        | Defeito antigo                                                                               |
| Área        | Back_end (`financeiro/financeiro.controller.ts`)                                             |
| Branch      | `feat/feature-045-performance-2`                                                             |
| Aberto em   | 2026-11-18                                                                                   |
| Relacionado | Feature-007.1 (mês/ano em `InvoiceListFilters`, usado só por Gastos Variáveis), Feature-045.5 |

## 1. Relato

Achado na Feature-045.5 e confirmado como falha pelo dono. A tela do
Financeiro abre com o filtro no mês atual, e os cartões do topo dizem "Total
pago no mês" e "Falta pagar no mês". A lista embaixo, porém, mostrava
lançamentos de todos os meses.

## 2. Reprodução

`gastos-variaveis.contract.integration.test.ts`, caso "Bug-038". Com um
lançamento deste mês e outro do mês seguinte, `GET /api/painel/financeiro?month=MM&year=AAAA`
devolvia os dois.

## 3. Causa raiz

O controller lia `month` e `year` da query e repassava os dois só ao
`getFinanceStats` (cartões). O `listInvoices`/`listInvoicesPage` recebia
`{ q, type, status, category, overdueOnly }`, sem mês e ano. O repositório já
sabia filtrar por mês desde a Feature-007.1, mas essa rota nunca passou os
filtros para a lista.

## 4. Correção

O controller passa `month` e `year` também para a lista. O teste do caso
"Bug-038" falhava antes e passa depois. Sem mês e ano, a lista continua trazendo
todos os lançamentos.
