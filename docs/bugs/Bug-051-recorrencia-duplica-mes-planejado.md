# Bug-051 — Recorrência cria cópia no mês que já tem o título

| Campo       | Valor                                                          |
| ----------- | -------------------------------------------------------------- |
| Status      | Corrigido no código                                            |
| Gravidade   | S2                                                             |
| Tipo        | Defeito antigo                                                 |
| Área        | Back_end                                                       |
| Branch      | `fix/bug-051-recorrencia-duplica-mes`                          |
| Aberto em   | 2027-01-02                                                     |
| Relacionado | Bug-008 e Bug-010 (mesmo motor)                                |

## 1. Relato

Na rodada de 2027-01-01 do job `financeiro-recorrentes`, 8 séries de um espaço
geraram 88 títulos (fevereiro a dezembro de 2027) em meses que já tinham o
título planejado, lançado antes pela API.

## 2. Reprodução

`Back_end/src/lib/financeiro/repository.recurrence-month-covered.integration.test.ts`:
série com cauda em janeiro, títulos avulsos de fevereiro a dezembro, rodada de
janeiro.

```
antes:  10 falhas em 11 (no caso relatado, 11 cópias por série)
depois: 11 verdes
```

8 séries × 11 meses = 88, o número relatado.

## 3. Investigação

| Pergunta | Resposta |
| --- | --- |
| a) Gerar o resto do ano é o desenho? | **Sim.** `advanceDueSeries` → `materializeThroughYearEnd` (`financeiro/repository.ts`), coberto por `repository.recurrence-year-rollover`. Em dezembro cria só janeiro; em janeiro, o resto do ano. O comentário de `generateRecurringInvoices` ("a PRÓXIMA ocorrência") estava desatualizado. |
| b) Havia checagem de título no mês? | **Não.** `spawnNextOccurrence` só olhava `recurringSpawned` da semente. A busca por `recurringGroupId` + `dueDate` só rodava ao perder o claim. |
| c) Os planejados eram de alguma série? | **Não**, segundo a leitura prévia dos registros (`recurring: false`, sem `recurringGroupId`). O código confirma que é isso que a API grava sem `recurring`. Não houve acesso à produção nesta correção: o script abaixo permite conferir. |

**Veredito: os dois, com a falha principal no sistema.** O motor duplicava sem
verificar o mês. O uso contribuiu: os planejados entraram como avulsos em meses
que uma série ativa cobriria, e a documentação da API não avisava.

## 4. Causa raiz

A idempotência existia dentro da cadeia (uma semente, um sucessor), não no mês.

## 5. Correção

- `recurrence-coverage.ts` (regra pura): um mês está coberto por título da
  própria série, **inclusive cancelado**, ou por avulso equivalente **não
  cancelado**. Equivalente: mesmo tenant, espaço, tipo, cliente e descrição
  (sem acento, caixa ou espaço a mais), mesma categoria quando os dois têm, e
  sem origem automática (proposta, contrato, fechamento, ferramenta, vínculo).
- Mês coberto é pulado, sem tocar no título existente. Cancelado não reabre.
- Se o resto do ano está coberto, a semente não é marcada: a série retoma
  quando o último mês coberto chega, sem morrer nem adiantar o ano seguinte.
- Vale para o job, o botão, a criação e o ano da proposta. O claim condicional
  continua, com uma trava por série. `CUSTOMER_LIFECYCLE` segue fora do motor.
- O log `recurring-month-covered` guarda só ids.

**Decisão do horizonte:** o job continua materializando o ano inteiro. O
planejamento de contas e `computeCostPerHour` somam as ocorrências reais do ano.

## 6. Alcance

- **Dados:** nada foi alterado. `scripts/diagnostico-recorrencia-duplicada.ts`
  lista ids, origem, status e o que ficaria. Roda em transação só de leitura e
  não tem opção de aplicar.
- **Série encerrada sem querer:** o motor não continua série cuja última
  ocorrência está cancelada (regra antiga, mantida). Se a cópia de dezembro foi
  a cancelada, a série não gera o ano seguinte. O script aponta quais.
- **Custo/hora:** `computeCostPerHour` soma só recorrentes; mês coberto por
  avulso não entra. Não afeta espaço que não precifica.

## 7. Andamento

| Data       | O que aconteceu                                  | PR |
| ---------- | ------------------------------------------------ | -- |
| 2027-01-02 | Investigado, reproduzido, corrigido, com testes  | —  |
