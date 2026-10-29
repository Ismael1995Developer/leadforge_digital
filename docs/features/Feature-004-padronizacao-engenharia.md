# Feature-004 — Padronização de engenharia (Skill, padrões, gates e CI)

| Campo        | Valor                                                                                                              |
| ------------ | ------------------------------------------------------------------------------------------------------------------ |
| Status       | Em execução (004.1 a 004.4 aprovadas; PR aberto, aguardando merge)                                                                                                           |
| Área         | docs / infra (Makefile, `scripts/ship.sh`, `.github/workflows`) / instruções de agentes                            |
| Branch       | `feat/feature-004-padronizacao-engenharia`                                                                         |
| Criado em    | 2026-10-29                                                                                                         |
| Responsável  | dono (pedido) / Claude Code (execução)                                                                             |
| Relacionados | `CLAUDE.md`, `AGENTS.md`, `docs/politica-de-validacao.md`, `docs/engineering-workflow.md`, Skill `leadforge-engineering`, Bug-004 |

## 1. Objetivo

Dar a Claude, Cursor e Codex os mesmos padrões de UX/UI, desenvolvimento,
infraestrutura e segurança, carregados pelo mecanismo que cada ferramenta
realmente lê. Dividir o gate em uma fase rápida (sem banco nem build) e uma
completa, com `make check` executando as duas e a completa nunca aprovando
sem a rápida para a mesma revisão. Fazer o CI falhar cedo e o deploy depender
do CI verde do mesmo commit.

## 2. Escopo

- **Entra:** documentos de padrão que faltam (UX/UI, infraestrutura,
  website/SEO técnico e lacunas de desenvolvimento e segurança); complemento
  da Skill existente como roteador único por tipo de tarefa (frontend,
  backend, infraestrutura, segurança, website, qualidade), separando
  obrigatório de recomendação futura; seção "UX/UI e performance" no
  `_TEMPLATE.md` de feature;
  ponteiros em `CLAUDE.md`/`AGENTS.md`; `make check-fast`, `make check-full`
  e `make check` como orquestrador; reorganização do `ci.yml`; trava de CI
  verde no `main.yml`; correção do índice de features.
- **Fica de fora:** produção e VPS (o alinhamento do compose da VPS segue
  como pendência do Bug-004); atualização de dependências; mudança de
  funcionalidade de negócio; remoção de testes; os workflows `gateway.yml` e
  `prospect-scraper-worker.yml`; reescrita de documentos existentes.

## 3. Fluxo atual

**Instruções de agentes.**

- `CLAUDE.md` (Claude Code) é a autoridade das regras; aponta para
  `AGENTS.md` para agente/modelo, mas **não menciona a Skill**
  (`CLAUDE.md:221`).
- `AGENTS.md` (lido por Codex e Cursor) manda aplicar a Skill
  `leadforge-engineering` e documenta Ollama, orçamento de tempo e economia de
  contexto (seções "Skill obrigatória" e "Orçamento de tempo e fallback").
- A Skill **já existe**: `.agents/skills/leadforge-engineering/SKILL.md`
  (124 linhas: contexto mínimo, investigar antes de criar, plano, bug e
  segurança, auditoria, verificação) + `agents/openai.yaml` (Codex). Não
  cobre UX/UI nem infraestrutura.
- `.gitignore:83-90` mantém `.agents/`, `.claude/` e `.cursor/` **fora do
  Git**, por decisão registrada no comentário: a Skill só existe nesta
  máquina, e um clone novo recebe um `AGENTS.md` apontando para um arquivo
  ausente.

**Padrões existentes** (complementar, não repetir): `CLAUDE.md` e os
`CLAUDE.md` de área (stack, reuso, tenant, backend autoridade, Zod,
`handleApiError`, guards, transação, migrations, secrets);
`docs/padroes-de-reuso.md` (catálogo de componentes e helpers);
`docs/politica-de-validacao.md` (fonte única de quando validar);
`docs/engineering-workflow.md` (etapas); `cybersecurity/padrao-de-seguranca.md`
(10 seções + lacunas `SEC-NNN`); `docs/bugs/README.md`.

