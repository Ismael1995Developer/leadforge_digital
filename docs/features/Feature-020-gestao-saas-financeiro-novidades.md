# Feature-020 — Gestão SaaS, onda 2 (financeiro, cupons, novidades)

| Campo        | Valor                                                                  |
| ------------ | ---------------------------------------------------------------------- |
| Status       | Em execução (empilhada sobre a Feature-019, ainda não mergeada)                            |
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
| 2026-11-11 | 020.1 | **Escopo reduzido, por evidência:** a IA já é bloqueada por política para todo tenant SaaS (Feature-017.4c, `assertAiAllowed` e `aiCents` = 0 em todo pacote) e não existe um ponto único de chamada (6 módulos chamam provedores). O custo de IA por organização é zero por construção; `AiUsageEvent` seria infraestrutura especulativa e **não foi criada**. O registro de uso entra quando a IA virar complemento (D16). A Financeiro mostra R$ 0 com a razão e a margem como "indisponível" (sem custo cadastrado; mostrar 100% enganaria) | — | Sem migration |
| 2026-11-11 | 020.2 | `lib/saas-metrics/` : `compute.ts` puro (MRR, ARR, variação do MRR na janela, receita média por organização, churn de logos e de receita, crescimento por mês, inadimplência, receita por organização, selo Simulado), `assignments.ts` puro (concessões simuladas → contratos: encerra por `ended`, troca de pacote e prazo vencido) e `load.ts` (assinaturas reais + eventos de cobrança + concessões + cobranças abertas vencidas, preço congelado na versão de cada contrato; assinatura real tem prioridade sobre concessão). `GET api/painel/saas/financeiro` (Nest, só Master). Definições escritas no topo de `compute.ts`. Testes: 21 unitários (bordas: sem base = percentual nulo, nunca NaN; virada de ano; um contrato por organização em quem paga) + 3 de contrato no banco de teste (401/403, MRR de ponta a ponta com versão de preço e concessão, sem dado pessoal e sem tocar em cobrança) | — | Com a cobrança desligada tudo é simulado (preço de teste × pacotes concedidos) e a tela marca o selo. Ollama não usado |
| 2026-11-11 | 020.3 | Aba **Financeiro** (`/dashboard/saas/financeiro`): cartões de MRR (com variação em 30 dias), ARR, receita média, inadimplência (contratos e valor vencido), churn de clientes e de receita (traço quando não há base), custo de IA (R$ 0 com a razão) e margem ("indisponível"), contratos novos por mês (barras acessíveis em lista) e receita por organização com link, plano em palavras e selo Simulado. Aviso fixo quando há valores de teste. Ordem final das abas: Visão geral, Organizações, Planos, Financeiro, Comunicação, Suporte. 5 testes de componente | — | Só leitura. **Não visto no navegador.** Ollama não usado |
| 2026-11-11 | 020.4 (backend) | **Escopo recortado e justificado:** a cotação e a cobrança SaaS (hash da cotação, linhas que somam o total, ciclos e renovação) são o caminho do dinheiro e estão fechadas em produção; ligar cupom nelas agora alteraria fluxo financeiro que não dá para exercitar de ponta a ponta. Entra o **catálogo de cupons, a regra de desconto pura e a simulação pelo servidor**; **aplicar o cupom na cobrança fica para quando o billing for ligado** (e a tabela de resgate nasce junto). **`Coupon` da agência não foi estendido:** é só percentual, por espaço, usado no orçamento solar; misturar quebraria o CRUD dele. **Migration aditiva** `20261117120000_saas_coupons` (+ `down.sql`): `SaasCoupon` com CHECKs (percentual 1–90, valor fixo em centavos, ciclos 1–24, uso ≥ 0) e índice parcial único do código entre os não apagados; aplicada só no `leadforge_test`, diff vazio. `lib/saas-coupons/` (`evaluate` puro: 7 motivos de recusa, o desconto nunca zera a cobrança; `validation` com edição sem padrões; `repository`). Nest `GET/POST/PATCH/DELETE api/painel/saas/cupons` e `POST cupons/simular` (só Master): código normalizado em maiúsculas, 409 no código repetido, código imutável depois de usado, limite não pode ficar abaixo dos usos, soft delete libera o código, trilha `saas.coupon_changed` sem dado pessoal. A simulação checa a elegibilidade antes do preço e usa o preço da última oferta publicada (o corpo não escolhe valor). Testes: 11 unitários + 7 de contrato no banco de teste (401/403, criar/duplicado, corpo estrito, edição parcial, soft delete, simulação, cobrança intacta) | — | Sem tela ainda. Resgate, contagem de uso real e aplicação na cobrança seguem pendentes e inertes. Ollama não usado |
| 2026-11-11 | 020.4 (tela) | Seção **Cupons e descontos** na aba Planos: lista (código, desconto e duração, audiência em palavras, usos, vigência), criar/editar em diálogo (percentual ou valor fixo em reais → centavos, plano, produto, ciclos, janela, limite), pausar/ativar, excluir com confirmação que nomeia o cupom, **simulador** (código, produto, plano, ciclo → "de R$ X por R$ Y" ou o motivo da recusa) e aviso fixo de que o cupom ainda não é aplicado em cobrança. Helper de data de formulário extraído para `saas/dates.ts` (segundo uso, reaproveitado pela Comunicação). 8 testes | — | **Não visto no navegador.** Ollama não usado |
| 2026-11-11 | 020.5 | **Central de novidades** sem tabela nova: a novidade é um `SaasAnnouncement` com `kind = NEWS` e o "lido" reusa `SaasAnnouncementDismissal` (anúncio + usuário). `selectNews` puro (mesma janela e segmentação; lista, não "um por formato"; mais nova primeiro; máximo 30), `listFlowNews` e `markNewsRead`. Rotas Next `GET api/flow/novidades` (itens, marca de lida e total de não lidas) e `POST api/flow/novidades/lidas` (só o PRÓPRIO usuário, idempotente), na lista de rotas liberadas e na trava (sem exceção nova: o `owner.ts` já cobre). `/flow/novidades` com a marca "Novo" que persiste na visita, contador de não lidas na navegação (some ao abrir) e texto sempre como texto. Aba Comunicação: tipo Anúncio × Novidade (novidade esconde formato e pré-visualização). Testes: 4 unitários (`selectNews`) + 3 de integração no banco de teste (segmentação, promoção nunca vira novidade, leitura por usuário e idempotente, sem vazamento, Master 403, anônimo 401) + 5 do Flow + 2 da gestão | — | Sem migration. **Não visto no navegador.** Ollama não usado |
| 2026-11-11 | 020.6 | Fechamento da onda 2: documentação (`docs/FEATURES.md`), verificações abaixo. **Ainda pendentes (devidos pelo dono):** `make check`, migrations 019.6, 019.8 e 020.4 no `leadforge_dev` (com backup), reiniciar Nest e Next, conferência no navegador das duas ondas (Master, titular e membro; 360 e 1280 px; teclado; sem erro no console), push e PR | — | A onda 1 ainda não foi verificada nem enviada: a 020 está empilhada sobre ela. |
