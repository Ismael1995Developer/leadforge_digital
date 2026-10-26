# Plano de execução — migração arquitetural LeadForge

**Última atualização:** 2026-10-26  
**Branch:** `feat/pr-7-8-nest-tarefas`  
**Próximo após merge 7.8:** `observabilidade` → Fase 8…

## Concluído (merged)

| PR | Domínio | # |
| --- | --- | --- |
| 5.1 | notificacoes | 459 |
| 6.1–6.4 | checklist-templates, templates, marca, logos-clientes | 460–463 |
| 7.1 | papeis | 464 |
| 7.2 | equipe | 465 |
| 7.3 | arquivos | 466 |
| 7.4 | acessos / Cofre | 467 |
| 7.5 | monitoramento | 468 |
| 7.6 | reunioes | 469 |
| 7.7 | jornada + meu-dia | 471 |
| CI | corta PR duplicado + flake meta semanal | 470 |

## Em curso

7.8 tarefas (board, CRUD, tags, timers, tempo, mover, vínculo, follow-up)

## Pendente (ordem)

Fase 7: observabilidade  
Fase 8: crm, clientes, onboarding, propostas, contratos, planejamentos, projetos, precifica…  
Fase 9: financeiro, pagamentos, whatsapp, tickets, prospect, webhooks/crons  
Fase W: Website Astro (após 9)  
Fase 10: Docker/CI Nest  
Fase 11: remoção rotas Next reserva  
Validação final

## Retomada

Último merge Nest: #471. Branch 7.8 em implementação.  
Desvio: `API_NEST_URL` + `API_NEST_PREFIXOS`. Sem deploy automático. Billing Actions pode bloquear CI até ajustar spending limit.