**Lacunas confirmadas por busca** nos documentos de governança:

| Tema                                                                                                  | Situação                                                                                                                           |
| ----------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| WCAG, mobile-first, foco/teclado, layout shift, estados vazio/erro, confirmação de ação destrutiva    | Ausentes; só "skeleton" aparece em `padroes-de-reuso.md`. Existe `e2e/accessibility.spec.ts` (axe, WCAG 2.1 AA) sem regra que o cite |
| Healthcheck, `mem_limit`, tag de imagem/`:latest`, Watchtower, rollback, backup                       | Sem padrão; espalhado em comentários do compose. Bug-004 nasceu daí                                                                |
| `docs/DEPLOY.md`                                                                                      | É um guia de **WordPress**, não do LeadForge: conflito para quem procura "deploy"                                                  |
| Sessões WhatsApp e segurança de migrations em `padrao-de-seguranca.md`                                | 0 menções (SSRF, webhooks, RBAC e dados pessoais já cobertos)                                                                      |
| Logging estruturado, compatibilidade de contrato de API, tipagem sem `any`                            | Não escritos como regra (o logger existe em `@backend/lib/observability/logger`)                                                   |
| Índice `docs/features/README.md`                                                                      | Lista só a 001; faltam 002 e 003                                                                                                   |

**Gate local** (`Makefile` → `scripts/ship.sh`):

- `make check` = `estatico` (prisma generate, `prettier --write`, `tsc`,
  ESLint) → `testes` (`test:gate`: unit com 2 workers + integração serial)
  → `build` (`next build`, heap 6 GB). Para na primeira fase que falha e
  grava `.make-reports/erros.md` (`scripts/ship.sh:103-125`).
- Fases isoladas: `check-estatico`, `check-testes`, `check-build`.
- O guard de banco roda antes de tudo quando há testes (`scripts/ship.sh:44-52`).
- **Não roda a trava de SMTP antes da suíte**, embora a política exija isso
  (`docs/politica-de-validacao.md`, "SMTP e testes de segurança").
- **Não confere migrations**: um `schema.prisma` alterado sem migration só
  aparece em produção.
- Testes unitários não precisam de Postgres: sem `TEST_DATABASE_URL` o
  `vitest.setup.ts` troca a URL por uma impossível.

**CI** (`.github/workflows/ci.yml`): um job, Node 20, Postgres de serviço.
Ordem: format:check → typecheck → lint → migrate deploy → **build** → testes
(unit + integração). O build pesado roda antes dos testes; um teste unitário
quebrado só aparece depois de ~4 min de build.

**Deploy** (`.github/workflows/main.yml`): `workflow_dispatch`, builda e
publica as duas imagens. **Não verifica se o CI passou para o commit**.

**Runtime:** CI e Dockerfiles usam Node 20; esta máquina usa Node 24.19.0;
`package.json` não tem `engines` e não há `.nvmrc`. Nenhuma incompatibilidade
comprovada: o gate local passou no Node 24 em 2026-10-29.

**NestJS:** roda por `tsx`, sem etapa de build própria. O `typecheck` cobre
os tipos e `Back_end/src/platform/app.integration.test.ts:66` sobe o
`AppModule` inteiro: esse é o "build do Nest" que existe e já está no gate.

## 4. O que já existe e será reutilizado

