# Arquitetura de pastas — LeadForge

Mapa das áreas do repositório e do que mora em cada uma. Complementa
`docs/architecture.md` (que descreve as camadas do código) e é a referência
para decidir **onde** colocar algo novo.

## As áreas

| Pasta | O que é |
| --- | --- |
| `Back_end/src/lib/` | Regra de negócio: um módulo por domínio (`repository.ts`, `types.ts`, `validation.ts`, `status.ts`) |
| `Back_end/gateway/`, `Back_end/workers/` | Serviços independentes: gateway de WhatsApp e scraper do Google Maps |
| `Front_End/` | **O projeto Next.js** (`next.config.ts`, `tailwind`, `postcss`, `public/`, `tsconfig.json`). Em `src/`: `app/`, componentes do painel (`components/panel`, `ui`, `tickets`, `forms`, `propostas`), `hooks/`, `auth`, `middleware`, `instrumentation` e utilitários |
| `WebSite/src/` | Site público: `components/` (sections, public, plataforma, layout, shared, templates, pagamentos, portfolio-demos, diagnostico, ferramentas), `content/` e `features/` |
| `Back_end/database/` | Schema Prisma, migrations, seeds e SQL operacional (`sql/`) |
| `Back_end/infra/` | Docker: `docker/Dockerfile`, `entrypoint*.sh`, `docker-compose.yml` (VPS) e `docker-compose.local.yml` (prospecção local) |
| `cybersecurity/` | Mapa dos controles de segurança e checklist de revisão (sem código: os controles ficam junto da camada que protegem) |

## Stack por área — qual linguagem usar

**TypeScript em todo código novo**, com `strict` ligado (`tsconfig.json` da
raiz). JavaScript fica restrito a arquivos de configuração (`*.mjs`,
`tailwind.config.js`). Linguagem ou framework fora desta tabela exige decisão
registrada no plano da feature (`docs/features/`).

| Área | Linguagem | Framework e bibliotecas | Para quê |
| --- | --- | --- | --- |
| `Front_End/` | TypeScript + TSX | **Next.js 15** (App Router), React 19, Tailwind 3, Radix UI + `class-variance-authority` (estilo shadcn), NextAuth v5 | Painel, login, páginas por token, checkout e as rotas de API que ainda não migraram |
| `Back_end/src/<dominio>/` | TypeScript | **NestJS 12**: controller + module finos, Zod 4 | Borda HTTP da API; recebe os prefixos desviados do Next |
| `Back_end/src/lib/` | TypeScript puro, sem framework | Prisma 5, Zod 4 | Regra de negócio, compartilhada por Nest, Next e Astro |
| `WebSite/` | TypeScript + TSX + `.astro` | **Astro** + React (`@astrojs/react`), Tailwind compartilhado | Site institucional e landing pages (Fase W, ver abaixo) |
| `Back_end/database/` | Prisma Schema + SQL | Prisma Migrate, PostgreSQL | Modelo de dados, migrations, seeds |
| `Back_end/gateway/` | TypeScript (Node) | Fastify + Baileys, pacote próprio | Transporte da sessão de WhatsApp |
| `Back_end/workers/` | Python | requirements próprios | Scraper de prospecção do Google Maps |
| `Back_end/infra/` | Dockerfile, shell, YAML | Docker, Docker Compose | Imagem e deploy na VPS |
| Testes | TypeScript | Vitest (unitário e integração), Playwright (E2E) | `*.test.ts` ao lado do código, `e2e/` |
| `scripts/` | TypeScript (`tsx`), shell, `.mjs` | — | Ferramentas de desenvolvimento e reparos pontuais |

Regra de reuso entre as áreas (componentes, helpers e a forma de um domínio):
`docs/padroes-de-reuso.md`.

## O app Next em `Front_End/`

O painel, o site público e (até a migração para o NestJS) as rotas de API ainda
são **um único app Next.js**, e ele mora em `Front_End/`. Os scripts rodam
`next dev|build|start Front_End` a partir da raiz: o `package.json` e o
`node_modules` são os da raiz, e o Next compila o código de `Back_end/src` e
`WebSite/src` por `experimental.externalDir`. O diretório de trabalho continua a
raiz (o Next não troca de pasta): código que lê arquivo por `process.cwd()` usa
`Front_End/public/...`.

- `Front_End/src/app/**` — páginas e rotas HTTP (`api/**`, cada rota atrás de um guard:
  `requireAuth`, `requireAdmin`, `requireMachineAuth`). Páginas do painel em
  `(panel)/dashboard`; páginas públicas e por token (`proposta`, `contrato`,
  `cobranca`, `pagamento`, `aprovar-planejamento`, `abrir-chamado`, `chamados`) fora dele.
- `Front_End/src/auth.ts`, `Front_End/src/auth.config.ts`, `Front_End/src/middleware.ts`, `Front_End/src/instrumentation.ts`
  (o Next procura `middleware` e `instrumentation` na raiz de `src/`).
- `Front_End/src/utils`, `Front_End/src/types`, `Front_End/src/data`, `Front_End/src/styles`, `Front_End/src/assets`.

## Backend NestJS e migração por domínio

