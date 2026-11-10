# Bug-022 — Teste do encerramento automático não restaura a configuração que apagou

| Campo       | Valor                                                                 |
| ----------- | --------------------------------------------------------------------- |
| Status      | Corrigido no código                                                   |
| Gravidade   | S4 (só teste; nenhum efeito em produção)                              |
| Tipo        | Intermitente (dependente da ordem das suítes)                         |
| Área        | Back_end                                                              |
| Branch      | `docs/feature-017-roadmap-ciclo-6`                                    |
| Aberto em   | 2026-11-10                                                            |
| Relacionado | Bug-023 (mesmo gate); visto antes no `make check` da I.1 (2026-11-09) |

## 1. Relato

No `make check`, a integração falhou em
`Back_end/src/lib/tickets/closure-auto.integration.test.ts`, no teste "sem
configuração vale o comportamento anterior". O erro foi `Record to update not
found` no `afterEach`. Isolado, o arquivo passava.

## 2. Reprodução

Determinística: basta existir a configuração do espaço antes da suíte, como
acontece quando outra suíte do gate serial a deixou.

```
INSERT INTO "TicketNotificationConfig" (id, "tenantId", space, "updatedAt")
VALUES ('repro-bug022', 'leadforge', 'myfamily', now());
npx vitest run Back_end/src/lib/tickets/closure-auto.integration.test.ts --maxWorkers=1
→ 1 failed | 11 passed — "Record to update not found"
```

## 3. Evidências

| Verificação | Resultado |
| ----------- | --------- |
| Arquivo isolado, sem a linha no banco | 12/12 verdes |
| Arquivo isolado, com a linha pré-existente | 1 falha (reproduzido) |
| Depois da correção, com a linha pré-existente | 12/12 verdes; a linha continua lá ao fim |
| Banco de teste devolvido ao estado inicial | linha de reprodução apagada (havia 0) |

## 4. Causa raiz

`closure-auto.integration.test.ts`, `beforeEach`/`afterEach` (linhas ~199–230):
o `beforeEach` guarda a linha de `TicketNotificationConfig` do espaço; o teste
"sem configuração" a apaga com `deleteMany`; o `afterEach` tentava restaurá-la
com `update` pelo `id`, que já não existia. Sem linha prévia, o `afterEach`
segue o outro ramo (`deleteMany`) e passa, por isso só falhava com certa
ordem de suítes.

## 5. Correção

O `afterEach` restaura com `upsert` pela chave única `tenantId_space`,
recriando a linha (mesmo `id` e `updatedById`) quando o teste a apagou. Só o
teste mudou; nenhuma asserção foi alterada. Antes: 1 falha com a linha
presente. Depois: 12/12.

## 6. Alcance

Só este arquivo restaura configuração por `update` depois de um `deleteMany`
do próprio teste. Nenhum dado de produção envolvido.

## 7. Andamento

| Data | O que aconteceu | PR |
| ---- | --------------- | -- |
| 2026-11-09 | Visto no gate da I.1; registrado só na memória como flake | — |
| 2026-11-10 | Reproduzido de forma determinística e corrigido (`upsert`) | — |
