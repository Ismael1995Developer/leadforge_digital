# Arquitetura — LeadForge OS

Descrição da arquitetura **real** do repositório. Não é proposta nem plano: é
registro do que existe, para servir de mapa antes de qualquer alteração.

> **Sobre os números deste documento.** Contagens (módulos, páginas, rotinas,
> migrations, arquivos de teste) são **estado observado em 2026-08-17**, não
> regra nem meta. Elas mudam a cada feature e não devem ser tratadas como
> limite, contrato ou critério de revisão. O que é permanente aqui são as
> **estruturas e convenções**; os números servem só para dar noção de escala.
> Em caso de dúvida, conte no repositório em vez de confiar nestes valores.

## Visão geral

Um **monólito modular em Next.js** (App Router, React 19, TypeScript) com
**PostgreSQL via Prisma**, mais **um serviço independente** para o WhatsApp
(`gateway/`, Node + Baileys + Fastify). Toda a regra de negócio vive dentro da
aplicação Next.js; o gateway é só o transporte da sessão de WhatsApp.

    ┌─────────────────────────── aplicação Next.js ───────────────────────────┐
    │  src/app        páginas (RSC) + rotas HTTP (route handlers)             │
    │  src/components interface                                              │
    │  src/lib/<dom>  regras de negócio, repositories, validações            │
    └──────────────────────────────┬─────────────────────────────────────────┘
                                   │ Prisma Client
                          ┌────────▼────────┐
                          │   PostgreSQL    │  schema + migrations em prisma/
                          └─────────────────┘
                                   ▲
                  webhooks         │
    ┌──────────────────┐   HTTP    │        ┌──────────────┐
    │ gateway/ (WPP)   │───────────┘        │ n8n, Meta,   │
    │ Baileys+Fastify  │                    │ Mercado Pago │
    └──────────────────┘                    └──────────────┘

## Camadas e pastas

### `src/app` — páginas e rotas HTTP

Duas responsabilidades no mesmo lugar, separadas por convenção:

- **Páginas.** `(panel)/dashboard/*` é o painel autenticado (26 páginas na
  observação:
  clientes, comercial, crm, propostas, contratos, financeiro, tarefas, jornada,
  atendimento, campanhas, planejamento, projetos, reuniões, tickets, usuários,
  configurações, entre outras). Fora do painel ficam as páginas públicas: site
  institucional, `proposta/[token]`, `contrato/[token]`, `cobranca/[token]`,
  `diagnostico`, `ferramentas`, `login`, `politicas`.
- **Rotas HTTP** em `api/`, agrupadas por fronteira de confiança:

  | Grupo | Quem chama | Autenticação |
  | --- | --- | --- |
  | `api/painel/*` | painel autenticado | `requireAuth` / `requireAdmin` |
  | `api/public/*` | cliente final, sem login | token de compartilhamento na URL |
  | `api/machine/*` | n8n aciona o núcleo comercial | `requireMachineAuth` |
  | `api/internal/*` | n8n devolve resultado de job | segredo de ingestão próprio |
  | `api/cron/*` | agendador externo | header `x-cron-secret` |
  | `api/webhooks/*`, `api/whatsapp-webhooks/*` | n8n e gateway | segredo por rota |
  | `api/pagamentos/webhook` | Mercado Pago | assinatura do provedor |

  Route handlers são finos: validam com Zod, chamam o repositório do domínio e
  encerram com `handleApiError`.

### `src/components` — interface

Componentes React organizados por área: `panel/<domínio>/` (interface do painel,
espelhando os domínios de `src/lib`), `public/`, `sections/`, `shared/`, `ui/`
(primitivos), `forms/`, `plataforma/`. Componentes de documento são reaproveitados
entre painel e página pública — `ProposalPreview` é o mesmo em `PropostaDetail`
(visão interna) e em `ProposalResponse` (visão do cliente).

### `src/lib/<domínio>` — regras, repositories e validações

