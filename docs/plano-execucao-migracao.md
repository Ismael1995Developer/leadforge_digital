# Plano de execução — migração arquitetural LeadForge

**Última atualização:** 2026-10-26  
**Branch:** `feat/pr-7-9-nest-observabilidade`  
**Próximo após merge 7.9:** Fase 8 (crm, clientes, onboarding…)

## Concluído (merged)

| PR | Domínio | # |
| --- | --- | --- |
| 5.1 | notificacoes | 459 |
| 6.1–6.4 | checklist-templates, templates, marca, logos-clientes | 460–463 |
| 7.1–7.8 | papeis → tarefas | 464–472 |
| CI | corta PR duplicado + flake meta semanal | 470 |

## Em curso

7.9 observabilidade (logs master — fecha Fase 7)

## Pendente (ordem)

Fase 8: crm, clientes, onboarding, propostas, contratos, planejamentos, projetos, precifica…  
Fase 9: financeiro, pagamentos, whatsapp, tickets, prospect, webhooks/crons  
Fase W: Website Astro (após 9)  
Fase 10: Docker/CI Nest  
Fase 11: remoção rotas Next reserva  
Validação final

## Retomada

Último merge Nest: #472. Branch 7.9 em implementação.  
Desvio: `API_NEST_URL` + `API_NEST_PREFIXOS`. Sem deploy automático.
