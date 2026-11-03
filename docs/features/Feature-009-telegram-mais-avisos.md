# Feature-009 — Mais avisos pelo bot do Telegram

| Campo        | Valor                                                                                     |
| ------------ | ----------------------------------------------------------------------------------------- |
| Status       | Planejada                                                                                 |
| Área         | Back_end + Front_End                                                                      |
| Branch       | `feat/feature-009-telegram-mais-avisos`                                                   |
| Criado em    | 2026-11-02                                                                                |
| Responsável  | dono (pedido) / Claude (execução)                                                         |
| Relacionados | Bug-011, `docs/telegram-ativacao.md`, Feature-010, `lib/notificacoes/telegramDispatch.ts` |

## 1. Objetivo

Hoje o bot de avisos do Telegram entrega um único aviso: "jornada sem tarefa
em andamento". O dono quer receber pelo Telegram também os avisos de tarefa
atrasada, alertas críticos do sistema, tickets e meta semanal, os mesmos que
já aparecem no sino do painel.

## 2. Escopo

- **Entra:** entrega pelo Telegram dos tipos `task.overdue`, `system.critical`,
  `ticket.*` e `weekly_target.completed` / `weekly_target.exceeded`, além do
  `task.activity_missing` que já existe. Link de cada aviso como helper
  compartilhado com o sino.
- **Fica de fora:** preferência por canal (ligar/desligar o Telegram por tipo),
  aviso de lead novo (hoje não gera `Notification`), qualquer outro canal.
  Preferência por canal vira feature própria se o volume incomodar.

## 3. Fluxo atual

Evento → `createNotification`/`createNotificationsIdempotent`
(`lib/notificacoes/repository.ts:67,102`) → sino. O cron
`notificacoes-telegram` (`Back_end/src/cron/cron.controller.ts:402`, a cada
5 min por `lib/agendador/jobs.ts:25`) chama `runTelegramDispatchSweep`
(`lib/notificacoes/telegramDispatch.ts:213`), que, por espaço, busca
**só** `task.activity_missing` (`findEligibleNotificationsForChannel`,
`repository.ts:261`, um `type` fixo), revalida a ausência, faz claim +
reserva CAS da entrega e envia para `User.telegramChatId`.

Quem cria cada tipo e para quem:

| Tipo | Origem | Destinatário |
| ---- | ------ | ------------ |
| `task.activity_missing` | `lib/tarefas/activity-monitor.ts` | quem está parado |
| `task.overdue` | `lib/tarefas/overdue-reminder.ts` (respeita `UserNotificationPreference`) | responsável pela tarefa |
| `system.critical` | `lib/observability/critical-alert.ts` (1 aviso/h por destinatário) | donos ativos do tenant |
| `ticket.*` | `lib/tickets/notifications.ts` | quem já recebe no sino |
| `weekly_target.*` | `lib/jornada/weeklyTargetMonitor.ts` | a pessoa da meta |

## 4. O que já existe e será reutilizado

| Necessidade | Existente encontrado | Decisão |
| ----------- | -------------------- | ------- |
| Envio, retry, CAS, parada em 429/401, orçamento de tempo | `telegramDispatch.ts` | **estender**: de tipo fixo para registro por tipo |
| Busca de elegíveis | `findEligibleNotificationsForChannel` | **estender**: aceitar lista de tipos (uma consulta por espaço) |
| Revalidação da ausência | `isActivityStillIdle` (`emailDispatch.ts:97`) | usar como está |
| Link de cada notificação | `MEU_DIA_HREF`, `ticketHref` dentro de `NotificationBell.tsx:49-74` | **extrair** para helper puro (segundo uso) |
| Trava de rede em teste | `test/guard-telegram.ts`, `fetchImpl` injetado | usar |

## 5. Arquitetura escolhida

- **Registro por tipo** em `telegramDispatch.ts`: para cada tipo (ou prefixo
  `ticket.`), uma entrada com `revalidate?(notification)` e o texto. O texto é
  `title` + `message` da própria notificação + link absoluto.
- **Revalidação antes de enviar**, para nunca mandar aviso vencido:
  `task.activity_missing` → `isActivityStillIdle` (já é assim);
  `task.overdue` → a tarefa ainda existe, não está concluída e ainda está
  atrasada; os demais são fatos que não "desacontecem" e não revalidam.
