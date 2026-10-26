# Plano de execução — migração arquitetural LeadForge

**Última atualização:** 2026-10-25  
**Branch:** `feat/pr-7-4-nest-acessos`  
**Próximo após merge 7.4:** `monitoramento` → `reunioes` → `jornada`/`meu-dia` → `tarefas` → observabilidade → Fase 8…

## Concluído (merged)

| PR | Domínio | # |
| --- | --- | --- |
| 5.1 | notificacoes | 459 |
| 6.1–6.4 | checklist-templates, templates, marca, logos-clientes | 460–463 |
| 7.1 | papeis | 464 |
| 7.2 | equipe | 465 |
| 7.3 | arquivos | 466 |

## Em curso

7.4 acessos / Cofre (CRUD, revelação com rate-limit+trilha, import CSV, template, exportar cifrado)

## Pendente (ordem)

Fase 7: monitoramento, reunioes, jornada, meu-dia, tarefas, observabilidade  
Fase 8: crm, clientes, onboarding, propostas, contratos, planejamentos, projetos, precifica…  
Fase 9: financeiro, pagamentos, whatsapp, tickets, prospect, webhooks/crons  
Fase W: Website Astro (após 9)  
Fase 10: Docker/CI Nest  
Fase 11: remoção rotas Next reserva  
Validação final

## Retomada

Último merge: #466. Branch 7.4 em implementação.  
Desvio: `API_NEST_URL` + `API_NEST_PREFIXOS` (vírgula). Sem deploy automático.
