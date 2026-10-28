# Back_end — regras da área

Complementa o `CLAUDE.md` da raiz; não repete as regras dele.

- **Stack:** TypeScript. NestJS 12 na borda HTTP (`src/<dominio>/`), regra de
  negócio em TypeScript puro sem framework (`src/lib/<dominio>/`), Prisma 5 +
  PostgreSQL (`database/`), Zod 4 para entrada. Exceções com pacote próprio:
  `gateway/` (Node + Fastify + Baileys) e `workers/` (Python).
- **Forma de um domínio:** `lib/<dominio>/repository.ts`, `types.ts`,
  `validation.ts`, `status.ts` e testes ao lado; `src/<dominio>/<dominio>.controller.ts`
  e `.module.ts` finos por cima. Modelo: `src/propostas/` + `src/lib/propostas/`.
- **Controller fino:** valida com o schema de `validation.ts`, chama o
  repository e devolve. Regra, cálculo e transição de estado ficam em `lib/`,
  para Nest, Next e Astro usarem a mesma função.
- **No Nest, não chame `requireAuth()` de novo** no handler: o guard global já
  chamou. Use `getRequestPrincipal()`; guards finos (`requireAdmin`,
  `requireFinance`…) continuam no handler. Injeção sempre com `@Inject(Classe)`.
- **Endpoint novo** nasce como controller Nest. Enquanto o prefixo do domínio
  não estiver desviado em produção, a rota Next equivalente chama o mesmo
  repository (`docs/arquitetura-pastas.md`).
- **Helper antes de código novo:** datas, recorrência, máscara, documento,
  moeda, erro HTTP, rate limit, trilha — tudo já existe em `lib/shared/` e
  `lib/` (catálogo em `docs/padroes-de-reuso.md`). Helper sem domínio que
  aparece pela segunda vez vai para `lib/shared/`.
- **Escopo sempre por `tenantId` + `space`**, e `spaceOverride` explícito em
  cron, webhook, rota pública e de máquina.
- Mudança de schema: migration nova em `database/migrations` (regras em
  `CLAUDE.md`, "Banco e migrations").
