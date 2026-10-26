# Plano de execução — migração arquitetural LeadForge

**Última atualização:** 2026-10-26  
**Branch:** `feat/pr-8-1-nest-onboarding`  
**Próximo:** PR 8.1 onboarding → depois crm, clientes, propostas…

## Concluído (merged)

| PR | Domínio | # |
| --- | --- | --- |
| 5.1 | notificacoes | 459 |
| 6.1–6.4 | checklist-templates, templates, marca, logos-clientes | 460–463 |
| 7.1–7.9 | papeis → observabilidade (Fase 7 fechada) | 464–473 |
| CI | corta PR duplicado + flake meta semanal | 470 |
| — | timers ativos no espaço inteiro | 474 |
| — | ticket IN_QUEUE / Em atendimento no Play | 475 |

## Em curso

8.1 onboarding (menor superfície da Fase 8)

## Pendente (ordem)

Fase 8: onboarding → crm → clientes → propostas → contratos → planejamentos → projetos → precifica…  
Fase 9: financeiro, pagamentos, whatsapp, tickets, prospect, webhooks/crons  
Fase W: Website Astro (após 9)  
Fase 10: Docker/CI Nest  
Fase 11: remoção rotas Next reserva  
Validação final

## Retomada

Último merge Nest: #473 (observabilidade). Fase 7 fechada.  
Desvio: `API_NEST_URL` + `API_NEST_PREFIXOS`. Sem deploy automático.  
CI GitHub Actions: billing/spending limit pode bloquear runners — gate local com `make check`.
