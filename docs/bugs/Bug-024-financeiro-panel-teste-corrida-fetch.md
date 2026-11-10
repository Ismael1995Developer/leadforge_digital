# Bug-024 — Teste do FinanceiroPanel corre contra o fetch e falha no CI

| Campo       | Valor                                                 |
| ----------- | ----------------------------------------------------- |
| Status      | Corrigido no código                                   |
| Gravidade   | S4 (só teste; nenhum efeito em produção)              |
| Tipo        | Intermitente (corrida do teste contra o `fetch`)      |
| Área        | Front_End                                             |
| Branch      | `fix/bug-024-financeiro-panel-flake`                  |
| Aberto em   | 2026-11-10                                            |
| Relacionado | Bug-022 e Bug-023 (mesmo tipo de flake de teste)      |

## 1. Relato

O CI da `main` (run `42882915299`, commit `900ed6fa`) falhou em `make check-fast`,
fase de testes unitários: 1 arquivo reprovado de 531,
`Front_End/src/components/panel/financeiro/FinanceiroPanel.test.tsx`, teste
"espaço de empresa (sem Dívida/Investimentos) continua com Saldo previsto e
Saldo de caixa":

```
Unable to find an element with the text: Saldo de caixa
```

## 2. Reprodução

Passa nas três rodadas locais do gate (Node 24) e em isolamento no Node 20 do
CI. Forçando o `fetch` do teste a demorar 300 ms, o teste falha com a mesma
mensagem do CI. A alteração temporária foi desfeita antes da correção.

## 3. Evidências

| Verificação | Resultado |
| ----------- | --------- |
| Arquivo isolado, Node 20 | 8/8 verdes |
| Gate local, 3 rodadas | verde |
| `fetch` atrasado 300 ms (forçado) | mesma falha do CI |
| Depois da correção | 9/9 verdes em 3 rodadas seguidas |

## 4. Causa raiz

`FinanceiroPanel.tsx` desenha "Saldo previsto" na primeira renderização
(`stats?.saldoPrevisto ?? 0`), mas só desenha "Saldo de caixa" quando as
estatísticas chegam (`stats && stats.saldoCaixa !== null`). O teste esperava o
primeiro (`findByText("Saldo previsto")`) e já afirmava o segundo de forma
síncrona (`getByText("Saldo de caixa")`): passa se o `fetch` resolveu antes,
falha se a máquina está lenta. O componente está correto.

## 5. Correção

O teste espera o elemento que depende do `fetch` (`findByText("Saldo de
caixa")`). Foi acrescentado um teste determinístico, com a resposta liberada à
mão: antes de liberar, "Saldo previsto" aparece e "Saldo de caixa" não; depois,
aparece. Nada no componente mudou.

## 6. Alcance

Nenhum dado de produção. Padrão a evitar: esperar um elemento que existe desde
a primeira renderização e afirmar em seguida outro que depende de dados.

## 7. Andamento

| Data | O que aconteceu | PR |
| ---- | --------------- | -- |
| 2026-11-10 | Falha no CI da `main`; reproduzida de forma forçada e corrigida | — |

## 8. Validação do gate

`make check`: `check-fast`, schema e drift verdes. Na integração, 293 de 295
arquivos passaram; os 2 restantes (`version-transition` e
`repair-production-data`) falharam porque o Docker Desktop travou no meio da
rodada e o banco de teste ficou inacessível (`Can't reach database server`),
sem relação com este fix. Com o Docker de volta, os dois passaram isolados
(69 testes) e o build passou.
