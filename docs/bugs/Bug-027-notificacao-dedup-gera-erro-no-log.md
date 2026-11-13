# Bug-027 — Notificação já registrada gera `prisma:error` a cada varredura

| Campo       | Valor                                                                         |
| ----------- | ----------------------------------------------------------------------------- |
| Status      | Corrigido no código                                                           |
| Gravidade   | S3                                                                            |
| Tipo        | Defeito antigo                                                                |
| Área        | Back_end                                                                      |
| Branch      | `fix/bug-027-notificacao-dedup-sem-erro`                                      |
| Aberto em   | 2026-11-13                                                                    |
| Relacionado | Fase 9.2 (metas semanais), Fase 10/11 (monitor de atividade, Central de Notificações) |

## 1. Relato

Em produção (`leadforge_api`), a cada 5 minutos o job `tarefas-atividade` do
agendador (`POST /api/cron/tarefas-atividade`) escreve no log, várias vezes
seguidas:

```
prisma:error
Invalid `prisma.notification.create()` invocation:
Unique constraint failed on the fields: (`tenantId`,`dedupKey`)
```

logo antes do resumo `overdue-reminder` com `alreadyNotifiedToday: 2`. São
cerca de 860 linhas de erro por dia, que escondem erros reais. Nenhuma
notificação sai duplicada: a regra de negócio está certa, o ruído é o problema.

## 2. Reprodução

Teste `overdue-reminder.integration.test.ts` › "2b. Bug-027": avalia a mesma
tarefa atrasada duas vezes no dia, espiando o console. Antes da correção:

```
AssertionError: expected [ [ 'prisma:error', …(1) ] ] to deeply equal []
+ Unique constraint failed on the fields: (`tenantId`,`dedupKey`)
```

O mesmo para `activity-monitor.integration.test.ts` › "Bug-027" (aviso da
janela já gravado por outro worker).

## 3. Evidências

| Verificação | Resultado |
| ----------- | --------- |
| Saída do Prisma no teste | `prisma:error` em stdout na 2ª avaliação, mesmo com o `catch` do P2002 |
| `lib/prisma.ts` | `log: ["error"]` fora do dev: todo erro de query é impresso antes de chegar ao caller |
| Outros `catch` de P2002 no Back_end | Consultam antes de gravar; P2002 só em corrida rara (ver §6) |

## 4. Causa raiz

Os três produtores periódicos reavaliam a mesma ocorrência a cada varredura e
usavam `createNotification` (`client.notification.create`), deixando o índice
único `(tenantId, dedupKey)` rejeitar a duplicata e tratando o P2002 como "já
notificado":

- `Back_end/src/lib/tarefas/overdue-reminder.ts` (`evaluateOverdueTask`);
- `Back_end/src/lib/tarefas/activity-monitor.ts` (`emitActivityMissing`, dentro de `$transaction`);
- `Back_end/src/lib/jornada/weeklyTargetMonitor.ts` (`tryNotify`).

O caso esperado (duplicata) passava por um erro de banco. O Prisma o registra
como `prisma:error` antes do `catch`, e dentro de transação interativa o P2002
aborta a transação no Postgres.

## 5. Correção

`createNotificationIfAbsent` em `Back_end/src/lib/notificacoes/repository.ts`:
`createMany` + `skipDuplicates` (`INSERT ... ON CONFLICT DO NOTHING`) para uma
notificação, devolvendo `{ created }`. Sem `dedupKey` cai no `create` normal;
mesmo default de tenant de `createNotification`. A linha existente não é
tocada. Os três produtores usam a função nova e tratam `created: false` como
antes tratavam o P2002 (`ALREADY_NOTIFIED`, `SILENCED` sem marcar
`remindedAt`, `false`). O `catch` do P2002 ficou como rede de segurança.

Não mudou: o índice único, o schema (sem migration) e o log do Prisma.

Testes: "2b. Bug-027" (overdue) e "Bug-027" (activity-monitor) falham antes e
passam depois; `createNotificationIfAbsent` ganhou três casos (repetição sem
erro e sem tocar a existente, colisão dentro de transação sem abortar, sem
`dedupKey`).

## 6. Alcance

Mesmo padrão "create + catch P2002" fora dos três produtores, todos com
consulta prévia (o P2002 só aparece em corrida, não a cada ciclo), sem mudança
nesta correção: `email/delivery-queue.ts` (`enqueueEmailDelivery`),
`channels/ingest.ts` (mensagem por `externalId`), `telegram/account/inbox.ts`
(envio por `idempotencyKey`), `agendador/runner.ts` (`claimJob`, upsert).
Nenhum dado afetado; nada a reparar.

## 7. Andamento

| Data       | O que aconteceu                                         | PR |
| ---------- | ------------------------------------------------------- | -- |
| 2026-11-13 | Reproduzido por teste, corrigido no código, sem commit |    |