| Necessidade                        | Existente encontrado                                                                  | Decisão                                                                                    |
| ---------------------------------- | ------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| Skill `leadforge-engineering`      | `.agents/skills/leadforge-engineering/` (SKILL.md + openai.yaml)                      | **Estender** com seções curtas de UX/UI e infraestrutura que apontam para os docs novos   |
| Estrutura de docs                  | `docs/` plano (`padroes-de-reuso.md`, `politica-de-validacao.md`…)                    | **Usar** o mesmo padrão: `docs/padroes-*.md`; **não** criar `docs/engineering/` paralelo   |
| Regras de dev, tenant, segurança   | `CLAUDE.md`, `<Área>/CLAUDE.md`, `cybersecurity/padrao-de-seguranca.md`               | **Usar**; o doc novo de desenvolvimento só traz as lacunas e aponta para eles             |
| Quando validar                     | `docs/politica-de-validacao.md` (fonte única)                                         | **Estender** a tabela de níveis com `check-fast`/`check-full`; nada repetido em outro lugar |
| Fases do gate e relatório de erro  | `scripts/ship.sh` (`run_step`, fases, `.make-reports/erros.md`)                       | **Estender** com `--stage=fast`/`--stage=full`; mantém o formato do relatório              |
| Trava de SMTP                      | `test/guard-smtp.test.ts`, `smtp-guard.test.ts`, `sender.reset-modules.test.ts`       | **Usar** como passo automático antes da primeira suíte                                    |
| Guard de banco                     | `test/guard-database.ts` (`requireTestDatabaseUrl`)                                   | **Usar**, só no `check-full`                                                               |
| Migrations sem banco sombra        | `prisma migrate diff --from-url` (shadow DB falha com P3006 nesta máquina)            | **Usar** como checagem de drift no `check-full` e no CI                                    |
| Divisão unit × integração          | `test:gate:unit` e `test:gate:integration` (`package.json`)                           | **Usar** sem alterar                                                                       |
| Acessibilidade automatizada        | `e2e/accessibility.spec.ts` (axe, WCAG 2.1 AA), `npm run test:a11y`                   | **Citar** no padrão de UX; continua fora do gate (usa `.env` real, ver política)           |
| Componentes de interface           | `Front_End/src/components/ui/*` (Button, Dialog, Skeleton, DataTable…), `panel/shared` | **Citar** no padrão de UX; nenhum componente novo                                         |

## 5. Arquitetura escolhida

**Documentos** (todos em `docs/`, mesmo padrão de nome):

- `docs/padroes-ux-ui.md` (novo): regras obrigatórias para tela nova ou
  alterada (os 15 itens do pedido), cada uma com o componente existente que
  a atende e como verificar (navegador, teclado, axe/`test:a11y`). Alvo
  WCAG 2.2 AA; o spec axe atual testa 2.1 AA, e essa diferença fica
  registrada.
- `docs/padroes-infraestrutura.md` (novo): compose, variáveis e secrets,
  volumes, isolamento dev/test/prod, healthcheck que cobre dependências,
  logs, tags de imagem (`:<sha>` × `:latest`, Watchtower), CPU/memória
  medidas, backup, rollback, migrations compatíveis, CI/CD. Usa o Bug-004
  como caso.
- `docs/padroes-desenvolvimento.md` (novo, curto): só as lacunas (tipagem
  sem `any`, logging estruturado com o logger existente, compatibilidade de
  contrato, prevenção de regressão), com ponteiro para `CLAUDE.md` no resto.
- `docs/padroes-website.md` (novo, curto): SEO técnico, Core Web Vitals,
  sitemap, metadados, dados estruturados, indexação, ancorados no que existe
  (`Front_End/src/app/sitemap.ts` e `robots.ts` com testes,
  `WebSite/src/components/shared/StructuredData.tsx`, `WebSite/src/seo/llms.ts`,
  `e2e/performance.spec.ts`). O pacote `.claude/SEO/` continua sendo a
  ferramenta de auditoria (local, fora do Git).
- `docs/features/_TEMPLATE.md`: seção "UX/UI e performance" entre
  Segurança e Etapas, para toda feature nova considerar os dois.
- `cybersecurity/padrao-de-seguranca.md`: acrescentar linhas nas seções 7, 8
  e 10 para sessões WhatsApp e migrations, e a referência OWASP Top 10 na
  seção "Como a IA analisa". Nada reescrito.
