# Plano de execução — migração arquitetural LeadForge

**Última atualização:** 2026-10-26  
**Branch:** `feat/pr-7-3-nest-arquivos`  
**Próximo após merge 7.3:** `acessos` → `monitoramento` → `reunioes` → `jornada`/`meu-dia` → `tarefas` → Fase 8…

## Concluído (merged)

| PR | Domínio | # |
| --- | --- | --- |
| 5.1 | notificacoes | 459 |
| 6.1–6.4 | checklist-templates, templates, marca, logos-clientes | 460–463 |
| 7.1 | papeis | 464 |
| 7.2 | equipe | 465 |

## Em curso

7.3 arquivos (lista, upload, download, delete + relatórios)

## Pendente (ordem)

Fase 7: acessos, monitoramento, reunioes, jornada, meu-dia, tarefas, observabilidade  
Fase 8: crm, clientes, onboarding, propostas, contratos, planejamentos, projetos, precifica…  
Fase 9: financeiro, pagamentos, whatsapp, tickets, prospect, webhooks/crons  
Fase W: Website Astro (após 9)  
Fase 10: Docker/CI Nest  
Fase 11: remoção rotas Next reserva  
Validação final

## Retomada

Último merge: #465. Branch 7.3 em validação.  
Desvio: `API_NEST_URL` + `API_NEST_PREFIXOS` (vírgula). Sem deploy automático.
