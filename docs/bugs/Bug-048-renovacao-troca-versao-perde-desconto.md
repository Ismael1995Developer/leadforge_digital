# Bug-048 — Renovação que troca de versão perdia cupom e crédito

| Campo       | Valor                                                     |
| ----------- | --------------------------------------------------------- |
| Status      | Corrigido na branch, sem publicação                       |
| Gravidade   | S2                                                        |
| Tipo        | Defeito antigo                                            |
| Área        | Back_end / database                                       |
| Branch      | `feat/feature-078-convenios`                              |
| Aberto em   | 2026-12-26                                                |
| Relacionado | Feature-078 (achado na auditoria), Feature-038.3          |

## 1. Relato

A assinatura com cupom ou crédito deveria manter o abatimento em toda
renovação. Quando a renovação também trocava a versão da oferta, a cobrança
saía pelo preço cheio.

## 2. Reprodução

`Back_end/src/lib/saas-billing/version-transition.integration.test.ts`, bloco
"Bug-048". Antes da correção: cobrança de 1000 em vez de 750.

## 3. Evidências

| Verificação                                   | Resultado                                                                      |
| --------------------------------------------- | ------------------------------------------------------------------------------ |
| Teste antes da correção                       | falhou: 1000 em vez de 750                                                     |
| Teste só com a correção do código             | falhou: o gatilho do banco recusou com `saas_transition_price_increase`        |
| Suíte inteira com código e gatilho corrigidos | 62 de 62                                                                       |

## 4. Causa raiz

1. Em `createRenewalCharge` (`saas-billing/repository.ts`), o ramo
   `decision.kind === "valid"` gravava a cobrança de destino sem chamar
   `applyChargeAdjustments`.
2. `saas_version_transition_update_guard()` comparava o teto de preço linha a
   linha e não reconhecia as linhas negativas `discount.*` e `credit.*`.

## 5. Correção

- O ramo aplica os abatimentos dentro do mesmo savepoint da cobrança.
- A migration `20270105100000_transition_guard_adjustments_bug_048` redefine a
  função: o teto compara o preço de lista (linhas positivas). O desconto não
  serve para esconder aumento.

## 6. Alcance

Afetava qualquer assinatura com cupom ou crédito que trocasse de versão na
renovação. Cobranças já emitidas não são alteradas por esta correção. Não foi
levantado se houve caso em produção.

## 7. Andamento

| Data       | O que aconteceu                         | PR |
| ---------- | --------------------------------------- | -- |
| 2026-12-26 | Achado, reproduzido e corrigido         | —  |
