# Bug-034 — Indicação de cadastro do LegisPro nunca converte

| Campo       | Valor |
| ----------- | ----- |
| Status      | Corrigido no código (sem merge) |
| Gravidade   | S3 — recompensa e comissão do LegisPro não são registradas; nada de dinheiro errado |
| Tipo        | Defeito antigo |
| Área        | Back_end |
| Branch      | `feat/feature-038-growth-engine` |
| Aberto em   | 2026-11-16 |
| Relacionado | Feature-021.6, Feature-032 (linha 136), Feature-038 |

## 1. Relato
Achado na auditoria da Feature-038: quem se cadastra pelo LegisPro com o código de um indicador fica `PENDING` para sempre.

## 2. Reprodução
Teste de integração `Bug-034: cadastro do LegisPro também converte` em `saas-referral/repository.integration.test.ts`: provisão com a chave do `erp_juridico`, atribuição, `processConversions` → convertidas: 0 (esperado ≥ 1).

## 3. Evidências
| Verificação | Resultado |
| ----------- | --------- |
| Provisão do cadastro | gravada com `draft.productKey` (`saas-signup/provision.ts:153`) |
| Conversão | procurava só a chave do Flow (`SIGNUP_PRODUCT_KEY`, `saas-referral/repository.ts:234-240`) |

## 4. Causa raiz
A conversão supunha que todo cadastro é do Flow. A chave da provisão é um hash de `(usuário, produto)`; para o LegisPro a chave é outra e nunca era encontrada, então `continue` pulava a indicação em silêncio.

## 5. Correção
`processConversions` procura a provisão do usuário em todos os produtos de cadastro (`SIGNUP_PRODUCT_KEYS`). Teste: falhava (0 conversões), passa; os 4 testes antigos do módulo seguem verdes.

## 6. Alcance
A recompensa continua fixa em assentos do Flow (`REFERRAL_REWARD`); isso é tratado pela Feature-038.2, que a torna configurável por produto. Indicações do LegisPro já pendentes passam a converter na próxima rodada do cron, com a regra de recompensa de hoje.

## 7. Andamento
| Data | O que aconteceu | PR |
| ---- | --------------- | -- |
| 2026-11-16 | Causa confirmada, correção e teste | — |
