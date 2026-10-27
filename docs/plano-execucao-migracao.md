# Plano de execução — migração arquitetural LeadForge

**Última atualização:** 2026-10-26  
**Branch:** `feat/fase-9-nest`  
**Estratégia:** um PR por fase completa (menos CI) — Fase 8 na main; Fase 9 neste branch.

## Concluído na main

| PR | Domínio | # |
| --- | --- | --- |
| 5.1–7.9 | notificacoes → observabilidade | 459–473 |
| — | timers espaço + ticket IN_QUEUE | 474–475 |
| 8.1 | onboarding | 476 |
| 8.2 | modelos-contrato | 477 |
| 8.3 | resto Fase 8 (crm…precifica) | 478 |
| — | metas (goals engine) | 481 |

## Neste branch (Fase 9)

Nest thin controllers (Next reserva):

| Módulo | Prefixo(s) |
| --- | --- |
| FinanceiroModule | `/api/painel/financeiro` |
| PagamentosModule | `/api/pagamentos` |
| WhatsappModule | `/api/painel/whatsapp` |
| TicketsModule | `/api/painel/tickets` |
| ProspectModule | `/api/painel/prospect` |
| WebhooksModule | `/api/webhooks`, `/api/whatsapp-webhooks` |
| CronModule | `/api/cron` |

Desvio: `API_NEST_URL` + `API_NEST_PREFIXOS` (lista de prefixos do painel).

## Pendente depois do merge

Fase W → 10 → 11 → validação final
