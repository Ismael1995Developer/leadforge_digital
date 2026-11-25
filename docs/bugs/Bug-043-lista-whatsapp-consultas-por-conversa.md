# Bug-043 — Lista do Atendimento fazia duas consultas por conversa a cada 5 s e deixava o painel lento

| Campo       | Valor                                                              |
| ----------- | ------------------------------------------------------------------ |
| Status      | Corrigido no código                                                |
| Gravidade   | S2                                                                 |
| Tipo        | Defeito antigo                                                     |
| Área        | Back_end                                                           |
| Branch      | `fix/bug-043-lista-whatsapp-consultas-por-conversa`                |
| Aberto em   | 2026-11-25                                                         |
| Relacionado | Feature-045.10 (avisos `slow_route`/`slow_query`), Bug-005         |

## 1. Relato

Observabilidade de produção (2026-11-25, 11h–12h30): 282 avisos WARN no dia.
Os mais frequentes:

- `GET /api/painel/whatsapp/:account/chats` acima de 1 s, praticamente a cada minuto;
- `slow_query` em `SELECT ChannelAccount` e `SELECT WaInboxConversation`;
- na mesma janela, `GET /api/painel/notificacoes`, `/notificacoes/nao-lidas` e
  `/tarefas/timers/ativos` lentos juntos, rotas que são consultas simples;
- `POST /api/whatsapp-webhooks/wa-sync` e os crons `saas-legispro-sincronizar`
  e `saas-conciliacao` também lentos.

O aviso é limitado a 1 por rota por minuto: "1 por minuto" na tela significa
que a rota fica lenta em praticamente toda chamada.

## 2. Reprodução

`Back_end/src/lib/whatsapp/inbox/enrich.integration.test.ts`: com 12 conversas
já acompanhadas, uma chamada de `enrichChatsWithInbox` fazia 12
`WaInboxConversation.findUnique` (e 12+ `ChannelAccount.findUnique`). Antes da
correção: `expected "spy" to not be called at all, but actually been called 12 times`.

## 3. Evidências

| Verificação | Resultado |
| ----------- | --------- |
| Polling da lista (`WhatsAppProvider.tsx`, efeito 4) | `loadChats` a cada **5 s** com a aba de atendimento aberta, sem `limit` (lista inteira) |
| `listarChats` (`whatsapp-account.controller.ts:111`) | `listChats` + `enrichChatsWithInbox` sobre todas as conversas |
| `enrichChatsWithInbox` (`inbox/repository.ts`) | `Promise.all(chats.map(ensureInboxConversation))`: cada uma faz `resolveTenantIdForChannelAccount` (ChannelAccount) + `findUnique` |
| `SELECT ChannelAccount` lento | É `findUnique` por índice único: só passa de 1 s com o banco saturado |
| Postgres em produção | `cpus: "0.25"` e `mem_limit: 256m` (Feature-045.10); conferência do passo 1 ainda sem data |

## 4. Causa raiz

Com N conversas, cada polling disparava cerca de 2N consultas simultâneas
(`inbox/repository.ts`, `enrichChatsWithInbox`). Com centenas de conversas a cada
5 s, o pool de conexões do Prisma e o quarto de núcleo do Postgres ficavam
saturados. As outras rotas (notificações, cronômetros, crons) ficavam lentas
esperando conexão e CPU, não por defeito próprio.

## 5. Correção

`enrichChatsWithInbox` resolve o tenant uma vez e lê os acompanhamentos numa
consulta. Só as conversas sem registro (normalmente nenhuma) passam por
`ensureInboxConversation`, em lotes de 5, e o resultado é relido. A saída é a
mesma; o custo deixa de crescer com o número de conversas (3 consultas por
chamada em regime).

Teste: `enrich.integration.test.ts` (4 casos: cria na primeira vez; não consulta
por conversa depois; só a que falta é criada; lista vazia). Antes: 2 falhas.
Depois: verde, com os testes de isolamento por espaço do WhatsApp.

## 6. Alcance

- Não muda a tela nem o polling. Reduzir o polling (ou trazer só as conversas
  alteradas desde o último `lastMessageAt`) fica como melhoria seguinte, se a
  medição depois do deploy ainda mostrar a rota acima de 1 s.
- `wa-sync`: já resolve o tenant uma vez e grava em lotes; a lentidão é volume
  de escrita no banco de 1/4 de núcleo.
- Servidor: subir `cpus` do `leadforge_postgres` (passo 1 da Feature-045.10 em
  `docs/servidor-ajustes-pendentes.md`) continua recomendado.
- Sem dado a reparar.

## 7. Andamento

| Data       | O que aconteceu                                                     | PR |
| ---------- | ------------------------------------------------------------------- | -- |
| 2026-11-25 | Diagnóstico pelos avisos de Observabilidade; teste que reproduz; correção | —  |
