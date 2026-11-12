# Feature-024 — Legispro: base da Karine, marca própria e módulos por plano

| Campo        | Valor                                                                                         |
| ------------ | --------------------------------------------------------------------------------------------- |
| Status       | Implementada parcialmente (2026-11-12): 024.1–024.4, financeiro de 024.7 e a rota de 024.9; resto na Feature-025 |
| Área         | `saas/legispro` (repositório próprio) / Back_end (catálogo `erp_juridico`) / infra            |
| Branch       | `feat/feature-024-legispro-base-karine-modulos` (no repositório `saas/legispro`)              |
| Criado em    | 2026-11-12                                                                                    |
| Responsável  | proprietário / Claude                                                                         |
| Relacionados | Feature-023, `saas/legispro/docs/legispro/*`, `legacy-reference/MODULOS-A-PORTAR.md`          |

## 1. Objetivo

Deixar o Legispro operando de verdade: trazer para ele tudo o que o sistema
da Karine (`website-juridico-karine`) ganhou desde 09/09, com a marca do
Legispro no lugar da Karine, banco próprio e o painel organizado em módulos
que o plano contratado liga e desliga.

## 2. Escopo

- **Entra:** (a) corrigir o que está quebrado (typecheck, testes, deploy
  apagado); (b) banco próprio do Legispro; (c) portar as 13 migrations e os
  módulos novos da Karine; (d) trocar toda identidade da Karine pela do
  Legispro; (e) módulos por plano (`essencial`, `processos`, `documentos`,
  `honorarios`).
- **Fica de fora:** Mercado Pago do Legispro, recuperação de senha e 2FA com
  tela (features próprias depois); deploy em produção; mexer no repositório
  da Karine (só leitura, é a origem).

## 3. Fluxo atual (auditado em 2026-11-12)

- `saas/legispro` é repositório próprio (Next 15 + Prisma 6), `main` parou
  em 09/09; branch atual `feat/unificar-erp-juridico` (17 commits fora da main).
- Karine tem 43 migrations contra 30 do Legispro e 16 modelos a mais:
  `WorkflowDefinition/Instance/Transition/Effect`, `LegalActionPipeline`,
  `PipelineRule`, `CourtPublication`, `PublicationSuggestion`,
  `JudicialEvent`, `IntegrationSyncRun`, `FinancialRecurrence`,
  `TenantOpeningBalance`, `ProcessValue`, `UserApiKey`, `WhatsAppQuickReply`,
  `CaseAssignment`; e o módulo `chat` no painel. Legispro não tem modelo
  exclusivo.
- O Postgres da 5433 (`karine_dev`) já aplicou 7 dessas migrations; o
  Legispro hoje roda contra ele. O `.env` aponta para 5434, fora do ar.
- Typecheck falha (2 erros nos seeds de `docs/.../legacy-reference/seeds`);
  3 testes de `website/booking` com data fixa `2026-10-13`; suíte
  `legispro-cd-pipeline` lê `deploy/legispro/*` apagado sem commit.
- Referências a "Karine" em ~15 arquivos de `src/` (`config/lawyer.ts`,
  `config/env.ts`, `page.tsx`, `ContactForm`, rotas de booking/lawyers) e
  imagens/vídeo da Karine em `public/`.
- Nenhuma checagem de plano/módulo no Legispro; guards só por permissão.

## 4. O que já existe e será reutilizado

| Necessidade | Existente | Decisão |
| ----------- | --------- | ------- |
| Código dos módulos novos | `website-juridico-karine/src/{lib,app,components}` | portar por módulo, sem copiar a identidade da Karine |
| Migrations | `website-juridico-karine/prisma/migrations` (13 novas) | copiar na ordem, sem editar; `tenantId` conferido em cada uma |
| Banco | `docker-compose.dev.yml` e `docker-compose.legispro-paralelo.yml` do Legispro | estender: Postgres e volume próprios, porta 5434 |
| Módulos/planos | `essencial/processos/documentos/honorarios` em `Back_end/src/lib/saas-catalog/draft-catalog.ts` | usar como contrato; Legispro só lê |
| Permissões | `src/lib/permissions/catalog.ts` (RESOURCE:ACTION) | estender: cada recurso ganha um `module` |
| Isolamento | `src/lib/tenant/*` + testes cross-tenant | manter; cada módulo portado ganha teste cross-tenant |
| Logo | `public/brand/logo.png` e a tela de login já feita (453bc45) | usar em todo o painel e e-mails |

## 5. Arquitetura escolhida

