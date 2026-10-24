# Back_end

Serviços **independentes** do app Next.js, cada um com seu próprio pacote,
Dockerfile e pipeline:

| Pasta                          | O que é                                                     | CI                                              |
| ------------------------------ | ----------------------------------------------------------- | ----------------------------------------------- |
| `gateway/`                     | Transporte da sessão de WhatsApp (Node + Baileys + Fastify) | `.github/workflows/gateway.yml`                 |
| `workers/google-maps-scraper/` | Worker de prospecção do Google Maps (Python)                | `.github/workflows/prospect-scraper-worker.yml` |

A regra de negócio e as rotas HTTP do sistema continuam em `src/lib/<dominio>/`
e `src/app/api/**` (ver `docs/arquitetura-pastas.md`, etapa 3).

O ESLint, o Prettier, o Vitest e o `tsconfig` da raiz **ignoram** esta pasta;
cada serviço roda a própria suíte.
