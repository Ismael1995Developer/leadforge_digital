# Plano de execução — migração arquitetural LeadForge

Roteiro vivo entre sessões. Arquitetura aprovada: monorepo modular, NestJS +
Next.js + Astro (futuro), PostgreSQL/Prisma, gateway WhatsApp e workers Python
preservados. Sem microsserviços e sem separação de repositórios.

**Última atualização:** 2026-10-25  
**Branch ativa:** `feat/pr-6-1-nest-checklist-templates`  
**PR ativo:** (abrir após gate)  
**Fase em curso:** PR 6.1 — checklist-templates Nest  
**Próximo passo:** `make check` → push/PR → merge → PR 6.2 templates

---

## Padrão de migração (não reinventar)

- Controllers Nest finos sobre `Back_end/src/lib/<dominio>`.
- Rotas Next em `Front_End/src/app/api/**` ficam como **reserva**.
- Ativação por build: `API_NEST_URL` + `API_NEST_PREFIXOS` (`desviosParaNest` em
  `Front_End/next.config.ts`). `/api/auth` nunca desviado.
- Rollback = tirar o prefixo + rebuild (ou imagem anterior).
- Um domínio por PR. Guard Nest global; não chamar `requireAuth` de novo no
  handler. Tenant + space obrigatórios.

---

## Status das fases

| Fase | Escopo | Status |
| --- | --- | --- |
| 0–4 | Pastas, fronteiras, RequestContext, HTTP neutro, Nest esqueleto (#450), desvio (#451) | Concluída |
| 5.0 | Preferências de notificação (FIX.11, #458) | Concluída |
| 5.1 | Piloto Nest — Notificações (#459 → `d825b44e`) | **Concluída** |
| 6 | Baixo risco: checklist-templates → templates → marca → logos-clientes | Em curso (6.1) |
| 7 | Operacional (tarefas, jornada, usuários, …) | Pendente |
| 8 | Comercial (crm, propostas, contratos, …) | Pendente |
| 9 | Alto risco (financeiro, whatsapp, tickets, webhooks, …) | Pendente |
| W | Website Astro (após Fase 9) | Pendente |
| 10 | Infra Docker/CI com serviço Nest | Pendente |
| 11 | Remoção controlada das rotas Next reserva | Pendente |
| Final | Segurança, funcionalidade, performance | Pendente |

### Fase 6 — ordem dos PRs

| PR | Prefixo | Status |
| --- | --- | --- |
| 6.1 | `/api/painel/checklist-templates` | Em validação |
| 6.2 | `/api/painel/templates` | Pendente |
| 6.3 | `/api/painel/marca` | Pendente |
| 6.4 | `/api/painel/logos-clientes` | Pendente |

---

## Evidências — PR 5.1 (concluído)

- Merge: [#459](https://github.com/Ismael1995Developer/leadforge_digital/pull/459) → `d825b44e`
- SMTP fail-closed: 45 passed
- Contrato Nest: 9 passed
- `make check` local: exit 0
- Smoke: Nest `/health` + `/health/ready` ok; rotas notificações sem auth → 401
- CI do PR: success (run `40235199917`)
- Extra no mesmo PR: ignore de `.worktrees/` e `.backups/` no gate local

### Rollback 5.1

Sem `API_NEST_PREFIXOS` o Next reserva atende.

---

## Evidências — PR 6.1 (em curso)

- Controllers Nest + módulo + registro em `AppModule`
- Contrato HTTP: 4 passed (auth 401, lista built-ins, CRUD, validação 400)
- SMTP: 45 passed
- Gate completo: `make check` exit 0

---

## Riscos e pendências abertas

1. Flake histórico de concorrência em propostas no CI (fora do escopo Nest) —
   monitorar; não reescrever propostas nos PRs de migração.
2. Desvio Nest em produção exige rebuild com env; deploy continua manual e
   **não autorizado** neste plano sem pedido explícito.

---

## Diário de sessão

### 2026-10-25 — PR 5.1 fechado; início 6.1

- Plano gravado; ignores worktrees/backups; gate verde; smoke Nest; CI verde;
  merge #459.
- Branch `feat/pr-6-1-nest-checklist-templates` com controller/contrato.