O centro do sistema: na observação, cerca de 60 módulos, cada um responsável por
um domínio e seguindo o mesmo formato interno.

    src/lib/propostas/
      repository.ts    acesso ao banco + orquestração das regras
      types.ts         DTOs e tipos do domínio
      validation.ts    schemas Zod de entrada
      status.ts        máquina de estados (funções puras, client-safe)

Nem todo módulo tem os quatro arquivos, mas o padrão é esse. Regras puras
(cálculo, transição de estado, mapeamento) ficam separadas do `repository.ts`
justamente para serem testáveis sem banco e reutilizáveis no cliente.

Outras pastas de `src/`: `hooks/`, `types/`, `utils/`, `content/` (conteúdo
estático do site), `data/`, `features/`, `styles/`, `assets/`.

### `prisma` — schema e migrations

`schema.prisma` é a fonte única do modelo de dados. `migrations/` guarda as
migrations versionadas (26 na observação), aplicadas com `prisma migrate deploy`
(o CI faz isso contra um Postgres de serviço). Há seeds por domínio em
`prisma/seed*.ts`.

Convenções presentes em quase todos os models: `tenantId`, `space`, `deletedAt`
(soft delete), `createdAt`/`updatedAt`, e campos `Json` para snapshots
congelados (itens de proposta, retrato de cálculo, versões).

### `gateway` — serviço independente do WhatsApp

Processo separado, com seu próprio `package.json`, `Dockerfile`, testes e
sessões persistidas em volume. Usa `@whiskeysockets/baileys` sobre `fastify`.
Mantém a sessão do WhatsApp, e envia o que chega para a aplicação por webhook
(`api/whatsapp-webhooks/wa-sync`). A aplicação fala com ele por HTTP
(`WPP_GATEWAY_URL` + `WPP_GATEWAY_TOKEN`). Nenhuma regra de negócio mora aqui.

### `e2e`, `scripts` e `docs`

- **`e2e/`** — Playwright: `smoke`, `accessibility`, `performance`,
  `cookie-consent`, `site-package-form`.
- **`scripts/`** — utilitários de manutenção e build de templates, fora do
  runtime da aplicação (backfill, geração de anexos, `ship.sh`).
- **`docs/`** — documentação viva: `FEATURES.md`, planos de evolução,
  `architecture/`, e `n8n/` com o README das rotinas e os workflows em JSON.

## Tenant e space

Todo dado é escopado por **dois eixos simultâneos**, não um:

- **`tenantId`** — a instalação/organização. Resolvido por
  `getCurrentTenantId()`, que lê a sessão, cai para `TenantMembership` ativo e,
  por último, para `DEFAULT_TENANT_ID`. Webhooks não têm sessão: nesse caminho o
  tenant vem da conta de canal (`resolveTenantIdForChannelAccount`).
- **`space`** — o espaço de trabalho dentro do tenant. São quatro:
  `marketing`, `solar`, `myfamily`, `particular` (`src/lib/spaces/config.ts` é a
  fonte única). Cada espaço tem identidade visual, colunas de Kanban, segmentos
  e **flags de módulo** (`showClients`, `showCommercial`, `showCrm`,
  `showFinance`…) — é assim que o painel muda de cara sem `if` espalhado. O
  espaço ativo vem do cookie `lf_space` via `getActiveSpaceId()`.

Onde não há cookie nem sessão — rotas públicas, de máquina, crons e webhooks — o
espaço é passado explicitamente (`spaceOverride`), porque cair no padrão
gravaria o registro no espaço errado em silêncio.

## Autenticação e guards

NextAuth v5 (`src/auth.ts`, `src/auth.config.ts`), com `src/middleware.ts`
protegendo `/dashboard/:path*`. Há 2FA (`src/lib/2fa`) e dispositivos confiáveis
(`api/trust-device`).

Cada fronteira tem seu guard, e são estes:

| Helper | Onde | Falha |
| --- | --- | --- |
| `requireAuth()` | rotas do painel | `UnauthorizedError` → 401 |
| `requireAdmin()` | ações administrativas | `ForbiddenError` → 403 |
| `requireMachineAuth(req)` | `api/machine/*` | 401, ou 503 se o segredo não estiver configurado |

