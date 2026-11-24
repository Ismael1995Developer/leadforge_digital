# Bug-040 — Extra no Essencial (e com unidades/cobrança imediata) recusado pela API

| Campo       | Valor                                                         |
| ----------- | ------------------------------------------------------------- |
| Status      | Corrigido (mergeado no #610)                                  |
| Gravidade   | S3                                                            |
| Tipo        | Defeito antigo (borda não acompanhou a 028.2 e a 042.3)       |
| Área        | Back_end (+ mensagem na tela do Front_End)                    |
| Branch      | `fix/bug-040-extras-essencial-recusados`                      |
| Aberto em   | 2026-11-23                                                    |
| Relacionado | Feature-028.2 (Basic pago), Feature-029 (extras), Feature-042.3 (unidades e cobrança imediata) |

## 1. Relato

Gestão SaaS › Planos (LegisPro, preço comercial). Ao marcar **Essencial** em
"Planos que aceitam" de um recurso extra e publicar, o modal mostra "O
servidor recusou a alteração (valor, item ou cota inválidos)." O Essencial
está com "Cobrar por este plano" ligado (pago), então o extra deveria ser
aceito.

## 2. Reprodução

`POST /api/painel/saas/ofertas/erp_juridico/versoes` com um extra cujo
`packages` inclui `free` → `400 {"error":"dados inválidos"}`. O mesmo para
qualquer extra com `maxUnits` > 1 ou `immediate: true`.

Testes que reproduzem:

- `validation.test.ts` › "aceita o Essencial (free) nos planos do extra" e
  "aceita maxUnits (1 a 10) e immediate" — falhavam antes, passam depois.
- `saas-catalog.contract.integration.test.ts` › "extra no Essencial pago, com
  unidades e cobrança imediata, publica pela API" — antes recebia
  `{"error":"dados inválidos"}`; depois publica e grava `free`, `maxUnits` e
  `immediate` no snapshot.

## 3. Evidências

| Verificação | Resultado |
| ----------- | --------- |
| Teste de contrato sem a correção | 400 `dados inválidos` (o sintoma da tela) |
| Teste de contrato com a correção | 200; snapshot com `packages: ["free","plus"]`, `maxUnits: 4`, `immediate: true` |
| Essencial gratuito + extra nele | 400 com o motivo do núcleo ("o Basic só com preço") |

## 4. Causa raiz

O schema Zod da borda (`offerPatchObjectSchema`,
`Back_end/src/lib/saas-catalog/validation.ts`, campo `addons`) ainda era o da
Feature-029: `packages` só aceitava `plus`/`premium`, e o objeto `.strict()`
não conhecia `maxUnits` nem `immediate`. O núcleo (`parseAddons` em
`publication.ts`) já aceitava `free` quando o Basic tem preço (028.2) e já
validava `maxUnits`/`immediate` (042.3), mas a requisição era barrada antes.

## 5. Correção

- Borda: `packages` passa a aceitar `free`, `plus` e `premium` (1 a 3); a
  regra "Essencial só se for pago" continua no núcleo, que conhece o preço da
  versão. Acrescentados `maxUnits` (inteiro de 1 a `MAX_ADDON_UNITS`) e
  `immediate` (booleano).
- Tela: em 400, o modal mostra o motivo devolvido pelo servidor quando ele é
  específico, em vez da frase genérica.

## 6. Alcance

O rascunho (`offerDraftBodySchema`) deriva do mesmo objeto e fica corrigido
junto. Nenhum dado gravado foi afetado (a recusa acontecia antes de gravar).

## 7. Andamento

| Data | O que aconteceu | PR |
| ---- | --------------- | -- |
| 2026-11-23 | Reproduzido, corrigido, `check-rapido` verde | — |
| 2026-11-23 | `make check` verde, CI verde e mergeado | #610 |