O backend NestJS (`Back_end/src/main.ts`, `app.module.ts`, `platform/`) roda
com `npm run dev:api` / `start:api`. Em produção (Fase 10) sobe o serviço
`api` (`Dockerfile.api`, rede `db_internal`). A migração é por prefixo:
`API_NEST_PREFIXOS` (com `API_NEST_URL`) faz o Next desviar aquele prefixo para
o NestJS por `rewrites`. **Fase 11 concluída no código:** as rotas Next desses
prefixos foram removidas — Nest é a única borda HTTP. Lista canônica:
`Back_end/infra/nest-api-prefixos.txt`. O desvio é lido no **build** do
Front_End; sem ele, esses caminhos 404. `/api/auth` nunca é desviado.
Config inválida falha o build (`desviosParaNest` em `Front_End/next.config.ts`).

Endpoint novo nasce no NestJS (`Back_end/src/<dominio>/<dominio>.controller.ts`),
fino sobre `Back_end/src/lib/<dominio>/`. Não recriar rota Next para prefixo
já na lista. Andamento: `docs/plano-execucao-migracao.md`.

## Site Astro (Fase W)

O site institucional e as landing pages sobem em **Astro** + React
(`@astrojs/react`), na `main` desde os PRs #483–#488.

- Config em `WebSite/astro.config.mjs`; scripts `npm run dev:site`
  (porta 4321), `build:site`, `preview:site`.
- O Astro 7 exige **Node 22.23 ou mais novo** para esses scripts. O painel, a
  API, o CI e as imagens seguem no Node 20 e não executam o Astro. Publicar o
  site em Astro pede antes a troca do Node da imagem.
- Páginas em `WebSite/src/pages/**/*.astro`, layout em `src/layouts/`, telas
  React em `src/views/`.
- Imports `next/link|image|navigation|script|font` dos componentes resolvem
  para shims em `WebSite/src/shims/`.
- Permanecem no Next: painel (UI), login e as páginas por token
  (proposta, contrato, cobrança, checkout, pagamento, chamados). A API do
  painel nos prefixos Nest só existe no NestJS (Fase 11).
- **O `WebSite` não importa o `Front_End`** (`test/architecture.test.ts`,
  "WebSite não depende do Front_End"; a lista de exceções antigas só pode
  diminuir). Os primitivos que o site usa ficam em `WebSite/src/components/ui/`
  e o `cn()` em `WebSite/src/utils/cn.ts`.

Código novo do site é escrito para os dois runtimes: componente React sem
dependência de `next/*` que não tenha shim, e texto em `WebSite/src/content/`.

## Aliases

Cada área é importada pelo seu alias; `@/` aponta para `Front_End/src/`.

| Alias | Pasta |
| --- | --- |
| `@backend/*` | `Back_end/src/*` (ex.: `@backend/lib/propostas/repository`) |
| `@frontend/*` | `Front_End/src/*` (ex.: `@frontend/components/ui/Button`) |
| `@website/*` | `WebSite/src/*` (ex.: `@website/components/sections/FAQ`, `@website/content/home`) |
| `@/*` | `Front_End/src/*` (ex.: `@/utils/utils`, `@/auth`) |

Os aliases estão no `tsconfig.json` da raiz (typecheck e editor), no
`Front_End/tsconfig.json` (o Next resolve os caminhos a partir da pasta do
próprio projeto, então ali eles são relativos a `Front_End/`) e nos dois
`vitest*.config.ts`;
`Front_End/src/aliases.test.ts` falha se divergirem. Mesma área importa por caminho
relativo; área diferente, pelo alias.

### Contrato entre interface e backend

Não há pasta nem pacote de "contratos". Contrato é qualquer módulo **puro** de
`@backend/lib`: nenhum import de valor, direto ou transitivo, alcança banco
(`lib/prisma`), sessão (`@/auth`, `next-auth`, `next/headers`), e-mail
(`nodemailer`) ou APIs de Node. Tipos, schemas Zod, máquinas de estado,
formatação e `spaces/config` são contrato; `import type` de um repository também
(some no build). `test/architecture.test.ts` verifica o fechamento de imports
de cada componente de `Front_End` e `WebSite`; as exceções atuais (Server
Action de espaço e três componentes do site que leem repository) estão listadas
ali e só podem diminuir.

Testes que varrem o projeto inteiro (travas estruturais) usam
`SOURCE_ROOTS` de `test/source-roots.ts`. Uma raiz nova de código entra ali, senão
a trava passa sem olhar para ela.

## Onde colocar algo novo

- Regra de negócio, repository, validação Zod, cálculo → `Back_end/src/lib/<dominio>/`
- Endpoint HTTP → controller NestJS em `Back_end/src/<dominio>/`; rota Next em
  `Front_End/src/app/api/**` só enquanto o prefixo não foi desviado. Sempre com guard explícito
- Tela do painel → `Front_End/src/app/(panel)/dashboard/**` + componente em `Front_End/src/components/panel/`
- Componente visual reutilizável → `Front_End/src/components/ui/` (painel) ou
  `WebSite/src/components/ui/` (site); ver `docs/padroes-de-reuso.md`
- Página do site institucional → `WebSite/src/pages/**/*.astro` + view/componente em `WebSite/src/`
- Página do cliente por token → `Front_End/src/app/**` + componente em `WebSite/src/components/public/`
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
   `Back_end/` (PR #444). App Next inteiro (`src/`, `public/` e configs) para
   `Front_End/`, com `next build Front_End` (PR 2.1).
4. **Opcional, futuro:** monorepo com workspaces, se a separação física total
   (cada área com seu próprio `package.json` e build) for desejada.
5. **Agentes:** um `CLAUDE.md` curto por área (`Front_End/`, `Back_end/`,
   `WebSite/`), carregado pelo Claude Code ao trabalhar naquela pasta (2026-10-27).
6. **Fase W:** site institucional em Astro (PRs #483–#488).
