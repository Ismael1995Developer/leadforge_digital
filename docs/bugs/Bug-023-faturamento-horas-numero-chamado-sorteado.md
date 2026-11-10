# Bug-023 — Número de chamado sorteado colide no teste de faturamento por horas

| Campo       | Valor                                         |
| ----------- | --------------------------------------------- |
| Status      | Corrigido no código                           |
| Gravidade   | S4 (só teste; nenhum efeito em produção)      |
| Tipo        | Intermitente (aleatoriedade do próprio teste) |
| Área        | Back_end                                      |
| Branch      | `docs/feature-017-roadmap-ciclo-6`            |
| Aberto em   | 2026-11-10                                    |
| Relacionado | Bug-022 (mesmo gate)                          |

## 1. Relato

Na repetição do `make check`, a integração falhou em
`Back_end/src/lib/faturamento-horas/repository.integration.test.ts`, teste
"rascunho mensal: só DRAFT, um por cliente, sem fatura, idempotente", com
`Unique constraint failed on the fields: (tenantId, space, number)` ao criar
um chamado.

## 2. Reprodução

O helper `ticket()` sorteava o número. Forçando temporariamente dois sorteios
que dão o mesmo número (45000 + 1 e 44999 + 2), o erro do gate se repete:

```
const number = 900000 + Math.floor([45000.5 / 90000, 44999.5 / 90000][ticketSeq - 1] * 90000) + ticketSeq;
npx vitest run Back_end/src/lib/faturamento-horas/repository.integration.test.ts --maxWorkers=1
→ Unique constraint failed on the fields: (`tenantId`,`space`,`number`)
```

A alteração temporária foi desfeita antes da correção.

## 3. Evidências

| Verificação | Resultado |
| ----------- | --------- |
| Chamados residuais no `leadforge_test` | 0 (SELECT só leitura): não é resíduo do banco |
| Tenant do teste | novo a cada teste (`fh-<uuid>`, `beforeEach`) |
| Reprodução forçada | mesmo erro do gate |
| Depois da correção | 46/46 verdes |

## 4. Causa raiz

`faturamento-horas/repository.integration.test.ts:131`:
`number = 900000 + Math.floor(Math.random() * 90000) + ticketSeq`. Dois
chamados do mesmo teste colidem quando `sorteio1 + seq1 = sorteio2 + seq2`.
Raro, mas possível a cada execução.

## 5. Correção

`number = 900000 + ticketSeq`. O tenant é novo a cada teste e as restrições
únicas do `Ticket` (`number`, `protocol`, `protocolSeq`) são todas por tenant,
então o sequencial não colide. Só o teste mudou; nenhuma asserção foi
alterada.

## 6. Alcance

Nenhum dado de produção envolvido. Outros testes que sorteiem número dentro
de uma chave única ficam para quando aparecerem.

## 7. Andamento

| Data | O que aconteceu | PR |
| ---- | --------------- | -- |
| 2026-11-10 | Visto no gate; reproduzido de forma forçada e corrigido | — |