- **Módulos:** `src/lib/modules/` (`catalog.ts` mapeia módulo → recursos de
  permissão e rotas; `entitlements.ts` diz quais módulos o tenant tem).
  `requireTenantPermission` passa a exigir também o módulo do recurso; o
  `PanelNav` esconde o que o plano não cobre. Permissão e plano continuam
  independentes (um não decide pelo outro).
- **Origem do direito ao módulo:** campo `Tenant.entitlements` (JSON) gravado
  por uma rota de máquina (`requireMachineAuth` equivalente, segredo em env)
  que o LeadForge chama quando a assinatura muda. Até essa ponte existir,
  o valor padrão é "todos os módulos" para tenants antigos.
- **Portar por módulo, nunca em bloco:** uma etapa por módulo da Karine, no
  padrão `repository/types/validation`, com migration, teste e rota.
- **Marca:** uma fonte única (`src/config/brand.ts`) com nome, logo e
  e-mails; remove `config/lawyer.ts` de dados da Karine.
- **Alternativas descartadas:** copiar a pasta inteira da Karine (traz a
  identidade e o acoplamento); mudar a base para a da Karine (opção B,
  recusada pelo dono).

## 6. Regras de negócio

Plano ligado ao módulo é decidido no servidor, nunca pelo menu. Módulo
desligado: rota responde 403, menu some, dados ficam intactos. Todo dado
segue `tenantId` obrigatório (esta feature fecha o `tenantId` nulável das
tabelas portadas; das antigas, só após backfill conferido).

## 7. Dados e migrations

Sim. 13 migrations da Karine, na ordem, sem editar as já aplicadas; mais
uma para `Tenant.entitlements`. O banco novo nasce limpo (`migrate deploy`
do zero). O `karine_dev` continua da Karine, intocado. Backup `pg_dump`
antes de qualquer mudança num banco com dados. Sem soft delete novo.

## 8. Segurança

- Rota de entitlements: segredo em env, comparação em tempo constante, Zod,
  idempotente, sem log de payload; nunca pública.
- Chaves de API (`UserApiKey`) e WhatsApp: só hash/segredo criptografado,
  conferir o que a Karine já faz antes de portar.
- Cross-tenant: teste real para cada modelo portado.
- Remover credenciais e dados pessoais da Karine de seeds, imagens e docs.
- `.env` nunca entra no Git; `.env` do Legispro permanece local.

## 8.1 UX/UI e performance

Menu por módulo com estado "não incluído no seu plano"; login e painel com
a marca Legispro; verificar no navegador (360/1280 px). Consultas novas
com índice em `tenantId`; sem N+1 nas listas portadas.

## 9. Etapas de entrega

| Etapa | Objetivo | Critério de aceite |
| ----- | -------- | ------------------ |
| 024.0 | Este plano | aprovado pelo dono |
| 024.1 | Corrigir base: typecheck (seeds legados fora do `tsc`), testes com data relativa, restaurar `deploy/legispro` (ou ajustar o teste), decidir as exclusões `public/` | `tsc`, lint e vitest verdes |
| 024.2 | Banco próprio do Legispro (compose, `.env.example`, README) e `migrate deploy` do zero | `migrate status` limpo na 5434 |
| 024.3 | Marca: `config/brand.ts`, remover Karine de `src/`, `public/`, seeds e e-mails | busca por "karine" sem resultado fora de docs históricos; teste `no-karine-identity` ampliado |
| 024.4 | Módulos por plano: `lib/modules`, migration `entitlements`, guard + menu | teste: módulo desligado → 403 e menu sem o item |
| 024.5 | Portar fluxos (workflow) e pipelines/regras de Ações | migrations + telas + cross-tenant |
| 024.6 | Portar publicações SIJ e andamentos | idem |
| 024.7 | Portar financeiro novo (recorrência, saldo inicial, exceções de repasse, competência) e valores do processo | idem |
| 024.8 | Portar chaves de API, respostas rápidas do WhatsApp, chat, atribuição de casos | idem |
| 024.9 | Ponte com o LeadForge: assinatura `erp_juridico` grava entitlements | rota de máquina + teste |
| 024.10 | Revisão final: `tenantId` obrigatório onde há backfill, docs, gate completo | `check` verde do Legispro |

## 10. Validação

Por etapa: testes focados; vitest do Legispro completo ao fim de cada
módulo portado; integração contra o banco paralelo (`legispro_paralelo`),
nunca o `karine_dev`; conferência no navegador nas etapas 024.3 a 024.8.

