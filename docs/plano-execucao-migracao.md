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

## Neste branch (Fase 9)

financeiro, pagamentos, whatsapp, tickets, prospect, webhooks/crons — Nest thin controllers; Next reserva.

## Pendente depois do merge

Fase W → 10 → 11 → validação final  

Desvio: `API_NEST_URL` + `API_NEST_PREFIXOS` (lista de prefixos do painel).