`requireMachineAuth` vive fora de `auth-guard.ts` de propósito: valida o header
`x-n8n-machine-secret` e não depende de `@/auth` nem de sessão.

## Tratamento de erro

`src/lib/api.ts` define as classes de erro do sistema — `NotFoundError` (404),
`UnauthorizedError` (401), `ForbiddenError` (403), `ConflictError` (409),
`BadRequestError` (400), `ServiceUnavailableError` (503) — e `handleApiError`,
que mapeia exceção conhecida (incluindo `ZodError` → 400 com as issues) para
resposta HTTP, e o resto para 500 com log. Todo route handler termina em
`catch (error) { return handleApiError(error); }`.

## Cron e jobs

As rotinas de `api/cron/*` (doze na observação) são todas POST protegidas por `x-cron-secret`
(`CRON_SECRET`; sem a variável, respondem 503 — desligado, não quebrado), e
todas iterando espaços explicitamente por não terem sessão:

`cobrancas`, `comercial-expiracao`, `contratos-renovacao`, `crm-inatividade`,
`distribuicao-socios`, `financeiro-recorrentes`, `lembretes-editorial`,
`notificacoes-email`, `precos-recalculo`, `retencao`, `tarefas-atividade`,
`wa-flows`.

O agendamento é externo (workflows do n8n em `docs/n8n/workflows/`). Publicação
em redes sociais usa um par assíncrono: a aplicação expõe claim/callback em
`api/internal/social-publications/*` e o n8n executa o job.

## Integrações externas

| Integração | Uso | Onde |
| --- | --- | --- |
| Mercado Pago | cobrança, checkout, webhook | `src/lib/pagamentos` |
| WhatsApp (gateway próprio) | sessão Baileys | `gateway/` + `src/lib/whatsapp` |
| WhatsApp Cloud API | canal oficial | `src/lib/whatsapp/channel` |
| n8n | automações, jobs, rotinas | `src/lib/n8n`, `api/machine`, `api/internal` |
| Meta Pixel + CAPI | tracking de conversão | `src/lib/tracking` |
| Google Analytics | analytics | `src/lib/tracking` |
| Postiz Cloud | provider opcional de publicação social | `src/lib/social-publications/postiz-*` |
| Anthropic (Claude) | geração de conteúdo e sugestões | `src/lib/ai` |
| SMTP / Nodemailer | e-mail transacional | `src/lib/email` |
| Cloudflare Turnstile | anti-bot em formulários públicos | `src/lib/turnstile.ts` |
| Google Places | enriquecimento de dados | prospect/diagnóstico |

Toda integração é acionada de forma que a falha dela não derrube a ação
principal: automação, e-mail e webhook são disparados em `try/catch` silencioso
e registrados na trilha.

## Domínios principais

| Domínio | Módulo | Papel |
| --- | --- | --- |
| **CRM** | `src/lib/crm` | funil de negócios (`Deal`) com pipelines e etapas configuráveis, Kanban com DnD, contatos, metas, catálogo |
| **Propostas** | `src/lib/propostas` | gerador de proposta com itens congelados, versionamento, link público, aceite auditado (IP/UA/versão), aprovação de margem |
| **Contratos** | `src/lib/contratos` | gerado a partir da proposta aceita: template + cláusulas por serviço, assinatura auditada, prazo, renovação, ativação de serviços e tarefas |
| **Financeiro** | `src/lib/financeiro` | contas a receber/pagar, recorrência, cobranças, distribuição de lucro, dashboard financeiro |
| **Tarefas/Jornada** | `src/lib/tarefas`, `src/lib/jornada` | Kanban de tarefas com SLA, dependências, checklists e apontamento de tempo; jornada de trabalho e relatórios |
| **WhatsApp** | `src/lib/whatsapp` | inbox multiatendimento, departamentos, respostas rápidas, fluxos, sincronização com o gateway |
| **Campanhas** | `src/lib/campanhas` | tráfego pago: orçamento, metas, diário, monitoramento e relatório |
| **Analytics** | `src/lib/analytics` | tráfego do site do cliente via Umami self-hosted isolado (provider desacoplado); aba Analytics dentro de Campanhas — ver `docs/architecture/umami-analytics.md` |
| **Calendário Editorial** | `src/lib/calendario-editorial`, `src/lib/planejamento-editorial`, `src/lib/social-publications` | planejamento de conteúdo, geração assistida, mídias e publicação agendada |
| **Pagamentos** | `src/lib/pagamentos` | gateway provider-agnóstico (hoje Mercado Pago): criação, webhook, cancelamento |
| **Tracking** | `src/lib/tracking` | Meta Pixel + Conversions API com hash, atribuição, eventos de compra do CRM |
| **Usuários** | `src/lib/usuarios`, `src/lib/auth`, `src/lib/2fa`, `src/lib/vinculos` | contas, papéis, permissões por espaço, 2FA, vínculos societários |
| **Projetos** | `src/lib/projetos` | Kanban de projetos com modelos, documentos e exportação (usado por espaços sem CRM) |

