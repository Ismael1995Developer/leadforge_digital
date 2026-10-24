# Arquitetura de pastas — LeadForge

Mapa das seis áreas do repositório e do que mora em cada uma. Complementa
`docs/architecture.md` (que descreve as camadas do código) e é a referência
para decidir **onde** colocar algo novo.

## As seis áreas

| Pasta | O que é | Estado |
| --- | --- | --- |
| `Back_end/` | Serviços independentes do app: `gateway/` (WhatsApp) e `workers/` (scraper do Google Maps) | **Movido** |
| `database/` | Schema Prisma, migrations, seeds e SQL operacional (`sql/`) | **Movido** (era `prisma/` e `scripts/sql/`) |
| `infra/` | Docker de produção: `docker/Dockerfile`, `entrypoint*.sh`, `docker-compose.yml` | **Movido** (era `docker/`) |
| `cybersecurity/` | Mapa dos controles de segurança e checklist de revisão | **Documentação** — o código não se moveu |
| `Front_End/` | Sistema (painel autenticado) | **Mapa** — o código continua em `src/` |
| `WebSite/` | Site público, landing pages, páginas por token | **Mapa** — o código continua em `src/` |

## Por que `src/` não foi dividido nesta etapa

O backend, o painel e o site público são **um único app Next.js**. O Next exige
`app/` dentro do projeto que ele roda, e `src/lib` (cerca de 90 módulos) é
importado por todo lado via `@/lib/...`. Dividir `src/` em três pastas exige
reescrever o alias `@/*` e mexer em `tsconfig`, Vitest, ESLint, Makefile, Docker e
CI de uma vez. Isso fica para uma etapa própria, depois desta estar mergeada.

## Onde está cada coisa hoje (dentro de `src/`)

### Backend (regra de negócio e HTTP)

- `src/lib/<dominio>/` — `repository.ts`, `types.ts`, `validation.ts`, `status.ts`.
- `src/app/api/**` — rotas HTTP, cada uma atrás de um guard
  (`requireAuth`, `requireAdmin`, `requireMachineAuth`).
- `src/auth.ts`, `src/auth.config.ts`, `src/middleware.ts`, `src/instrumentation.ts`.
- `src/lib/agendador/` — cron e jobs.

### Front_End (sistema)

- `src/app/(panel)/dashboard/**` — páginas do painel.
- `src/components/panel/**`, `src/components/ui/**`, `src/components/tickets/**`,
  `src/components/plataforma/**`, `src/components/pagamentos/**`,
  `src/components/layout/**`, `src/components/forms/**`.
- `src/hooks/`, `src/features/`.

### WebSite (público)

- Páginas fora do painel: `src/app/page.tsx`, `servicos`, `sobre`, `portfolio`,
  `contato`, `politicas`, `diagnostico`, `ferramentas`, `crm-whatsapp-ia-lp`,
  `login`, `recuperar-senha`, `redefinir-senha`.
- Páginas por token do cliente final: `proposta`, `contrato`, `cobranca`,
  `pagamento`, `aprovar-planejamento`, `abrir-chamado`, `chamados`.
- `src/components/sections/**`, `src/components/public/**`,
  `src/components/portfolio-demos/**`, `src/content/**`, `src/app/sitemap.ts`,
  `src/app/robots.ts`.

> As páginas por token são tela do **sistema** vista pelo cliente. Ficam em
> `WebSite/` por serem públicas, mas usam o backend e as regras financeiras do
> servidor como qualquer outra rota.

## Fora das áreas

`scripts/` (ferramentas de desenvolvimento: `ship.sh`, `local-agent`, backfills e
reparos pontuais), `test/` (guards de teste), `e2e/`, `docs/`, `public/`.

Os `docker-compose.dev.yml` e `docker-compose.local.yml` **ficam na raiz de
propósito**: o Compose deriva o nome do projeto da pasta do arquivo, e mover o
arquivo faria o volume do Postgres de desenvolvimento (que tem dados reais)
aparecer vazio.

## Etapas

1. **Concluída:** `database/`, `infra/` e `Back_end/` (gateway, workers) fora do app,
   com `package.json`, Makefile, Dockerfile, CI, ESLint, Prettier e docs ajustados.
2. **Concluída:** aliases no `tsconfig.json` e nos dois `vitest*.config.ts`, sem
   mover arquivos nem reescrever os ~5.600 imports `@/...` existentes (que
   continuam válidos). Código novo já pode usar:

   | Alias | Aponta hoje para |
   | --- | --- |
   | `@backend/*` | `src/lib/*` |
   | `@frontend/*` | `src/components/*` |
   | `@website/*` | `src/components/sections/*` (o site público também usa `public/` e `portfolio-demos/`, que seguem por `@frontend/public/*` até a etapa 3) |

   `src/aliases.test.ts` garante que cada alias resolve para o mesmo módulo que
   `@/...`. Na etapa 3, só o alvo do alias muda.
3. **Próxima:** mover `src/lib` para `Back_end/` e as telas para `Front_End/` e
   `WebSite/`, um domínio por PR.
4. **Opcional:** monorepo com workspaces, se a separação física total for desejada.
5. **Agentes:** regras por área em `.claude/` e `.agents/` (um `CLAUDE.md` curto por
   pasta), depois que as etapas 2 e 3 estabilizarem os caminhos.
