# Bug-016 — Hub não distinguia a revisão atual nem ocultava projeto cancelado

| Campo       | Valor                                      |
| ----------- | ------------------------------------------ |
| Status      | Corrigido no código                        |
| Gravidade   | S3                                         |
| Tipo        | Defeito antigo                             |
| Área        | Back_end + Front_End                       |
| Branch      | `feat/feature-013-cadastro-free`           |
| Aberto em   | 2026-11-05                                 |
| Relacionado | Feature-014                                |

## 1. Relato

Depois de uma decisão, a tela tratava qualquer histórico como encerramento.
Uma revisão nova do planejamento não reabria aprovar ou pedir ajuste. Projeto
cancelado continuava na lista, e a decisão dele respondia que a entrega não
existia.

## 2. Reprodução

O mesmo teste de integração esperava `version === 3` na consulta e não
recebia o campo. O componente, com decisão na versão 3 e projeto na versão
4, precisa mostrar de novo os botões.

## 3. Evidências

| Verificação | Resultado |
| ----------- | --------- |
| Consulta antes da correção | `version` vinha `undefined` |
| Lista | `cancelledAt` não entrava no filtro |
| Decisão | Já lia `planningRevision` dentro do lock |

## 4. Causa raiz

A leitura não selecionava `planningRevision` e não excluía `cancelledAt`. A
tela usava "existe alguma decisão" em vez de "existe decisão desta revisão".

## 5. Correção

A consulta passa a devolver `version` e omite projeto cancelado. A tela só
esconde os botões quando a decisão é da revisão atual. Sem permissão, o
texto "Sem permissão para decidir." aparece e os botões não.

## 6. Alcance

A consulta C4.1 ganhou o campo `version` e deixou de listar cancelados. Não
há dado financeiro novo. Sem reparo de produção.

## 7. Andamento

| Data | O que aconteceu | PR |
| ---- | --------------- | -- |
| 2026-11-05 | Reproduzido na consulta e corrigido com o teste do componente | — |
