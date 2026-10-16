# Encerramento automático de chamados (configuração por Space)

O mecanismo existe desde a 2D (`closure-repository.ts`, varredura da fila em
`queue-sweep.ts`). Esta configuração só o torna ajustável por Space; sem
linha configurada vale o comportamento anterior: **ligado, 48h úteis, sem
lembrete**.

## Configuração (Configurações → Chamados — Avisos)

`TicketNotificationConfig` (mesma linha do e-mail de novos chamados, colunas
próprias; salvar uma não toca a outra). API: `GET|PUT
/api/painel/tickets/encerramento-automatico` (`requireTicketsOwner`, só
Space com Chamados, corpo estrito).

| Campo | Padrão | Regra |
| --- | --- | --- |
| `enabled` | `true` | Desligado: nunca encerra por silêncio (candidatos excluem o Space e `autoCloseCycle` reconfere dentro da transação); o e-mail não promete encerramento nem mostra "Responder até". |
| `windowHours` | 48 | Múltiplo de 24, de 24 a 168. Horas úteis = N dias úteis pelo calendário da empresa (feriados, exceções, fuso); corridas = N×24h. |
| `businessHoursOnly` | `true` | Ver acima. |
| `reminderEnabled` | `false` | Um lembrete por ciclo, até 24h antes do prazo (no máx. metade da janela). |

## Regras que não mudam

- Conta da **entrega** do pedido (`deliveredAt`), nunca da abertura.
- Silêncio **não** é confirmação: motivo `NO_REQUESTER_RESPONSE`, ciclo
  `AUTO_CLOSED`, `respondedAt` nulo; o relatório de aceite não o conta.
- Só fecha chamado `RESOLVED`, ciclo `AWAITING_REQUESTER`, sem contestação,
  com todas as tarefas concluídas/canceladas (reconferido na transação).
- `closedAt`, motivo e trilha (`ticket.auto_closed`, `ticket.closed`) na mesma
  transação; duas varreduras fecham UMA vez (lock do chamado + CAS por ciclo).
- Fatura/cobrança: o encerramento só preenche `closedAt`/motivo; a competência
  do chamado é o mês do `closedAt` e nenhuma fatura é criada aqui.
- Avisos ao solicitante não trazem responsável, executor nem IA.

## Lembrete

`reminderSentAt` é reservado por `updateMany` condicional ANTES do envio (no
máximo um por ciclo, mesmo com agendadores paralelos). Sai pela fila de
horário comercial com o mesmo parecer do pedido; o link novo substitui o
anterior (token emitido no envio). Roda na varredura existente `tickets-fila-sla`
(a cada 30 min) — nenhum cron novo.

## Migration

`20261018100000_ticket_closure_auto_config`: 4 colunas em
`TicketNotificationConfig` (defaults = comportamento anterior) e
`TicketClosureCycle.reminderSentAt`. Aditiva; rollback = ignorar/dropar as
colunas.