Domínios de apoio: `precifica` (motor de preço, custo/hora, margens, SLA),
`comercial` (serviços, combos, trilha de eventos, follow-up, expiração),
`clientes`, `onboarding`, `empresa`, `arquivos`, `documentos`, `acessos`,
`automacoes`, `tickets`, `reunioes`, `templates`, `cupons`, `prospect`,
`ferramentas`, `diagnostico`, `marca`, `seo`, `uploads`, `security`,
`rate-limit`.

Os domínios comerciais se encadeiam num fluxo único, registrado em trilha
(`logCommercialEvent`): **proposta → contrato → cobrança**, com o CRM à margem
recebendo o resultado. Nenhuma cobrança nasce antes do contrato assinado, e
proposta sem recorrência é avulsa (cobrança de 24h, sem contrato).

## Helpers estruturais

Usados em todo o sistema. Antes de escrever equivalente, use estes:

| Helper | Módulo | Para quê |
| --- | --- | --- |
| `getCurrentTenantId()` | `src/lib/tenant/context.ts` | resolve o tenant da requisição (sessão → membership → padrão) |
| `getActiveSpaceId()` | `src/lib/spaces/server.ts` | resolve o espaço ativo pelo cookie `lf_space` |
| `requireAuth()` | `src/lib/auth-guard.ts` | exige sessão; devolve o usuário |
| `requireAdmin()` | `src/lib/auth-guard.ts` | exige papel admin |
| `requireMachineAuth(req)` | `src/lib/machine-auth.ts` | valida o segredo das rotas de máquina |
| `handleApiError(error)` | `src/lib/api.ts` | converte exceção em resposta HTTP |

Complementares no mesmo nível: `prisma` (`src/lib/prisma.ts`, singleton do
client), `logCommercialEvent` (`src/lib/comercial/eventos.ts`, trilha do fluxo
comercial) e `src/lib/shared/` (utilitários de recorrência e datas).

## Testes

Três camadas, todas presentes (contagens da observação):

- **Unitários (Vitest)** — arquivos `*.test.ts(x)` ao lado do código que testam
  (74). Concentram-se na lógica pura: máquinas de estado, cálculo de preço,
  mapeamentos, hash de CAPI, filtros de chat.
- **Integração (Vitest + Postgres real)** — arquivos `*.integration.test.ts` (4),
  em `social-publications` (claim atômico, concorrência) e `whatsapp/departments`.
  Exigem banco de verdade; sem o Postgres no ar eles falham por conexão.
- **E2E (Playwright)** — specs em `e2e/` (5), incluindo acessibilidade (axe-core)
  e performance.

O `gateway/` tem sua própria suíte (5 arquivos na observação, `vitest.config.ts`
próprio).

A verificação completa roda pelo Makefile (`make check` / `make ship`); o CI da
`main` repete os mesmos passos com um Postgres de serviço.

---

**Princípio arquitetural: evoluir o monólito modular existente por mudanças incrementais e reutilização, evitando arquiteturas paralelas.**
