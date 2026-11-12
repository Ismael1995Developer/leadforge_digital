# Feature-023 — Dois SaaS: LeadForge Flow e Legispro

| Campo        | Valor                                                                 |
| ------------ | --------------------------------------------------------------------- |
| Status       | Implementada (2026-11-12), aguardando make check, PR                                                           |
| Área         | Back_end / Front_End / WebSite / pastas dos SaaS                      |
| Branch       | `feat/feature-022-lancamento-saas-mercadopago` (um PR só com a 022)   |
| Criado em    | 2026-11-12                                                            |
| Responsável  | proprietário / Claude                                                 |
| Relacionados | Feature-016, 018, 022; `docs/planning/saas-ecosystem/07-erp-juridico.md` |

## 1. Objetivo

Deixar os dois SaaS utilizáveis de ponta a ponta: configurar planos e valores
no painel, entrar no Flow para testar, ter a página pública do Flow ajustada e
a do Legispro (jurídico) criada, e unificar o legado `erp-juridico` dentro do
`legispro`.

## 2. Escopo

- **Entra:** versão inicial do catálogo criada pelo painel; página
  `/leadforge-flow` ajustada; landing `/legispro`; pastas de marca/docs de cada
  SaaS; unificação `erp-juridico` → `legispro`; roteiro de acesso local.
- **Fica de fora:** novos módulos dos SaaS, modo `live` do Mercado Pago,
  deploy, ativação do cadastro público em produção.

## 3. Fluxo atual (auditado)

`/dashboard/saas/planos` edita preço, mas só publica versão N+1 a partir da
última (`offer-editing.ts` `latestPublished`). O banco não tem produto nem v1 e
nada no sistema a cria (só testes de integração) — por isso "não consigo
configurar os valores". As 9 migrations 019–022 também não estão no
`leadforge_dev`.

## 4. O que já existe e será reutilizado

| Necessidade | Existente | Decisão |
| ----------- | --------- | ------- |
| Criar produto/módulos/v1 | `insertProduct`, `insertModule`, `publishOfferVersion` (`saas-catalog/repository.ts`) | usar |
| Conteúdo da v1 do Flow | `internalFlowOfferSnapshot()` (`saas-signup/internal-offer.ts`) | usar |
| Conteúdo da v1 jurídica | `ERP_OFFER_DRAFT_V1` (`saas-catalog/draft-catalog.ts`) | usar |
| Landing de produto | `LeadforgeFlowView` + `content/leadforge-flow.ts` | seguir o padrão |

## 5. Arquitetura escolhida

`Back_end/src/lib/saas-catalog/bootstrap.ts` (`ensureInitialOffer`, idempotente),
rota Nest `POST api/painel/saas/ofertas/:productKey/inicial` (Master + 2FA),
botão no estado vazio de `SaasPlanosView`. Chave `erp_juridico` mantida; rótulo
vira "Legispro". Landing em `WebSite/src/pages/legispro.astro`. Pastas
`saas/leadforge-flow/` e `Front_End/public/brand/<produto>/`.

## 6. Regras de negócio

Preço continua vindo só do fluxo de rascunho/publicação; a v1 nasce sem preço
e com `limitsApproved: false`.

## 7. Dados e migrations

Sem migration nova. Aplicar as 9 migrations pendentes no `leadforge_dev` com
backup e `migrate deploy`.

## 8. Segurança

Rota nova exige Master + 2FA, valida a chave com Zod, é idempotente e
transacional (`P2002` = já existe). Backup do `erp-juridico` antes de apagar;
`.env` nunca vão para Git.

## 8.1 UX/UI e performance

Estado vazio da aba Planos ganha ação com confirmação. Landing `/legispro`
segue `docs/padroes-website.md`; logos com fallback textual.

## 9. Etapas de entrega

| Etapa | Objetivo |
| ----- | -------- |
| 023.0 | Este plano |
| 023.1 | Versão inicial do catálogo pelo painel + migrations no dev |
| 023.2 | Roteiro de acesso ao Flow (`env.example`, conta de teste) |
| 023.3 | Ajustes da página `/leadforge-flow` |
| 023.4 | Landing `/legispro` |
| 023.5 | Pastas e logos dos dois SaaS |
| 023.6 | Unificar `erp-juridico` em `legispro` e apagar a pasta |
| 023.7 | Acesso local ao Legispro |

## 10. Validação

Testes de integração do `ensureInitialOffer`; conferência no navegador
(360/1280 px); um `make check` no fim, push e um PR.

## 11. Riscos e pontos em aberto

Logos serão fornecidos pelo dono; `PUBLIC_LEGISPRO_APP_URL` depende da URL de
produção do app; o `erp-juridico` tem trabalho não commitado (backup obrigatório).

## 12. Andamento

| Data | Etapa | Entregue | PR | Observação |
| ---- | ----- | -------- | -- | ---------- |
| 2026-11-12 | 023.0 | Plano escrito | — | — |
| 2026-11-12 | 023.1 | `saas-catalog/bootstrap.ts` (`ensureInitialOffer`, idempotente, lock + P2002), rota `POST api/painel/saas/ofertas/:productKey/inicial` (Master + 2FA), botão "Criar versão inicial" na aba Planos, rótulo Legispro. 4 testes de integração. Backup `pg_dump` e `migrate deploy` das 9 migrations no `leadforge_dev` | — | v1 nasce `limitsApproved: true` (exigido por `publishOfferVersion`), sem preço; cotas = matriz interna preliminar. Tela não vista no navegador |
| 2026-11-12 | 023.2 | Variáveis `SAAS_*` no `env.example`; roteiro no README do Flow | — | Conta de teste real não criada nesta sessão |
| 2026-11-12 | 023.3 | `/leadforge-flow`: "Entrar", "Criar conta" (só com oferta), logo com fallback (`BrandLogo`, `ProductAccessLinks`) | — | Dois testes antigos ajustados (permitem `/login` e logo de `/brand/`) |
| 2026-11-12 | 023.4 | Landing `/legispro` (content, seções, view, página Astro, sitemap, rodapé, teste de conteúdo) | — | Sem preço na página; "Entrar" só com `PUBLIC_LEGISPRO_APP_URL`. Não vista no navegador |
| 2026-11-12 | 023.5 | `saas/` com README dos dois SaaS; `Front_End/public/brand/<produto>/` | — | Logos a colocar pelo dono |
| 2026-11-12 | 023.6 | Backup do `erp-juridico` (bundle verificado, patches, 4 stashes, .env) em `Projetos/_preservacao/2026-11-12-erp-juridico/`; referência no `legispro` (`legacy-reference/`, `MODULOS-A-PORTAR.md`); pasta apagada e exclusões removidas da raiz | — | GitLens recria `erp-juridico/.git/gk` com o editor aberto; basta apagar de novo |
| 2026-11-12 | 023.7 | Legispro sobe na 3002 contra o Postgres da 5433 (`/painel/login` e `/api/health` 200); README, `.env.example`, compose e scripts quebrados corrigidos | — | Login com senha não testado (não se altera conta existente) |