- `docs/DEPLOY.md`: aviso de duas linhas no topo ("guia legado do WordPress
  CMS; o deploy do LeadForge está em …"). Conteúdo preservado.

**Versionamento da Skill** (ajuste da aprovação): só
`.agents/skills/leadforge-engineering/` entra no Git. Como o `.gitignore`
exclui o diretório `/.agents/`, e o Git não reinclui arquivo de diretório
excluído, a exceção precisa reabrir cada nível (`/.agents/*`,
`!/.agents/skills/`, `/.agents/skills/*`,
`!/.agents/skills/leadforge-engineering/`). Conferência com
`git check-ignore -v` e `git status --ignored` antes e depois; `.claude/`,
`.cursor/`, `.mcp.json` e o resto de `.agents/` continuam ignorados.

**Skill**: `SKILL.md` ganha a seção "Padrões por tipo de tarefa" com seis
blocos (frontend/UX, backend, infraestrutura, segurança, website, qualidade).
Cada bloco tem gatilho, a fonte de verdade a ler e os itens obrigatórios em
uma linha cada, sem copiar a regra. Ganha também a ordem de 8 passos do
pedido, que já é quase a da Skill. As recomendações futuras ficam nos docs,
marcadas como tais. A Skill é o roteador único; a regra mora em um documento
só. `agents/openai.yaml` sem mudança.

**Instruções por ferramenta**, pelo mecanismo que cada uma suporta:

| Ferramenta  | Lê                                                                          | Mudança                                                                       |
| ----------- | --------------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| Claude Code | `CLAUDE.md` (e skills em `.claude/skills/`, fora do Git)                    | Uma linha em `CLAUDE.md`: ler o `SKILL.md` antes de alterar código           |
| Codex CLI   | `AGENTS.md` e skills em `.agents/skills/`                                   | Nenhuma: já aponta para a Skill                                               |
| Cursor      | `AGENTS.md` na raiz (`.cursor/rules` está fora do Git)                      | Uma linha em `AGENTS.md` dizendo que Cursor também segue este arquivo        |

Não é criado `AGENTS.md` novo nem arquivo `.cursor/`.

**Gate** (`scripts/ship.sh`; `Makefile` só ganha alvos):

    make check-fast   prisma generate → prettier --write → tsc → ESLint
                      → aviso se Node ≠ 20 (não reprova)
                      → trava de SMTP (3 arquivos) → test:gate:unit
                      → grava a impressão digital da revisão
    make check-full   se a impressão digital não bate: roda o check-fast antes
                      → guard TEST_DATABASE_URL → prisma validate
                      → prisma migrate status (banco de teste em dia)
                      → prisma migrate diff --from-url … --exit-code (drift)
                      → test:gate:integration (serial) → next build (6 GB)
                      → confere que a revisão não mudou durante a execução
    make check        check-fast → check-full (sem repetir o fast)
    make ship         = check + commit/push (contrato atual)

- **Mesma revisão**: impressão digital = `git write-tree` de um índice
  temporário com `git add -A` (cobre commit, modificações e arquivos novos
  não ignorados, sem tocar o índice real). Ela é gravada no fim do
  `check-fast`, depois do `prettier --write`.
- O `check-fast` não exige banco, Docker nem build.
- `check-estatico`, `check-testes` e `check-build` **continuam** como hoje:
  outros documentos os citam.
- Processos pesados sempre em série (integração com 1 worker, build por
  último).

**CI** (`ci.yml`): mesmo job, nova ordem com falha cedo e sem custo extra:
format:check → typecheck → lint → trava de SMTP → `test:gate:unit` →
migrate deploy → drift de migrations → `test:gate:integration` → build.

**Deploy** (`main.yml`): um job inicial `ci-verde` consulta pela API do
GitHub a execução do `ci.yml` para o mesmo `github.sha`. O job de build
(`needs: ci-verde`) só roda se ela terminou com `success`. Permissão
`actions: read`; nenhum teste é repetido.

Ajuste da aprovação (sem bypass): o `ci-verde` só aceita execução do
`.github/workflows/ci.yml` com `event == push`, `head_branch == main`,
`head_sha == github.sha` e `conclusion == success`. O `main.yml` recusa
`github.ref` diferente de `refs/heads/main`. Não há input para pular a
checagem, e execução manual do `ci.yml` ou CI verde de outro commit não conta.
A autorização de deploy continua sendo o disparo manual do dono.

Ajuste da aprovação (Prisma sem falso positivo): antes de implementar a
checagem na 004.3, medir o `migrate diff` contra o `leadforge_test` na `main`
limpa. Objeto criado por SQL cru em migration e que o `schema.prisma` não
representa (índice parcial, check, trigger) aparece como diferença sem exigir
migration. A checagem só entra se der **zero diferença na `main` limpa** e
acusar um campo novo sem migration. Se houver ruído irredutível, a 004.3
troca por: `schema.prisma` alterado em relação à `main` sem pasta nova em
`database/migrations` reprova, e a decisão volta ao dono antes de seguir.

**Alternativas consideradas:**

- `docs/engineering/` com subpastas: descartado; criaria estrutura paralela
  à de `docs/` (o pedido permite adaptar).
- Skill nova ao lado da existente: descartado; já existe com o mesmo nome.
- CI em dois jobs (fast/full): separa melhor na interface, mas soma ~2 min de
  `npm ci` por execução, e o teto de billing já estourou (comentário em
  `ci.yml`). Fica como alternativa (decisão D2).
- Deploy chamando o CI como workflow reutilizável: roda os testes duas vezes
  por commit; descartado.
- `engines` com `engine-strict` em Node 20: quebraria o `npm install` local
  no Node 24 sem incompatibilidade comprovada; descartado em favor de aviso.

## 6. Regras de negócio

Não se aplica: nenhuma regra de negócio é tocada.

## 7. Dados e migrations

Nenhuma migration. O `check-full` passa a **ler** o banco de teste
(`migrate status` e `migrate diff`, ambos sem escrita). Nada toca
`leadforge_dev` nem produção; o guard de banco continua barrando.

## 8. Segurança

- Guard de banco e trava de SMTP: preservados; a trava passa a rodar
  automaticamente antes da primeira suíte (reforço, nunca relaxamento).
- Nenhum `|| true`, `continue-on-error`, `.skip` ou `--exclude` novo.
- `main.yml`: o job novo usa só `GITHUB_TOKEN` com `actions: read`; nenhum
  secret novo, nenhum log de secret.
- Docs de infraestrutura não terão IP, usuário, caminho de servidor nem
  conteúdo de `.env` (a pasta da VPS vista no Bug-004 não entra).
- Tenant, espaço, autenticação, webhooks e dinheiro: não se aplica (sem
  código de aplicação).

## 9. Etapas de entrega

| Etapa | Objetivo                                                                                              | Arquivos prováveis                                                                                                                          | Risco                                                         | Critério de aceite                                                                                                                         |
| ----- | ----------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| 004.1 | Documentos de padrão, template de feature e correções de índice                                       | `docs/padroes-ux-ui.md`, `docs/padroes-infraestrutura.md`, `docs/padroes-desenvolvimento.md`, `docs/padroes-website.md`, `docs/features/_TEMPLATE.md`, `cybersecurity/padrao-de-seguranca.md`, `docs/DEPLOY.md`, `docs/features/README.md` | Baixo: só documentação                                        | Cada regra cita o componente/arquivo real que a atende; nada existente removido; `prettier --check` verde                                  |
| 004.2 | Skill e instruções por ferramenta                                                                     | `.agents/skills/leadforge-engineering/SKILL.md`, `CLAUDE.md`, `AGENTS.md`, `.gitignore` (só se D1 = versionar)                              | Baixo                                                         | Os três caminhos de leitura apontam para a Skill; nenhuma regra antiga reescrita; diff de `CLAUDE.md`/`AGENTS.md` ≤ 5 linhas cada          |
| 004.3 | `check-fast`, `check-full`, `check` orquestrador                                                      | `scripts/ship.sh`, `Makefile`, `docs/politica-de-validacao.md`, `CLAUDE.md` (lista de comandos)                                             | Médio: é a barreira antes do merge                            | Ver §10: falha no fast para antes do build; full recusa revisão sem fast; `check`/`ship` mantêm a cobertura integral; drift detectado     |
| 004.4 | CI com falha cedo e deploy dependente do CI                                                           | `.github/workflows/ci.yml`, `.github/workflows/main.yml`                                                                                    | Médio: só se prova no GitHub, e não haverá push nesta feature | YAML válido; mesmos comandos de antes, só reordenados, mais trava de SMTP e drift; `main.yml` não builda sem CI verde do mesmo SHA        |

## 10. Validação

- **004.1 e 004.2:** nível Documentação — `npx prettier --check` nos arquivos;
  conferir que os caminhos citados existem (`rg`/`ls`).
- **004.3:**
  1. `make check-fast` sem `TEST_DATABASE_URL` → verde, sem conectar ao
     banco nem rodar build.
  2. Erro de tipo temporário num arquivo de teste existente, desfeito logo
     depois com `git diff` vazio conferido: `make check` para no fast, o
     relatório lista o full como não executado e nenhum build roda.
  3. Alterar um arquivo depois do fast → `make check-full` reexecuta o fast
     antes (impressão digital não bate).
  4. Drift: em banco descartável (`CREATE DATABASE` temporário no container,
     `migrate deploy`), um campo no schema sem migration → o `migrate diff`
     falha. Depois: `DROP DATABASE`, schema restaurado.
  5. `make check` completo verde uma vez no fim.
- **004.4:** sem push não há execução real no GitHub. Validação local da
  sintaxe YAML e revisão do diff. **Pendência declarada:** primeira execução
  real por `workflow_dispatch` depois do merge, a cargo do dono.

## 11. Riscos e pontos em aberto

Decisões do dono:

- **D1 — Versionar a Skill?** O pedido diz "compartilhada", mas o
  `.gitignore` registra a decisão de mantê-la só nesta máquina.
  Recomendação: versionar `.agents/skills/leadforge-engineering/` (exceção
  pontual no `.gitignore`; `.claude/` e o resto de `.agents/` continuam
  fora). Sem isso, Codex/Cursor em outro clone seguem um ponteiro quebrado.
- **D2 — CI em um job reordenado (recomendado) ou dois jobs?**
- **D3 — Trava de CI verde no `main.yml`?** Recomendado. Efeito: deploy de
  commit sem CI verde (ou de branch sem CI) passa a ser recusado.
- **D4 — Node local ≠ 20:** aviso no `check-fast` (recomendado) ou falha.

Riscos:

- O fast passa a incluir o unit (antes ele estava na fase de testes): o
  tempo do `check` total não muda; o `check-fast` leva ~6–8 min.
- A impressão digital depende do `.gitignore`: arquivo ignorado alterado
  (ex.: `.env`) não invalida o fast. É o comportamento desejado (nada
  ignorado entra no commit).
- `migrate diff` exige o banco de teste com todas as migrations aplicadas;
  o `migrate status` antes dele dá a mensagem certa quando não estiver.
- `.claude/SEO/` (pacote de auditoria citado em `WebSite/CLAUDE.md`) está fora
  do Git como a Skill estava: em outro clone o ponteiro fica quebrado.
  Não entra em D1 (é um pacote grande, com guias de conta do Google);
  pendência para decisão do dono.

## 12. Andamento

| Data       | Etapa | Entregue                                 | PR | Observação |
| ---------- | ----- | ---------------------------------------- | -- | ---------- |
| 2026-10-29 | —     | Auditoria e plano (este arquivo)         | —  | Decisões do dono: D1 versionar a Skill; D2 um job reordenado; D3 exigir CI verde no deploy; D4 só avisar Node ≠ 20 |
| 2026-10-29 | 004.1 | Documentos: padroes-ux-ui, padroes-infraestrutura, padroes-desenvolvimento, padroes-website (novos); padrao-de-seguranca (WhatsApp, LGPD, SQL, migrations, deploy, OWASP, SEC-007, SEC-006 ampliada); _TEMPLATE (8.1 UX/UI e performance); DEPLOY.md (aviso de legado); índice de features (002, 003, 004) | — | Plano aprovado com ajustes (deploy sem bypass, só a Skill no Git, Prisma sem falso positivo). Achados: panel/Modal sem prisão de foco; 34 window.confirm; SEC-007 |
| 2026-10-29 | 004.2 | Skill `leadforge-engineering` (roteamento pelos seis pilares, economia de tokens); ponteiro em `CLAUDE.md` e ajuste em `AGENTS.md`; `.gitignore` reabre só `.agents/skills/leadforge-engineering/` | — | Verificado com `git check-ignore -v`: demais caminhos de `.agents/`, `.claude/`, `.cursorignore` e `.mcp.json` seguem ignorados. Claude Code não lê `.agents/skills`, por isso o ponteiro no `CLAUDE.md`. Achados da 004.1 seguem pendentes e independentes |
| 2026-10-29 | 004.3 | `make check-fast` e `make check-full` (`scripts/ship.sh`, `Makefile`); selo da revisão em `scripts/gate-fingerprint.sh` com teste `scripts/gate-fingerprint.test.ts`; trava de SMTP automática; checagem de drift do Prisma; duração por etapa e resultado consolidado; `CLAUDE.md` e `docs/politica-de-validacao.md` | — | Prisma: `migrate diff` deu zero diferença no `leadforge_test`, ignorou comentário e linha em branco e acusou campo e índice sem migration (exit 2), então entrou a checagem real, sem o plano B. Execução real: fast 271 s (5104 testes unitários), full 702 s (263 arquivos de integração, build). `ci.yml` e `main.yml` intocados (004.4) |
| 2026-10-29 | 004.4 | `ci.yml`: um job com checkout conferido, `make check-fast` → migrations → `make check-full` → árvore validada = árvore do commit. `main.yml`: `permissions: contents: read`, `concurrency` de deploy, job `ci-verde` (`actions: read`) com `scripts/ci-verde.mjs` + `scripts/ci-verde.test.ts` (31 simulações), build com `needs: ci-verde` e checkout no mesmo SHA. `ship.sh`: `prettier --check` com `CI=true`, heap de 6 GB no typecheck, resumo em `GITHUB_STEP_SUMMARY`. Docs: padroes-infraestrutura (23), padrao-de-seguranca (§10) | — | Sem execução real no GitHub (exige push). `actionlint` não rodou (imagem Docker negada pelo modo automático); valeu checagem estrutural com `yaml`. 1ª repetição do check-fast: `sender.reset-modules.test.ts` estourou 5 s sob carga (isolado: 439 ms; trava barrou, nada saiu); 2ª passou (277 s, 5136 testes unitários) |
| 2026-10-29 | 004.4 (revisão final) | Segunda conferência do CI imediatamente antes do push: o build monta as imagens sem publicar, `scripts/ci-verde.sh` confere de novo e só então os passos de push publicam (build-args no mesmo nó YAML). `actions: read` também no `build-and-push`, só para essa conferência. Regra 23 de `padroes-infraestrutura.md` com o roteiro para conferir o portão sem publicar | — | `make check` completo: 1010 s, 13 etapas OK (5136 unitários, 263 arquivos/3530 testes de integração, build). `actionlint` 1.7.12 (binário oficial, SHA-256 conferido): 0 erros; `shellcheck` ausente. Portão contra a API real, só leitura: `main` atual liberada, commit sem CI e disparo de branch bloqueados. Limite: editar o `main.yml` numa branch e disparar dela contorna o portão; a defesa é um Environment do repositório, fora deste PR |
