# Plano de execução — migração arquitetural LeadForge

Roteiro vivo entre sessões.

**Última atualização:** 2026-10-25  
**Branch ativa:** `feat/pr-7-1-nest-papeis`  
**Fase em curso:** PR 7.1 — papeis Nest (início Fase 7)  
**Próximo após 7.1:** `equipe` → `arquivos` → `acessos` → `monitoramento` → `reunioes` → `jornada`/`meu-dia` → `tarefas`

## Concluído

| PR | Merge |
| --- | --- |
| 5.1 Notificações | #459 |
| 6.1 checklist-templates | #460 |
| 6.2 templates | #461 |
| 6.3 marca | #462 |
| 6.4 logos-clientes | #463 (fecha Fase 6) |

## Em curso / pendente

| Fase | Status |
| --- | --- |
| 7.1 papeis | Em validação |
| 7 restante | Pendente |
| 8 Comercial | Pendente |
| 9 Alto risco | Pendente |
| W Astro | Pendente (após Fase 9) |
| 10 Infra Docker/CI Nest | Pendente |
| 11 Remoção rotas Next reserva | Pendente |
| Validação final | Pendente |

## Retomada

1. Merge # de 7.1 quando CI verde.
2. Continuar Fase 7 um domínio por PR (ordem acima).
3. Não iniciar W/10/11 antes de Fechar 7–9.
4. Desvio opt-in: `API_NEST_URL` + `API_NEST_PREFIXOS` (vírgula). Sem deploy automático.
