# Bug-025 — Chat SaaS perde mensagem gravada em transação lenta

| Campo       | Valor                                                        |
| ----------- | ------------------------------------------------------------ |
| Status      | Corrigido no código (na branch da Feature-022)               |
| Gravidade   | S3                                                           |
| Tipo        | Defeito antigo (nasceu com a 021.7)                          |
| Área        | Back_end (Front_End inalterado)                              |
| Branch      | `feat/feature-022-lancamento-saas-mercadopago` (etapa 022.1) |
| Aberto em   | 2026-11-12                                                   |
| Relacionado | Feature-021.7, Feature-022                                   |

## 1. Relato

Apontado como risco na 021.7: mensagens simultâneas no chat cliente ↔ equipe
podiam não aparecer para o outro lado.

## 2. Reprodução

Teste de integração `repository.integration.test.ts` ("Bug-025"): grava uma
mensagem com `createdAt` anterior ao cursor do polling, como faz uma
transação lenta que comita depois de uma mais nova.

## 3. Evidências

| Verificação | Resultado |
| ----------- | --------- |
| Antes da correção | `expected [] to include 'tardia'` |
| Depois | 6 de 6 verdes no `leadforge_test` |

## 4. Causa raiz

`SaasChatMessage.createdAt` usa `CURRENT_TIMESTAMP` (início da transação). O
polling pedia `createdAt > after`, com `after` = data da última mensagem vista
(`repository.ts`, função `page`). A transação A inicia em t1, a B em t2 > t1;
B comita primeiro e o cliente avança o cursor para t2; A comita depois com
t1 < t2 e nunca mais é devolvida. Mesmo milissegundo tinha o efeito com `>`.

## 5. Correção

`page` passa a ler `createdAt >= after - 30 s` (`CURSOR_OVERLAP_MS`). O
`ChatBox` já deduplica por id, então repetir mensagens vistas é inofensivo.
Sem migration. O teste "cursor devolve o que é novo" foi ajustado para provar
que uma mensagem bem anterior à janela continua fora.

## 6. Alcance

Os dois lados (cliente e equipe) usam `page`. Mensagem que demore mais de 30 s
entre iniciar e comitar ainda poderia escapar; transações do chat são de
milissegundos. Anotado, não tratado: a primeira carga devolve as 100 mais
antigas, e uma conversa com mais de 100 mensagens não mostraria as últimas
até o cursor avançar (melhoria futura, fora do escopo).

## 7. Andamento

| Data       | O que aconteceu                | PR |
| ---------- | ------------------------------ | -- |
| 2026-11-12 | Reproduzido, corrigido e testado | —  |