## 11. Riscos e pontos em aberto

- O `karine_dev` já tem 7 migrations a mais que o Legispro: o Legispro
  precisa sair dele antes de portar (024.2), senão os estados divergem.
- Módulos da Karine podem trazer regra específica de escritório único:
  revisar cada um antes de portar.
- **Decisão sua:** nomes dos módulos comerciais além dos 4 do catálogo (ex.:
  "fluxos", "publicações", "WhatsApp") entram em módulo existente ou viram
  módulos novos no catálogo? Proposta: `processos` (fluxos, SIJ, valores),
  `honorarios` (recorrência, saldo, repasses), `essencial` (chaves de API,
  chat); WhatsApp só depois de existir módulo próprio.
- **Decisão sua:** imagens e vídeo da Karine apagados sem commit — confirmar
  que podem ser removidos de vez.

## 12. Andamento

| Data | Etapa | Entregue | PR | Observação |
| ---- | ----- | -------- | -- | ---------- |
| 2026-11-12 | 024.0 | Plano escrito e aprovado | — | — |
| 2026-11-12 | 024.1 | `tsc` sem os seeds legados (`docs` fora do tsconfig); teste de booking com relógio fixo; `deploy/legispro` restaurado | — | tsc, lint e vitest verdes |
| 2026-11-12 | 024.2 | Postgres próprio `legispro_pg_dev` (porta **5435**, banco `legispro_dev`), `.env`/README/`.env.example` ajustados; 45 migrations aplicadas do zero | — | Desvio: porta 5435 (a 5434 é o banco paralelo de testes) |
| 2026-11-12 | 024.3 | `config/brand.ts`; logo do Legispro no painel, metadata e manifest; removidos `ContactForm`, `seed-posts` e dados da Karine em seed/`src`; `no-karine-identity` cobre `src/**` | — | Imagens/vídeo da Karine removidos (decisão do dono) |
| 2026-11-12 | 024.4 | `src/lib/modules` (catálogo + entitlements), `Tenant.entitlements`, 403 em `requireTenantPermission` (vale p/ ADMIN legado), menu filtrado | — | Validado no navegador/API: essencial+processos → financeiro 403 e some do menu |
| 2026-11-12 | 024.5/024.6 | **Adiadas** para a Feature-025 | — | Workflow, pipelines e SIJ não têm `tenantId` na Karine: portar como está vazaria dados entre escritórios |
| 2026-11-12 | 024.7 | Financeiro novo da Karine (recorrências, saldo inicial, exceções de repasse, competência, visão geral, lançamentos, acordos/parceiros, rentabilidade, datas date-only) com revisão de tenant; `tenantOrLegacy` virou filtro estrito | — | Integração (banco paralelo, `TZ=UTC`) 570 testes verdes. **Valores do processo adiados** (025.2) |
| 2026-11-12 | 024.8 | **Adiada** (chaves de API, WhatsApp, chat, atribuição de casos) | — | Ver Feature-025 |
| 2026-11-12 | 024.9 | Rota `PUT /api/platform/tenants/:slug/entitlements` (segredo `LEGISPRO_PLATFORM_SECRET`), testada ao vivo | — | **O LeadForge ainda não chama a rota** ao mudar a assinatura |
| 2026-11-12 | 024.10 | Docs (`MODULOS_POR_PLANO.md`, `PORT_KARINE_PENDENTE.md`); validação: vitest 2293 ok, tsc 0 erros, eslint 0 erros, prettier ok | — | Sem `make check` e sem commit, como pedido. Migration extra `20261112130000_stage_pipeline_nullable_tenant_key` (isolamento das etapas) |
| 2026-11-12 | 024.9 (fechamento) | Ponte completa: LeadForge `saas-legispro-bridge` + job `saas-legispro-sincronizar` (15 min) e Legispro `POST .../provision` (escritório, unidade, Administrador, titular com troca de senha, módulos) | — | Testado ao vivo (criar, repetir, conflito de e-mail); integração no banco paralelo; 8 testes unitários no LeadForge. Sem recuperação de senha no Legispro (ver `MODULOS_POR_PLANO.md`) |
| 2026-11-12 | 024.9 (liberação imediata) | `after-settlement.ts`: pós-commit do webhook e da conciliação de cobrança SaaS, dispara a sincronização do Legispro da organização (fire-and-forget; nunca lança; não altera a regra de dinheiro) | — | 4 testes unitários; guard de transação e máquina de estados seguem verdes. Não testado com pagamento real |
