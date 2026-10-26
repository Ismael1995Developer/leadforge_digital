# Plano de execução — migração arquitetural LeadForge

**Última atualização:** 2026-10-26  
**Branch:** `feat/fase-8-nest-restante`  
**Estratégia:** um PR por fase completa (menos CI) — 8.1/8.2 já na main; resto da Fase 8 neste branch.

## Concluído na main

| PR | Domínio | # |
| --- | --- | --- |
| 5.1–7.9 | notificacoes → observabilidade | 459–473 |
| — | timers espaço + ticket IN_QUEUE | 474–475 |
| 8.1 | onboarding | 476 |
| 8.2 | modelos-contrato | 477 |

## Neste branch (resto Fase 8)

crm, clientes, propostas, contratos, planejamentos, projetos, precifica — Nest thin controllers; Next reserva.

## Pendente depois do merge

Fase 9: financeiro, pagamentos, whatsapp, tickets, prospect, webhooks/crons  
Fase W → 10 → 11 → validação final  

Desvio: `API_NEST_URL` + `API_NEST_PREFIXOS` (lista de prefixos do painel).
