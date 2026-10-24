# Arquitetura de pastas — LeadForge

Mapa das áreas do repositório e do que mora em cada uma. Complementa
`docs/architecture.md` (que descreve as camadas do código) e é a referência
para decidir **onde** colocar algo novo.

## As áreas

| Pasta | O que é |
| --- | --- |
| `Back_end/src/lib/` | Regra de negócio: um módulo por domínio (`repository.ts`, `types.ts`, `validation.ts`, `status.ts`) |
| `Back_end/gateway/`, `Back_end/workers/` | Serviços independentes: gateway de WhatsApp e scraper do Google Maps |
| `Front_End/src/` | Sistema: componentes do painel (`components/panel`, `ui`, `tickets`, `forms`, `propostas`) e `hooks/` |
| `WebSite/src/` | Site público: `components/` (sections, public, plataforma, layout, shared, templates, pagamentos, portfolio-demos, diagnostico, ferramentas), `content/` e `features/` |
| `Back_end/database/` | Schema Prisma, migrations, seeds e SQL operacional (`sql/`) |
| `Back_end/infra/` | Docker: `docker/Dockerfile`, `entrypoint*.sh`, `docker-compose.yml` (VPS) e `docker-compose.local.yml` (prospecção local) |
| `cybersecurity/` | Mapa dos controles de segurança e checklist de revisão (sem código: os controles ficam junto da camada que protegem) |

## O que continua em `src/`

O backend, o painel e o site público são **um único app Next.js**, e o Next exige
`app/` dentro de `src/`. Por isso `src/` mantém só o que o framework ou todas as
áreas compartilham:

- `src/app/**` — páginas e rotas HTTP (`api/**`, cada rota atrás de um guard:
  `requireAuth`, `requireAdmin`, `requireMachineAuth`). Páginas do painel em
  `(panel)/dashboard`; páginas públicas e por token (`proposta`, `contrato`,
  `cobranca`, `pagamento`, `aprovar-planejamento`, `abrir-chamado`, `chamados`) fora dele.
- `src/auth.ts`, `src/auth.config.ts`, `src/middleware.ts`, `src/instrumentation.ts`
  (o Next procura `middleware` e `instrumentation` na raiz de `src/`).
- `src/utils`, `src/types`, `src/data`, `src/styles`, `src/assets`.

## Aliases

Cada área é importada pelo seu alias; `@/` continua apontando para `src/`.

| Alias | Pasta |
| --- | --- |
| `@backend/*` | `Back_end/src/*` (ex.: `@backend/lib/propostas/repository`) |
| `@frontend/*` | `Front_End/src/*` (ex.: `@frontend/components/ui/Button`) |
| `@website/*` | `WebSite/src/*` (ex.: `@website/components/sections/FAQ`, `@website/content/home`) |
| `@/*` | `src/*` (ex.: `@/utils/utils`, `@/auth`) |

Os aliases estão no `tsconfig.json` e nos dois `vitest*.config.ts`;
`src/aliases.test.ts` falha se divergirem. Mesma área importa por caminho
relativo; área diferente, pelo alias.

Testes que varrem o projeto inteiro (travas estruturais) usam
`SOURCE_ROOTS` de `test/source-roots.ts`. Uma raiz nova de código entra ali, senão
a trava passa sem olhar para ela.

## Onde colocar algo novo

- Regra de negócio, repository, validação Zod, cálculo → `Back_end/src/lib/<dominio>/`
- Rota HTTP → `src/app/api/**`, com guard explícito
- Tela do painel → `src/app/(panel)/dashboard/**` + componente em `Front_End/src/components/panel/`
- Página pública ou do cliente por token → `src/app/**` + componente em `WebSite/src/components/`
- Texto e dados do site → `WebSite/src/content/`
- Tabela, migration, seed → `Back_end/database/`
- Dockerfile, entrypoint, compose de produção → `Back_end/infra/`

## Fora das áreas

`scripts/` (ferramentas de desenvolvimento: `ship.sh`, `local-agent`, backfills e
reparos pontuais), `test/` (guards de teste), `e2e/`, `docs/`, `public/`.

O `docker-compose.dev.yml` **fica na raiz de propósito**: não tem `name:`, e o
Postgres de desenvolvimento em uso (`leadforge_db_dev`, dados reais) foi criado
por outro projeto Compose (`personal-portfolio`, volume
`personal-portfolio_postgres_data`). Mover ou nomear o arquivo arriscaria
recriar o contêiner; ele é gerenciado com `docker start`/`docker stop`. O
`docker-compose.local.yml` foi para `Back_end/infra/` porque tem
`name: leadforge-prospect-local` fixo — os volumes continuam os mesmos.

## Histórico

1. `database/`, `infra/` e `Back_end/` (gateway, workers) fora do app (PR #439).
2. Aliases de área no `tsconfig` e no Vitest (PR #439).
3. `src/lib`, `src/components`, `src/hooks`, `src/features` e `src/content` movidos
   para `Back_end/src`, `Front_End/src` e `WebSite/src`, com os ~7.000 imports
   reescritos por resolução de caminho (não por busca e troca de texto) (PR #442).
   Backend sem dependência de interface e testes de fronteira em
   `test/architecture.test.ts` (PR #443). `database/` e `infra/` para dentro de
   `Back_end/` (PR 1.4).
4. **Opcional, futuro:** monorepo com workspaces, se a separação física total
   (cada área com seu próprio `package.json` e build) for desejada.
5. **Agentes:** regras por área em `.claude/` e `.agents/` (um `CLAUDE.md` curto por
   pasta).
