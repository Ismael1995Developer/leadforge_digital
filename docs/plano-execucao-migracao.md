# Plano de execução — migração arquitetural LeadForge

**Última atualização:** 2026-10-26  
**Branch:** `feat/pr-7-7-nest-jornada-meu-dia`  
**Próximo após merge 7.7:** `tarefas` → observabilidade → Fase 8…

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

## Em curso

7.7 jornada + meu-dia (análise, entry, relatório e-mail, financeiro master/admin)

## Pendente (ordem)

Fase 7: tarefas, observabilidade  
Fase 8: crm, clientes, onboarding, propostas, contratos, planejamentos, projetos, precifica…  
Fase 9: financeiro, pagamentos, whatsapp, tickets, prospect, webhooks/crons  
Fase W: Website Astro (após 9)  
Fase 10: Docker/CI Nest  
Fase 11: remoção rotas Next reserva  
Validação final

## Retomada

Último merge Nest: #469; CI fix #470 (billing ainda pode bloquear Actions).  
Branch 7.7 em gate. Desvio: `API_NEST_URL` + `API_NEST_PREFIXOS`. Sem deploy automático.
