# Plano de execução — migração arquitetural LeadForge

**Última atualização:** 2026-10-28  
**Branch:** `feat/fase-11-remover-reservas-next`  
**Estratégia:** um PR por fase — Fases 5–10 na main; Fase 11 neste branch.

## Concluído na main

| PR | Domínio | # |
| --- | --- | --- |
| 5.1–7.9 | notificacoes → observabilidade | 459–473 |
| 8.1–8.3 | onboarding…precifica | 476–478 |
| — | metas | 481 |
| 9 | financeiro, pagamentos, whatsapp, tickets, prospect, webhooks, cron | 482 |
| W | Website Astro + fixes CI | 483–488 |
| 10 | Docker/CI Nest (`leadforge-api`, prefixos no build) | 489 |

## Neste branch (Fase 11 — remoção das reservas Next)

Remove todas as `route.ts` (e testes co-localizados) sob
`Back_end/infra/nest-api-prefixos.txt`. NestJS é a única borda HTTP desses
caminhos. Testes de integração que importavam handlers Next passam por
`test/nest-as-response.ts` + controllers Nest.

| Entrega | Onde |
| --- | --- |
| Script idempotente | `scripts/fase-11-remover-reservas-next.mjs` |
| Adapter de testes | `test/nest-as-response.ts` |
| Paridade agendador ↔ Nest cron | `Back_end/src/lib/agendador/jobs.test.ts` |
| DX local | `env.example` (`API_NEST_*` + `INTERNAL_SCHEDULER_BASE_URL`) |
| Feature log | `docs/features/Feature-003-fase-11-remover-reservas-next.md` |

Permanecem no Next: `/api/auth`, páginas/API por token, public/machine/internal
fora da lista, UI do painel.

**Rollback:** imagem/tag pré-Fase 11 ou revert do PR.

## Validação final (checklist)

- [x] Reservas Next dos prefixos Nest removidas (`LEFT=0`)
- [x] Agendador compara chaves com `CronController`
- [x] Matriz de permissões + `no-ai-guard` apontam para controllers Nest
- [x] Estático + unit + SMTP + `npm run build` OK neste branch
- [~] Integração do gate: flake sob carga (passa isolado — abaixo)
- [ ] Smoke painel com `API_NEST_URL` + prefixos + `npm run dev:api`
- [ ] Merge + deploy manual (`workflow_dispatch`)

## Pendência — flake de integração sob o gate serial

Em 2026-10-28 o `make check` falhou em 9 testes de integração (timeouts 5s
e `Unique constraint` em `Ticket(tenantId,space,number)`). Os **mesmos 6
arquivos** passaram isolados (`113/113`, ~48s) com
`TEST_DATABASE_URL` + `--pool=forks --no-file-parallelism`. Causa: contenção
no Postgres de teste sob carga do gate, **fora do escopo da Fase 11**.
Política: evidência registrada; não repetir o gate até ficar verde.

Arquivos: `contratos/repository.sign`, `crm/repository.stage-transitions`,
`tickets/opening-email`, `opening-email.resend-limit`, `queue-email`,
`queue-entry`.

## Próximo passo após merge

Validação final em produção (deploy manual). Migração arquitetural HTTP
painel→Nest concluída no código; falta smoke operacional pós-deploy.
