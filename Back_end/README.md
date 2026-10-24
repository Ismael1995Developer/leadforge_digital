# Back_end

Tudo que não é tela:

| Pasta                          | O que é                                                                                                                 |
| ------------------------------ | ----------------------------------------------------------------------------------------------------------------------- |
| `src/lib/<dominio>/`           | Regra de negócio: `repository.ts`, `types.ts`, `validation.ts`, `status.ts`. Importe com `@backend/lib/...`             |
| `gateway/`                     | Transporte da sessão de WhatsApp (Node + Baileys + Fastify), com pacote e CI próprios (`.github/workflows/gateway.yml`) |
| `workers/google-maps-scraper/` | Worker de prospecção do Google Maps (Python), com CI próprio (`prospect-scraper-worker.yml`)                            |
| `database/`                    | Schema Prisma, migrations, seeds e SQL operacional (ver `database/README.md`)                                           |
| `infra/`                       | Dockerfile, entrypoints e compose da VPS e do ambiente local (ver `infra/README.md`)                                    |

As rotas HTTP ficam em `Front_End/src/app/api/**` (o Next exige `app/` em `src/`); cada
rota chama um módulo de `src/lib` atrás de um guard explícito.

O ESLint, o Prettier, o Vitest e o `tsconfig` da raiz **ignoram** `gateway/` e
`workers/`; cada serviço roda a própria suíte.

Mapa completo: `docs/arquitetura-pastas.md`.
