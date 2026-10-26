# Plano de execução — migração arquitetural LeadForge

Roteiro vivo entre sessões. Arquitetura aprovada: monorepo modular, NestJS +
Next.js + Astro (futuro), PostgreSQL/Prisma, gateway WhatsApp e workers Python
preservados. Sem microsserviços e sem separação de repositórios.

**Última atualização:** 2026-10-25  
**Branch ativa:** `feat/pr-6-2-nest-templates`  
**PR ativo:** (abrir após gate)  
**Fase em curso:** PR 6.2 — templates Nest  
**Próximo passo:** gate → push/PR/merge → PR 6.3 marca

---

## Padrão de migração (não reinventar)

- Controllers Nest finos sobre `Back_end/src/lib/<dominio>`.
- Rotas Next em `Front_End/src/app/api/**` ficam como **reserva**.
- Ativação por build: `API_NEST_URL` + `API_NEST_PREFIXOS`.
- Rollback = tirar o prefixo + rebuild. Um domínio por PR.

---

## Status das fases

| Fase | Escopo | Status |
| --- | --- | --- |
| 0–4 | Fundação Nest + pastas | Concluída |
| 5.1 | Notificações Nest (#459 → `d825b44e`) | **Concluída** |
| 6 | Baixo risco | Em curso (6.2) |
| 7–9 | Operacional → comercial → alto risco | Pendente |
| W / 10 / 11 | Astro → infra → remoção rotas | Pendente |

### Fase 6 — PRs

| PR | Prefixo | Status |
| --- | --- | --- |
| 6.1 | `/api/painel/checklist-templates` | **Concluída** (#460 → `c0c9379c`) |
| 6.2 | `/api/painel/templates` | Em validação |
| 6.3 | `/api/painel/marca` | Pendente |
| 6.4 | `/api/painel/logos-clientes` | Pendente |

---

## Evidências

### PR 5.1 — concluído

Merge #459; SMTP; contrato 9; make check; smoke health/401; CI verde.

### PR 6.1 — concluído

Merge #460; contrato 4; make check; CI verde.

### PR 6.2 — em curso

- Controllers Nest (lista/CRUD/duplicar) + contrato (3 passed)
- Gate: _em andamento_

---

## Diário

### 2026-10-25

- 5.1 e 6.1 merged. Branch 6.2 com templates Nest + contrato.