- **Helper de link** `Back_end/src/lib/notificacoes/links.ts` (puro, importável
  pelo componente): `notificationPath(n)` devolve rota fixa do painel a partir
  de `type`/`entityType`/`entityId` (nunca URL vinda de dado). O sino passa a
  usá-lo, sem mudança visual; o Telegram prefixa a origem pública.
- **Uma varredura, um cron:** continua o `notificacoes-telegram`; nenhum job
  novo no agendador.
- **Alternativas descartadas:** um cron por tipo (multiplica consultas e
  tentativas de envio paralelas ao mesmo chat); enviar no momento da criação
  (prende a transação do evento à Bot API, contra a regra de efeito colateral).

## 6. Regras de negócio

- Só recebe quem tem `User.telegramChatId`, está ativo e não é IA (já é assim).
- A notificação só existe se o tipo estiver habilitado para a pessoa; o
  Telegram entrega o que o sino já mostra, nada a mais.
- Notificação com mais de 24 h não é enviada (já é assim).
- Alerta crítico: só o aviso (escopo, ação, `requestId`), nunca o texto do
  log, igual ao sino.

## 7. Dados e migrations

Sem migration. `NotificationDelivery` já tem uma linha por notificação e
canal. A varredura passa a considerar notificações antigas de tipos novos
apenas dentro da janela de 24 h, então não haverá envio em massa de histórico
na primeira execução.

## 8. Segurança

- Guard: cron por `x-cron-secret` (já existe); nenhum endpoint novo.
- Tenant e espaço: a consulta continua filtrando `tenantId` e `space`. O bot é
  único, de `leadforge`; alertas críticos de outro tenant não entram (mesmo
  filtro de hoje).
- Logs: só `userId`, espaço e código de erro da Bot API; nunca chatId, texto
  ou token.
- Idempotência: claim único + reserva CAS (já existe), coberto por teste de
  concorrência por tipo.

## 8.1 UX/UI e performance

- Sino: só troca a origem do link para o helper; mesmo destino, sem mudança
  visual (conferir no navegador).
- Consulta: um `findMany` por espaço com `type IN (...)` (ou `startsWith`
  para `ticket.`), limitado a 24 h; o índice existente por `space`/`createdAt`
  basta para o volume atual (conferir com `EXPLAIN` na integração).

## 9. Etapas de entrega

| Etapa | Objetivo | Arquivos prováveis | Risco | Critério de aceite |
| ----- | -------- | ------------------ | ----- | ------------------ |
| 009.1 | Helper de links e sino usando o helper | `lib/notificacoes/links.ts` (+ teste), `NotificationBell.tsx` | baixo | testes do sino verdes; mesmo destino no navegador |
| 009.2 | Registro por tipo, consulta multi-tipo, revalidação de `task.overdue` | `telegramDispatch.ts`, `notificacoes/repository.ts`, testes de integração | médio | cada tipo entregue uma vez; atrasada já concluída não sai; 429/401 seguem parando |
| 009.3 | Documentação | `docs/telegram-ativacao.md`, `docs/architecture.md`, `docs/FEATURES.md`, comentário de `critical-alert.ts` | baixo | docs dizem os 5 tipos |

## 10. Validação

- Unitário do helper de links e do texto por tipo.
- Integração em `telegramDispatch.integration.test.ts`: um caso por tipo,
  replay sem duplicar, revalidação de `task.overdue`, IA e sem chat como não
  entregáveis. Sempre com `fetchImpl` injetado.
- `make check` antes do PR; sino conferido no navegador.
- Produção (depois do Bug-011 resolvido): um aviso real de cada tipo.

## 11. Riscos e pontos em aberto

- Volume: um dono com muitos tickets pode receber muitas mensagens. Se
  incomodar, a próxima feature é a preferência por canal.
- Depende do Bug-011: sem o bot funcionando em produção, a entrega não é
  observável.

## 12. Andamento

| Data | Etapa | Entregue | PR | Observação |
| ---- | ----- | -------- | -- | ---------- |
| 2026-11-02 | — | Plano escrito | — | aguardando aprovação |
