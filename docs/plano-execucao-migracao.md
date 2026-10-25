# Plano de execução — migração arquitetural LeadForge

Roteiro vivo entre sessões. Arquitetura aprovada: monorepo modular, NestJS +
Next.js + Astro (futuro), PostgreSQL/Prisma, gateway WhatsApp e workers Python
preservados. Sem microsserviços e sem separação de repositórios.

**Última atualização:** 2026-10-25  
**Branch ativa:** `feat/pr-5-1-nest-notificacoes` @ `93a41fd5`  
**PR ativo:** [#459](https://github.com/Ismael1995Developer/leadforge_digital/pull/459)  
**Fase em curso:** PR 5.1 — validação e merge  
**Próximo passo:** gate completo + smoke Nest → merge #459 → PR 6.1 checklist-templates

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
| 5.1 | Piloto Nest — Notificações (#459) | Em validação |
| 6 | Baixo risco: checklist-templates → templates → marca → logos-clientes | Pendente |
| 7 | Operacional (tarefas, jornada, usuários, …) | Pendente |
| 8 | Comercial (crm, propostas, contratos, …) | Pendente |
| 9 | Alto risco (financeiro, whatsapp, tickets, webhooks, …) | Pendente |
| W | Website Astro (após Fase 9) | Pendente |
| 10 | Infra Docker/CI com serviço Nest | Pendente |
| 11 | Remoção controlada das rotas Next reserva | Pendente |
| Final | Segurança, funcionalidade, performance | Pendente |

### Fase 6 — ordem dos PRs

| PR | Prefixo |
| --- | --- |
| 6.1 | `/api/painel/checklist-templates` |
| 6.2 | `/api/painel/templates` |
| 6.3 | `/api/painel/marca` |
| 6.4 | `/api/painel/logos-clientes` |

---

## Evidências — PR 5.1

- Commit: `93a41fd5` — controllers Nest + contrato HTTP + Zod compartilhado
- Diff vs main: 7 arquivos (+473/−12)
- CI do PR (run `40210771015`): FAILURE em
  `propostas/repository.current-proposal.integration.test.ts:1060` (concorrência,
  fora do escopo). Main no base `13972e1e` passou.
- Testes locais nesta sessão: _em andamento_

### Critérios de aceite 5.1

- [ ] Contrato HTTP Next↔Nest verde
- [ ] SMTP fail-closed verde
- [ ] `make check` verde
- [ ] Smoke local com desvio Nest
- [ ] CI verde ou flake documentado + gate local verde
- [ ] Merge #459

### Rollback 5.1

Sem `API_NEST_PREFIXOS` o Next reserva atende. Não remover rotas Next neste PR.

---

## Riscos e pendências abertas

1. Flake de concorrência em propostas no CI do PR (fora do escopo 5.1) — uma
   reexecução; se persistir e passar isolado, registrar como flake.
2. Desvio Nest em produção exige rebuild com env; deploy continua manual e
   **não autorizado** neste plano sem pedido explícito.

---

## Diário de sessão

### 2026-10-25 — início da execução autônoma

- Plano consolidado aprovado; artefato criado neste arquivo.
- Início: SMTP → contrato notificações → `make check` → smoke → merge #459.
