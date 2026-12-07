# Bug-045 — Teste da fila de chamados falha por 1 ms no CI (relógio lido duas vezes)

| Campo       | Valor                                                     |
| ----------- | --------------------------------------------------------- |
| Status      | Corrigido no código                                       |
| Gravidade   | S4                                                        |
| Tipo        | Intermitente                                              |
| Área        | Back_end (teste de integração)                            |
| Branch      | `fix/bug-045-fila-teste-relogio`                          |
| Aberto em   | 2026-12-07                                                |
| Relacionado | PR #689 (Dependabot `cross-spawn`), onde o CI ficou vermelho |

## 1. Relato

O CI do PR #689 (`cross-spawn` 7.0.6 → 7.1.2) falhou no `make check-full`
com um único teste vermelho, sem relação com a dependência atualizada:

```
FAIL Back_end/src/lib/tickets/queue-repository.integration.test.ts
  > listTicketQueue — previsão e capacidade (seção 3.3, D12)
  > em atendimento sem estimativa: saldo vira 0 (nunca NaN) e libera a frente imediatamente
AssertionError: expected 1796659887129 to be less than or equal to 1796659887128
Test Files  1 failed | 355 passed (356)
```

A diferença é de 1 ms. O mesmo teste pode falhar em qualquer branch,
inclusive na `main`.

## 2. Reprodução

Rodando dentro do expediente da `JANELA` do teste (segunda, 13h28 de
Brasília), contra Postgres 16 descartável igual ao do CI:

1. Sem mudança: 30/30 passam (o atraso entre as duas leituras do relógio
   quase sempre fica abaixo de 1 ms).
2. Com `await new Promise((r) => setTimeout(r, 5))` entre `const antes = new
   Date()` e `listTicketQueue()`, simulando a máquina do CI mais lenta:
   falha igual ao CI (`expected 1796660929390 to be less than or equal to
   1796660929369`).
3. Com a correção e o mesmo atraso de 5 ms: passa.

```
npx vitest run Back_end/src/lib/tickets/queue-repository.integration.test.ts \
  --maxWorkers=1 --minWorkers=1 -t "saldo vira 0"
```

## 3. Evidências

| Verificação                                   | Resultado        |
| --------------------------------------------- | ---------------- |
| Arquivo inteiro, sem mudança                  | 30 passam        |
| Teste com atraso de 5 ms, sem correção        | Falha (como no CI) |
| Teste com atraso de 5 ms, com correção        | Passa            |
| Arquivo inteiro, com correção (sem o atraso)  | 30 passam        |

## 4. Causa raiz

`queue-repository.integration.test.ts:409-410` lia o relógio duas vezes:
o teste guardava `antes = new Date()` e chamava `listTicketQueue()` sem
argumento, que usa o próprio `now = new Date()`
(`queue-repository.ts:396-397`). Dentro do expediente, a previsão de quem
tem a frente livre é "agora" pelo relógio **da função**, que fica alguns
milissegundos depois de `antes`. A asserção `predictedStartAt <=
addBusinessMinutes(antes, 0)` então falha por esses milissegundos. Fora do
expediente a próxima abertura é a mesma para os dois relógios, e o teste
passa: por isso só aparece às vezes, no horário comercial.

## 5. Correção

O teste passa `antes` para `listTicketQueue(antes)`. O parâmetro `now`
existe exatamente para teste determinístico (comentário em
`queue-repository.ts:375`), e os testes vizinhos (`getTicketQueueBlock` com
`agora`) já fazem assim. Código de produção não muda.

## 6. Alcance

Busca por `const (antes|agora|now) = new Date()` nos testes de
`Back_end/src/lib/tickets/`: os outros casos já passam o horário para a
função testada. Nenhum dado afetado.

## 7. Andamento

| Data       | O que aconteceu                              | PR |
| ---------- | -------------------------------------------- | -- |
| 2026-12-07 | Reproduzido, corrigido e registrado          |    |
