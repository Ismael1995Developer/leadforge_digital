# Padrão de desenvolvimento — LeadForge

Backend (NestJS, Prisma, PostgreSQL) e frontend (Next.js, React,
TypeScript). **Este documento só traz o que faltava escrito.** As regras
principais já moram em outro lugar e continuam sendo a fonte:

| Tema                                                                   | Fonte                                                                  |
| ---------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| Busca prévia, reuso, escopo mínimo, backend autoridade, tenant/espaço, transação, idempotência, migrations, secrets, testes | `CLAUDE.md`                                                            |
| Stack, forma de um domínio, controller fino, guard global do Nest       | `Back_end/CLAUDE.md`                                                   |
| Stack do painel, componente antes de marcação, tela não decide preço    | `Front_End/CLAUDE.md`                                                  |
| Onde cada coisa mora, desvio Next → Nest                                | `docs/arquitetura-pastas.md`, `docs/architecture.md`                   |
| Catálogo de componentes e helpers                                       | `docs/padroes-de-reuso.md`                                             |
| Interface                                                               | `docs/padroes-ux-ui.md`                                                |
| Quando validar                                                          | `docs/politica-de-validacao.md`                                        |

## Já garantido por ferramenta

Não precisa de revisão manual; quebrar isso reprova o gate.

- TypeScript `strict` (`tsconfig.json`) e ESLint `next/core-web-vitals` +
  `next/typescript` com `--max-warnings=0`, o que inclui não usar `any`
  explícito.
- Prettier (`npm run format:check` no CI).
- Fronteiras entre áreas: `test/architecture.test.ts` (o `WebSite` não importa
  o `Front_End`; componente só importa módulo puro de `@backend/lib`).
- Matriz de permissões do Financeiro sobre os controllers Nest
  (`Back_end/src/lib/financeiro/permissoes.matriz.integration.test.ts`) e
  guard de "sem IA" do planejamento editorial
  (`Back_end/src/lib/planejamento-editorial/no-ai-guard.test.ts`).

## Obrigatório

### Tipagem

1. Dado que vem de fora (corpo, query, header, webhook, resposta de API
   externa, JSON do banco) entra como `unknown` e vira tipo **pelo schema Zod**
   do `validation.ts` do domínio. Nada de `as Tipo` sobre entrada não
   validada.
2. Tipo de domínio é exportado de `types.ts` e reutilizado pela tela; não
   redeclare na interface o formato que o backend devolve.
3. `@ts-ignore`/`@ts-expect-error` só com comentário do motivo na mesma
   linha; erro de tipo "resolvido" com cast é dívida a registrar.

### Erros e respostas

4. Erro de regra é lançado com as classes de `@backend/lib/api-errors`
   (`BadRequestError`, `NotFoundError`, `ForbiddenError`, `ConflictError`,
   `UnauthorizedError`, `TooManyRequestsError`, `ServiceUnavailableError`).
   No Next, `handleApiError` (`Back_end/src/lib/api.ts`) traduz; no Nest, o
   filtro global (`Back_end/src/platform/http-error.filter.ts`). Os dois
   respondem `{ "error": "..." }`: não invente outro formato.
5. Mensagem de erro para o usuário é texto em português, sem stack, SQL, id
   interno de outro tenant nem dado pessoal.
6. `catch` que engole erro só para efeito colateral que não pode derrubar a
   ação principal, e sempre registrando (`logCommercialEvent` para trilha de
   negócio, logger técnico para falha de sistema), como manda o `CLAUDE.md`.

### Logging

7. Falha de sistema no servidor usa o logger estruturado
   (`@backend/lib/observability/logger`: `logInfo`, `logWarn`, `logError`,
   `logCritical`, com `scope` e `action`). Ele sanitiza mensagem, contexto e
   stack, grava JSONL e persiste WARN ou acima. Código de servidor novo não
   usa `console.log` como log.
8. Nunca logar segredo, token, cookie, payload cru de webhook nem dado pessoal
   (`CLAUDE.md`); o sanitizador é rede de segurança, não licença.

### APIs e contratos

9. **Contrato publicado não quebra.** Campo de resposta não é renomeado nem
   removido, e tipo não muda, enquanto houver consumidor (tela, n8n, gateway,
   agente por chave de API, worker). Mudança incompatível é aditiva primeiro
   (campo novo ao lado), consumidores migrados, remoção depois, em outro PR.
10. Endpoint novo nasce como controller Nest fino (`Back_end/CLAUDE.md`), com
    guard explícito, schema Zod de entrada e teste de integração do caminho
    feliz e do negado.
11. Rota cujo prefixo está em `Back_end/infra/nest-api-prefixos.txt` existe
    só no Nest. Prefixo novo nessa lista exige rebuild da imagem do site
    (`docs/padroes-infraestrutura.md`, item 1).

### Prisma e PostgreSQL

12. Toda consulta de dado de cliente filtra `tenantId` **e** `space`
    (`CLAUDE.md`). Lista é paginada e usa `select`/`include` só com o que a
    tela precisa.
13. Filtro negado sobre coluna nulável descarta a linha em silêncio no
    Postgres (`NOT (campo = x)` com `campo` nulo não é verdadeiro): pareie com
    `OR campo IS NULL` e teste a paridade entre o filtro em memória e o SQL.
14. Laço com consulta por item (N+1) em lista de tamanho variável é defeito:
    busque em lote (`where: { id: { in: ids } }`) ou com `include`.
15. Índice novo acompanha a consulta que o justifica, na mesma migration.

### Frontend

16. Server Component por padrão; `"use client"` só onde há estado, efeito ou
    evento, no menor componente possível.
17. A tela mostra o que o backend calculou (`Front_End/CLAUDE.md`); validação
    no cliente é conforto e repete o schema do servidor.
18. Busca de dados trata carregando, vazio, erro e sucesso
    (`docs/padroes-ux-ui.md`, item 8).

### Prevenção de regressão

19. Correção de bug vem com o teste que falha antes e passa depois
    (`docs/bugs/README.md`).
20. Mudança em contrato roda os testes dos consumidores, não só os do
    produtor (`docs/politica-de-validacao.md`, nível 2).
21. Mudança relevante atualiza o documento afetado no mesmo PR (plano da
    feature, `docs/architecture.md`, `env.example`, catálogo de reuso).

## Recomendações futuras (não bloqueiam entrega)

- Integrar o logger técnico às rotas que ainda não o usam: o cabeçalho de
  `logger.ts` registra que só `handleApiError` e o `onRequestError` do Next o
  chamam hoje.
- Teste de contrato automatizado para as respostas consumidas por n8n e
  agentes de IA.
