# Feature-020 — Gestão SaaS, onda 2 (financeiro, cupons, novidades)

| Campo        | Valor                                                                  |
| ------------ | ---------------------------------------------------------------------- |
| Status       | Planejada (depende da Feature-019 mergeada)                            |
| Área         | Back_end + Front_End / database: migrations aditivas (020.1 e 020.4)   |
| Branch       | `feat/feature-020-gestao-saas-financeiro`                              |
| Criado em    | 2026-11-11                                                             |
| Responsável  | proprietário (pedido) / Claude (execução por etapa)                    |
| Relacionados | Feature-019 (decisões G-1 a G-6), 015, 017                             |

## 1. Objetivo

A Gestão SaaS ganha o lado financeiro: MRR, ARR, churn, receita por
organização, crescimento de assinantes, inadimplência, custo de IA e margem;
cupons e descontos de plano; e a central de novidades exibida no `/flow`.

## 2. Escopo

- **Entra:** log de uso de IA; métricas SaaS puras; aba Financeiro; cupons
  SaaS; novidades (`SaasAnnouncement` com `kind = NEWS`).
- **Fica de fora:** cobrança real (segue desligada, `SAAS_BILLING_MODE`);
  preço visível ao cliente (D6). Com a cobrança desligada, toda métrica
  aparece com o selo **"Simulado"** (preço `internal_test` × pacotes
  concedidos).

## 3. O que já existe e será reutilizado

| Necessidade              | Existente                                                              | Decisão                                                        |
| ------------------------ | ---------------------------------------------------------------------- | -------------------------------------------------------------- |
| Margem por plano         | `bolten-margin.ts` (`marginPercent`, `groupMarginByPlan`)              | Reusar o padrão puro; a fonte de dados é nova                  |
| Comparação de período    | `financeiro/consolidated.ts` (`previousPeriod`, `sumFigures`)          | Reusar                                                         |
| Fontes SaaS              | `SaasSubscription`, `SaasCharge`, `SaasPackageAssignment`              | Usar; nada disso lê `Invoice`                                  |
| Cupom                    | `Coupon`, `lib/cupons` (`validateCouponForCheckout`, `incrementCouponUsage`), `CouponForm` | Estender com escopo SaaS; sem tabela paralela |
| Cotação                  | `saas-billing` (cotação)                                               | Aplicar o desconto só no servidor                              |
| Anúncio                  | `SaasAnnouncement` (019.6)                                             | Estender com `kind = NEWS`; sem tabela nova                    |
| Teto de IA               | `Tenant.aiMonthlyLimitCents`, `ai/policy.ts`                           | Ler; o log de uso é novo (não existe nada)                     |

Antes de criar `AiUsageEvent`, nova busca prévia confirma que não há log de
tokens ou custo.

## 4. Etapas de entrega

| Etapa | Entrega                                                                                                                                  |
| ----- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| 020.1 | `AiUsageEvent` (tenant, space, recurso, tokens, custo em centavos) gravado no ponto único de chamada da IA; falha no log nunca derruba a chamada |
| 020.2 | `lib/saas-metrics/` (puro + testes): MRR, ARR, churn de logos e de receita, receita por organização, novas assinaturas, inadimplência, custo de IA e margem |
| 020.3 | Aba Financeiro: cartões, comparação com o período anterior, tabela por organização, cobranças e inadimplência                           |
| 020.4 | Cupons e descontos SaaS: produto, pacotes, tipo % ou fixo, ciclos, validade, limite; validação e resgate idempotentes só no servidor; inerte com a cobrança desligada |
| 020.5 | Novidades: aba Comunicação › Novidades, `/flow/novidades` com contador de não lidas (`lastSeenNewsAt` por usuário)                       |
| 020.6 | Fechamento: navegador, docs, `make check`, PR                                                                                            |

## 5. Segurança e regras

Valor, desconto e métrica calculados no servidor; resgate de cupom idempotente
e em transação, com trilha e autor; rotas de gestão `requireMasterAdmin`; rotas
do `/flow` `@TenantScoped` com teste A × B. Migrations aditivas com `down.sql`,
validadas no `leadforge_test`. Sem dado pessoal em log. Percorrer
`cybersecurity/padrao-de-seguranca.md` (dinheiro) em 020.2 e 020.4.

## 6. UX/UI

Quatro estados, selo "Simulado" visível em todo número derivado de pacote
simulado, 360 e 1280 px, teclado e contraste AA.

## 7. Validação

Focados por etapa (unitário nas métricas; integração no `leadforge_test`).
Ao fechar a onda: navegador e um `make check`, depois push e PR.

## 8. Andamento

| Data       | Etapa | Entregue         | PR | Observação                  |
| ---------- | ----- | ---------------- | -- | --------------------------- |
| 2026-11-11 | Plano | Plano escrito    | —  | Aguarda a Feature-019       |
