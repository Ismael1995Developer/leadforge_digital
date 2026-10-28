# Back_end

Tudo que não é tela:

| Pasta                          | O que é                                                                                                                 |
| ------------------------------ | ----------------------------------------------------------------------------------------------------------------------- |
| `src/lib/<dominio>/`           | Regra de negócio: `repository.ts`, `types.ts`, `validation.ts`, `status.ts`. Importe com `@backend/lib/...`             |
| `gateway/`                     | Transporte da sessão de WhatsApp (Node + Baileys + Fastify), com pacote e CI próprios (`.github/workflows/gateway.yml`) |
| `workers/google-maps-scraper/` | Worker de prospecção do Google Maps (Python), com CI próprio (`prospect-scraper-worker.yml`)                            |
| `database/`                    | Schema Prisma, migrations, seeds e SQL operacional (ver `database/README.md`)                                           |
| `infra/`                       | Dockerfile, entrypoints e compose da VPS e do ambiente local (ver `infra/README.md`)                                    |

As rotas HTTP ainda ficam no Next (`Front_End/src/app/api/**`); cada rota chama
um módulo de `src/lib` atrás de um guard explícito. Elas migram para o NestJS
um domínio por vez.

## Backend NestJS (`src/main.ts`, `src/app.module.ts`, `src/platform/`)

Local: `npm run dev:api` (porta `NEST_PORT`, padrão 4000, host `NEST_HOST`
padrão `127.0.0.1`). Produção (Fase 10): imagem `Dockerfile.api`, serviço
`api` no compose, host `0.0.0.0`; o Next desvia prefixos via `API_NEST_URL` /
`API_NEST_PREFIXOS` no build (`nest-api-prefixos.txt`).

- **Nega por padrão:** o guard global (`platform/auth.guard.ts`) exige o
  `requireAuth` do domínio em toda rota; rota pública leva `@Public()`.
- **Sessão:** o login continua no Next. O backend lê o mesmo cookie do Auth.js
  (`lib/auth/session-from-cookie.ts`) com as mesmas regras do `jwt` callback
  (revogação, usuário ativo, sessão curta, papel e espaços do banco) e abre o
  `RequestContext` por requisição — o domínio nunca consulta o NextAuth aqui.
- **Erros:** o filtro global responde com `toHttpErrorResponse`, o mesmo
  formato das rotas do Next.
- **Controllers de domínio:** finos sobre `src/lib/<dominio>`. **Não chame
  `requireAuth()` de novo no handler** — o guard já chamou e contou o uso da
  chave de API; para saber quem chama, use `getRequestPrincipal()`. Guards mais
  finos (`requireAdmin`, `requireFinance`, `requireTicketsOwner`…) continuam
  sendo chamados pelo handler, como no Next.
- Injeção sempre explícita (`@Inject(Classe)`): o Vitest e o `tsx` não emitem
  os metadados de tipo que a injeção automática exigiria.

O ESLint, o Prettier, o Vitest e o `tsconfig` da raiz **ignoram** `gateway/` e
`workers/`; cada serviço roda a própria suíte.

Mapa completo: `docs/arquitetura-pastas.md`.
