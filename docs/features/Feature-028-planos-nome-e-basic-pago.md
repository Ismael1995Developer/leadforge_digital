# Feature-028 — Planos: nome editável e Basic com preço

| Campo        | Valor                                                              |
| ------------ | ------------------------------------------------------------------ |
| Status       | 028.1 implementada (2026-11-12); 028.2 implementada (2026-11-12)    |
| Área         | Back_end / Front_End / database                                    |
| Branch       | `feat/feature-023-saas-flow-legispro` (028.1); 028.2 em branch nova |
| Criado em    | 2026-11-12                                                         |
| Responsável  | proprietário / Claude                                              |
| Relacionados | Feature-019 (Planos), 022 (cobrança), 023; decisão G-6 (Basic = `free`) |

## 1. Objetivo

Na aba **Gestão SaaS › Planos**: (1) o Master renomeia os planos (Basic →
Essencial) e o nome vale no sistema inteiro; (2) o Basic deixa de ser
obrigatoriamente "Grátis" e pode ter preço.

## 2. Decisões do dono (2026-11-12)

- Nome: **um nome por plano para todo o sistema**, guardado pela plataforma.
- Basic: **pode ter preço** (valor mensal/anual).

## 3. Etapas

| Etapa | Entrega | Status |
| ----- | ------- | ------ |
| 028.1 | Renomear planos: tabela `SaasPackageLabel`, `GET/PUT /api/painel/saas/rotulos-planos` (só Master), editor "Renomear" no cartão do plano, nome dinâmico na Gestão SaaS, oferta pública, checkout e texto do chamado. Só o **nome** muda; chave interna (`free/plus/premium`), snapshots e dados gravados não. | **Feita** |
| 028.2 | Basic com preço (e o "Grátis" como estado, não como etiqueta fixa). | **Implementada** (branch `feat/feature-028-basic-pago`) |

## 4. Auditoria da 028.2 (por que é uma feature própria)

`free` é o pacote-base **sem pagamento** em todo o motor: `SaasPricedPackageCode =
Exclude<"free">` (`saas-catalog/types.ts`), assinatura/troca de plano só aceitam
`plus|premium` (`saas-billing/validation.ts`, `repository.ts:242`), o preço do
snapshot só existe para Plus/Premium (`public-offer.ts:69`, `offer-patch.ts`), os
direitos tratam `free` como piso que nunca expira (`resolve.ts:206-282`) e o
cadastro gratuito concede `free` (`repository.ts:498`). Tornar o Basic pago muda
máquina de estados, cobrança, troca de plano, direitos e cadastro — **fluxo de
dinheiro**, que exige plano, testes de idempotência/transação e revisão.

## 5. Proposta para a 028.2 (a aprovar)

Introduzir o conceito **"plano de entrada pago"** sem mexer no `free` existente:
campo `free: boolean` por plano na versão da oferta (padrão `true` no Basic);
quando `false`, o Basic ganha `pricing.packages.free`, passa a ser assinável e o
cadastro gratuito deixa de existir para aquela versão. Etapas: modelo/validação →
motor de direitos → assinatura e troca de plano → cadastro → UI (liga/desliga
"Gratuito" e campos de preço) → testes de dinheiro. Sem mudar versões já
publicadas nem quem já é Basic.

## 6. Andamento

| Data | Etapa | Entregue | PR | Observação |
| ---- | ----- | -------- | -- | ---------- |
| 2026-11-12 | 028.1 | Renomear planos (ver tabela) | — | 5 testes do módulo de nomes; 75 testes das telas SaaS; migration `20261122130000_saas_package_labels` aplicada no `leadforge_test` |
| 2026-11-12 | 028.2 | Plano escrito | — | Aguardando aprovação e branch própria |
| 2026-11-12 | 028.2 | Decisões do dono: organização sem assinatura recebe só a promoção de 90 dias (depois, leitura e exportação); versões antigas e organizações com Basic gratuito não mudam. Implementado: enum `SaasPackageCode` ganha `free` (migration `20261123120000`); preço do Basic em `pricing.packages.free`; a versão que o publica não tem piso gratuito; `priceCharge` recusa assinar Basic sem preço na versão; patch aceita `free` e `free: null` (volta a gratuito); tela com "Cobrar por este plano"; checkout e oferta pública usam os nomes configurados. Achado pelo teste de integração: `loadEffectiveRights` não repassava `pricing` ao resolvedor. | Testes unitários (preço, patch, resolvedor, tela) e integração (assinar Basic pago, idempotência, sem liberar antes do pagamento) | Gate completo pendente |
