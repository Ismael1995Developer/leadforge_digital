# Feature-040 — Gate local em 3 etapas, CI na branch e deploy automático na main

| Campo        | Valor                                                                                       |
| ------------ | ------------------------------------------------------------------------------------------- |
| Status       | Entregue                                                                                    |
| Área         | infra (Makefile, `scripts/`, `.github/workflows/`) + docs + `.claude`                       |
| Branch       | `feat/feature-040-gate-ci-deploy`                                                           |
| Criado em    | 2026-11-17                                                                                  |
| Responsável  | dono (pedido e plano aprovados em 2026-11-17) / Claude (execução)                           |
| Relacionados | Feature-004 (CI/CD), `docs/politica-de-validacao.md`, `scripts/ship.sh`, `scripts/ci-verde.mjs` |

## 1. Objetivo

O `make check` leva cerca de 23 min no CI e é rodado inteiro a cada etapa de um
plano. O CI só roda depois do merge, então código com erro entra na `main` antes
de ser validado (o #589 deixou a `main` vermelha duas vezes: lint e teste). A
feature reorganiza o gate em 3 etapas, move o CI para o push da branch e faz do
deploy da `main` automático, liberado só para código que o CI já aprovou.

## 2. Decisões (dono, 2026-11-17)

- Gate local em 3 etapas com nomes: `check-rapido` (a cada etapa do plano),
  `check-feature` (ao fechar uma feature) e `check` (plano terminado, antes do
  push/PR, com build).
- CI roda no push da branch; o merge só depois do CI verde; na `main` só o deploy.
- Deploy **automático** na `main` (substitui "deploy manual" do `CLAUDE.md`).
- CI em **um job só, com cache** (economia de minutos: o teto do plano Free já
  estourou uma vez).
- O padrão fica salvo no `.claude` (skill `validacao-e-envio`).

## 3. Fluxo atual

- `scripts/ship.sh` (estático → unitários → schema → integração → build) e
  `Makefile` (`check-fast`, `check-full`, fases isoladas).
- `ci.yml` só em push na `main`; `main.yml` só por `workflow_dispatch`, com o
  portão `scripts/ci-verde.mjs` (exige run do CI por push na `main` do mesmo SHA).
- Medição (run 44101190870): prettier 48 s, tsc 85 s, lint 47 s, unitários
  342 s (2 workers), integração 654 s, build 194 s, npm ci ~60 s, total ~23 min.
- Repositório privado no GitHub Free: sem branch protection nem ruleset (403).

## 4. O que já existe e será reutilizado

| Necessidade | Existente | Decisão |
| ----------- | --------- | ------- |
| Fases do gate | `scripts/ship.sh` (`STAGES`, `run_step`) | Estender com `rapido` e `feature`; manter `fast`/`full` |
| Selo da revisão | `scripts/gate-fingerprint.sh` | Reusar, sem mudança |
| Portão do deploy | `scripts/ci-verde.{sh,mjs}` + `ci-verde.test.ts` | Estender com a regra da árvore do PR |
| Trava de SMTP | `SMTP_GUARD_CMD` no `ship.sh` | Reusar em todas as etapas |
| Política | `docs/politica-de-validacao.md` | Atualizar (fonte única) |

## 5. Arquitetura escolhida

- **Etapas do gate:** `check-rapido` (arquivos alterados: prettier/eslint,
  `tsc` incremental, SMTP, `vitest related`), `check-feature` (estático completo
  com cache, todos os unitários, schema, integração relacionada ao diff),
  `check` (tudo + build). `check-fast`/`check-full` e as fases isoladas
  continuam como aliases.
- **Aceleração:** `--cache` no prettier e no eslint, `tsc --incremental`,
  workers dos unitários por `VITEST_UNIT_WORKERS` (CI = 2), helper
  `scripts/arquivos-alterados.sh`.
- **CI:** `push` em `branches-ignore: [main]` + `workflow_dispatch`; cache de
  `node_modules`, `node_modules/.cache` e `.next/cache`; atalho para mudança só
  de docs.
- **Merge:** `make merge PR=N` (`scripts/merge-seguro.sh`): CI do SHA de cabeça
  verde, branch em dia com a `main`, PR não-fork e fora de rascunho.
- **Deploy:** `main.yml` em `push` na `main` + `workflow_dispatch`; o portão
  libera se o PR mesclado do SHA teve CI verde por push **e** a árvore do commit
  da `main` é igual à do commit de cabeça do PR (fallback: run manual do CI na
  própria `main` para o mesmo SHA).
- **Alternativas descartadas:** jobs paralelos no CI (mais rápido, mas gasta
  30–40% mais minutos); branch protection (indisponível no plano Free).

## 6. Regras de negócio

Não se aplica (infraestrutura). Preserva a regra do deploy: nada é publicado sem
CI verde do mesmo conteúdo, fail-closed.

## 7. Dados e migrations

Não se aplica.

## 8. Segurança

- Portão fail-closed: qualquer dúvida bloqueia; PR de fork nunca libera.
- `permissions` mínimas nos workflows; o deploy automático só lê a API e usa os
  secrets do Docker Hub já existentes.
- Nenhum segredo em log; testes do portão sem rede.
- Merge manual fora do `make merge` com árvore diferente é barrado pelo portão.

## 8.1 UX/UI e performance

Não se aplica à interface. Performance: meta de `check-rapido` 1–3 min,
`check-feature` 4–7 min, `check` ~10 min, CI ~15–17 min.

## 9. Etapas de entrega

| Etapa | Objetivo | Arquivos prováveis | Risco | Critério de aceite |
| ----- | -------- | ------------------ | ----- | ------------------ |
| 040.1 | Caches, workers configuráveis, `check-rapido`/`check-feature`, helper de arquivos alterados | `scripts/ship.sh`, `Makefile`, `package.json`, `scripts/arquivos-alterados.sh` | Flake com mais workers | Tempos medidos antes/depois; `check` equivalente ao atual |
| 040.2 | CI na branch com cache e atalho de docs | `.github/workflows/ci.yml` | Cache velho mascarar erro | Push na branch dispara o CI; `actionlint` limpo |
| 040.3 | Portão por árvore do PR e deploy no push da `main` | `scripts/ci-verde.{sh,mjs}`, `ci-verde.test.ts`, `main.yml` | Deploy indevido | Casos de teste do portão; bloqueio de árvore diferente |
| 040.4 | `make merge` | `scripts/merge-seguro.sh`, `Makefile` | Merge sem CI | Recusa PR atrás da `main` e CI vermelho |
| 040.5 | Docs, skill `.claude`, CLAUDE.md, memória | `docs/politica-de-validacao.md`, `CLAUDE.md`, `.claude/skills/validacao-e-envio/` | Doc divergir | Política e skill coerentes |

## 10. Validação

Cronometrar `check-rapido`, `check-feature` e `make check` antes/depois;
`vitest` dos scripts (`ci-verde`, `gate-fingerprint`, novos); `actionlint`
(binário verificado); ponta a ponta no PR da 040: push → CI → `make merge` →
deploy → digest `:latest = :<sha>`; teste negativo (PR atrás da `main`; merge à
mão com árvore diferente).

## 11. Riscos e pontos em aberto

- Mais workers nos unitários podem expor flake: medir e voltar ao último valor
  estável se aparecer.
- Cache de `node_modules` por hash do lockfile: se o lock mudar, a chave muda.
- O primeiro deploy automático acontece no merge deste PR: acompanhar.

## 12. Andamento

| Data | Etapa | Entregue | PR | Observação |
| ---- | ----- | -------- | -- | ---------- |
| 2026-11-17 | Plano | Plano aprovado e documentado | — | — |
| 2026-11-17 | 040.1 | `check-rapido` e `check-feature` no `ship.sh`/Makefile; caches de prettier e eslint (`tsc` já era incremental); workers dos unitários configuráveis; `scripts/arquivos-alterados.sh` | — | Medido: `check-rapido` 34 s com diff pequeno; `check-feature` 5 min (unitários 173 s com 4 workers, integração afetada 12 s). Desvios: usa `vitest --changed` (não `related`); 8 workers reprovaram 2 testes de arquitetura por tempo, padrão local ficou em 4; `make check` passa a reaproveitar o selo; `GATE_BASE_REF` troca a base |
| 2026-11-17 | 040.2 | `ci.yml` no push da branch (sem a `main`), cache de dependências e de ferramentas, atalho para só documentação; `cache-npm.yml` aquece o cache da `main` | — | `actionlint` limpo (sem shellcheck). Cache de branch nova só enxerga o da `main`, por isso o `cache-npm.yml` |
| 2026-11-17 | 040.3 | Portão `ci-verde` por PR mesclado + árvore igual (ou CI manual na `main`); coleta em Node (`gh-coleta.mjs`); `main.yml` por push na `main`, ignorando só documentação | — | Sem `jq` na máquina local, por isso a coleta é em Node. Testado contra o GitHub real (bloqueia como esperado) |
| 2026-11-17 | 040.4 | `make merge PR=N` (`merge-seguro.mjs/.sh`), com `--match-head-commit` | — | Testado com PR já mesclado (recusa) |
| 2026-11-17 | 040.5 | Política, `CLAUDE.md`, infra, workflow, skill `.claude/skills/validacao-e-envio` | — | Memória atualizada ao fechar |
| 2026-11-17 | Entrega | PR #592 mesclado (`c6441ec8`) com `make merge` | #592 | CI da branch verde (~20 min, sem cache); primeiro deploy automático da `main` e `cache-npm.yml` concluídos com sucesso; portão liberou pela árvore do PR |
