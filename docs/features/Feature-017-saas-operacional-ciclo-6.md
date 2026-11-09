# Feature-017 — SaaS operacional (Ciclo 6): direitos aplicados aos módulos do Flow

| Campo        | Valor                                                                                                    |
| ------------ | -------------------------------------------------------------------------------------------------------- |
| Status       | Planejada                                                                                                |
| Área         | Back_end (+ Front_End na 017.6) / database só a partir da 017.2, se D33 for aprovada                      |
| Branch       | `feat/feature-017-saas-operacional-ciclo-6` (uma por etapa quando preciso)                               |
| Criado em    | 2026-11-07                                                                                               |
| Responsável  | proprietário (pedido) / Opus (auditoria e plano) / Sonnet (execução da 017.1)                            |
| Relacionados | Feature-011 a 016, Bug-021, `docs/planning/saas-ecosystem/10`, `11`, `13`, `14`; decisões D2, D6, D18, D19, D21, D25–D32 |

## 1. Objetivo

Fazer o direito comercial calculado no Ciclo 5 (`loadEffectiveRights`) valer
nas operações reais do LeadForge Flow: quem não tem o módulo não opera, quem
está no teto não cresce, e quem perdeu o direito lê e exporta. Sem reconstruir
o billing, sem tocar a agência e sem apagar dado.

## 2. Escopo

- **Entra:**
  - correção do isolamento da conta de cadastro (Bug-021, pré-requisito);
  - motor central de autorização e cota;
  - plano de dados da organização SaaS (depende da D33);
  - aplicação por módulo, em modo sombra antes do bloqueio;
  - UX de cota e só leitura;
  - auditoria final.
- **Fica de fora:**
  - signup público ligado, pagamento real, preço ou plano publicado (D6);
  - trial de 7 dias e faturamento da agência;
  - exclusão no downgrade;
  - desconexão automática de WhatsApp;
  - ERP Jurídico e LegisPro;
  - WhatsApp multi-tenant no gateway (feature própria, depois da 017.5);
  - registro mensal de consumo de IA e automações (nasce só com pacote pago
    real).

## 3. Fluxo atual

### 3.1 Estado verificado (2026-11-07)

- PRs #519, #520, #521 e #522 estão mergeados. O CI da `main` passou nos
  quatro (`gh run list --branch main`). Os planos 013–016 ainda dizem "sem
  commit": a documentação está defasada, não o código.
- `SAAS_PUBLIC_SIGNUP` e `SAAS_BILLING_MODE` estão desligadas por padrão no
  código. O valor na VPS **não foi verificado**.
- A matriz INTERNAL_TEST (`Back_end/src/lib/saas-signup/internal-offer.ts`) só
  é usada em testes. Nenhum seed a grava.

### 3.2 Como o direito é calculado

- `loadEffectiveRights(db, scope, productKey, { now, usage, technicalFlags })`
  (`Back_end/src/lib/saas-catalog/repository.ts:507`) monta o direito a partir
  destas fontes:
  - vínculo `SaasOrganizationProduct`;
  - cobertura paga D32 (`loadCoverage`);
  - promoção;
  - pacote simulado ou assinatura real (`loadSubscriptionProjection`);
  - complementos (`loadContractedAddons`);
  - módulos legados de transição (`loadLegacyModules`).

  Em seguida chama o puro `resolveEffectiveRights`
  (`saas-catalog/resolve.ts:196`), que devolve, por módulo:
  - `access` (`operate` | `read_export`);
  - `write`, `limits`, `used`;
  - `overQuota`, `canCreate`, `canRead`, `canExport`, `killedByFlag`.
- Chamadores em produção: `getOrganizationAdminView` (`usage: {}`) e
  `rightsSummary` (`saas-billing/self-service.ts:282`, sem `usage`). **Nenhum
  contador real alimenta `used`, e nenhuma `technicalFlags` é passada.**

### 3.3 Organização, usuário e tenant

- O cadastro (`saas-signup/repository.ts:34`, `provision.ts`) cria `User`
  (`role: "colaborador"`, `spaces: []`), `SaasSignupDraft` e, na conclusão,
  `SaasOrganization` + `SaasProvision` + promoção. **Não cria `Tenant` nem
  `TenantMembership`.** `SaasOrganization` não é `Tenant` (schema, comentário
  do modelo).
- A organização do usuário sai de `organizationIdForUser`
  (`client-hub/access.ts:42`), pela chave da provisão. O Hub acrescenta o
  `ClientHubLink` (tenant, espaço e cliente da agência).
- Consequência: hoje o cliente SaaS **não tem onde guardar** negócio, tarefa
  ou arquivo próprio. Os módulos operacionais vivem em `tenantId` + `space` da
  agência.

### 3.4 Tenant, espaço e guards

- `getCurrentTenantId` (`lib/tenant/context.ts:11`) recusa a conta de cadastro
  sem vínculo (`signupSessionBlocksAgencyTenant`, l.21). A ordem de resolução é
  chave de API, depois membership, depois `getDefaultTenantId()` (`leadforge`).
- `getActiveSpaceId` (`lib/spaces/server.ts:74`) segue a ordem aba → cookie →
  primeiro permitido. Colaborador sem espaço cai em `marketing` (l.39). **Não
  conhece a conta de cadastro.**
- Na borda:
  - o `AuthGuard` global do Nest (`platform/auth.guard.ts`) só chama
    `requireAuth`;
  - `requireAdmin` não é escopado por tenant;
  - o middleware do Next só redireciona `/dashboard*`.
- São 68 arquivos de `Back_end/src/lib` com `const TENANT_ID = "leadforge"`,
  que filtram só por espaço (ver Bug-021).

## 4. O que já existe e será reutilizado

| Necessidade | Existente encontrado | Decisão |
| ----------- | -------------------- | ------- |
| Direito efetivo | `loadEffectiveRights`, `resolveEffectiveRights`, `moduleByKey` | **Usar.** Não alterar `resolve.ts`; a checagem por métrica fica no motor novo |
| Escopo autorizado da organização | `AuthorizedOrganizationScope` (`saas-catalog/scope.ts`) | **Usar** |
| Organização do usuário | `organizationIdForUser`, `resolveHolder` | **Usar** no lado do cliente |
| Isolamento da conta de cadastro | `signupSessionBlocksAgencyTenant` (`saas-signup/isolation.ts`) | **Estender**: memorizar por requisição e chamar no guard Nest e no espaço (Bug-021) |
| Transação e trava | `saasTransaction` (`saas-billing/transaction.ts`), `lockIntent`/`lockSubscription` (`saas-billing/locks.ts`), advisory lock de `assertNotLastAdmin` (`usuarios/repository.ts:186`) | **Usar** o padrão em `withQuota` |
| Kill switch técnico | `TechnicalModuleFlag` (`block_create`, `emergency`) já no resolvedor | **Usar**; fonte das flags fica para a 017.7 |
| Capacidade com trilha de negação | `requireFinance` / `FinanceAccessGrant` (`financeiro/authz.ts`) | Referência de forma; **não serve** como motor (capacidade por usuário, não por organização) |
| Entitlement de add-on da agência | `hasActiveFeatureEntitlement` (`external-addons/entitlements.ts:224`) | **Não serve**: liga add-on a `Client` da agência, não a organização SaaS |
| Política de IA | `getTenantAiPolicy` (`ai/policy.ts`) | **Estender** na 017.4 (wrapper único). `aiMonthlyLimitCents` **não serve** como teto de plano: é editável pelo dono do tenant e nunca é aplicado |
| Formato de erro | `toHttpErrorResponse`/`handleApiError` (`lib/api.ts`), classes em `api-errors.ts` | **Estender** com erro de plano com `code` (403 sem direito, 409 no teto, doc 13) |
| Contagens | `deal.count` (`crm/repository.ts:495`), `user.count` de `assertNotLastAdmin` (`usuarios/repository.ts:201`), `client.count`, `task.count` | **Usar** ao vivo; sem tabela de contador |

## 5. Arquitetura escolhida

### 5.1 Cinco perguntas, cinco lugares

| Pergunta | Peça | Resultado |
| -------- | ---- | --------- |
| Escopo: de quem é este tenant? | `resolveSaasTenantScope(tenantId)` | `{ kind: "agency" }` ou `{ kind: "saas", scope }`. Tenant sem vínculo com organização = agência = isento, **sem consultar direito** |
| Permissão de módulo e operação | `authorize(rights, { module, op })`, pura | `allow`, `deny_module` (403), `read_only` (403 em escrita), `killed` |
| Limite de consumo | `checkQuota(rights, { module, metric, delta })`, pura, **por métrica** | `allow` ou `at_limit` (409 `PLAN_LIMIT`) |
| Leitura e exportação | `access === "read_export"` (D2, já no resolvedor) | leitura e export passam; criar e editar recusam (D34) |
| Cota concorrente | `withQuota(tx, tenantId, metric, fn)` | `pg_advisory_xact_lock(hashtext('quota:'‖tenant‖':'‖metric))`, depois contagem, depois `fn`, tudo na mesma transação |

### 5.2 Comparação das três formas

| Forma | Cobre | Não cobre | Uso aqui |
| ----- | ----- | --------- | -------- |
| Middleware/guard Nest compartilhado (decorator `@SaasModule('flow.crm', 'create')`) | escopo e módulo ligado/desligado por rota HTTP; nega por padrão rota não marcada para tenant SaaS | cron, webhook, gravação direta; corrida | borda: escopo + módulo |
| Guarda na função central do serviço | todos os chamadores daquele caminho, inclusive cron e webhook | desvios que gravam direto no Prisma | cota de estoque nas funções centrais |
| Autorização dentro da transação | corrida (duplo clique, duas abas, replay) | — | sempre que a operação aumenta consumo |

**Escolha: em camadas.**
- A borda decide escopo e módulo.
- A função central decide a cota dentro da transação.
- A agência sai antes de tudo.
- Tudo começa em **modo sombra**: registra a decisão sem dado pessoal e não
  bloqueia (roadmap M4). O bloqueio só liga depois da D36 (M7).

### 5.3 Peças novas

- `Back_end/src/lib/saas-entitlements/` (`types.ts`, `authorize.ts`,
  `quota.ts`, `scope.ts`, `shadow.ts`). Não há equivalente: o resolvedor
  calcula o direito, mas ninguém o aplica.
- Uma classe de erro de plano em `api-errors.ts` (017.3).
- Nenhuma dependência nova. **Nenhuma migration até a 017.2.**

### 5.4 Alternativas descartadas

- **Alterar `atCap` em `resolve.ts`:** muda o direito de todo mundo e a tela
  administrativa. O motor checa por métrica sem mexer no resolvedor.
- **Tabela de contador agora:** as métricas de estoque são contadas ao vivo, e
  as de fluxo valem 0 em todo pacote sem pagamento real.
- **Usar `Tenant.aiMonthlyLimitCents` como teto:** o próprio cliente o edita.
- **Bloquear direto, sem sombra:** risco de 403 em produção antes de os
  contadores serem validados.

## 6. Regras de negócio

### 6.1 Matriz de permissões e cotas (INTERNAL_TEST)

| Métrica / módulo | Tipo | Operação que consome | Free | Promoção 90 d | Plus | Premium | Contagem |
| ---------------- | ---- | -------------------- | ---- | ------------- | ---- | ------- | -------- |
| `flow.crm` | módulo | ler e criar negócio, contato | sim | sim | sim | sim | — |
| `openDeals` (em `flow.crm`) | estoque | `createDeal`, reabrir negócio | 10 | 200 | 200 | 1.000 | `deal.count` aberto, `deletedAt: null` |
| `users` (em `flow.crm`) | estoque | `createUser`, reativar | 1 | 3 | 3 | 10 | membership ativo, humano (D35) |
| `storageMb` (em `flow.crm`) | estoque | `saveUpload` | 100 | 2.048 | 2.048 | 10.240 | `SUM(size)` |
| `flow.projetos` | módulo | criar projeto e tarefa | `task` | `task`, `stage`, `delivery` | idem | idem | sem teto |
| `flow.analytics` | módulo | ler relatórios | `summary` | `funnel` | `funnel` | `cohort` | — |
| `flow.whatsapp` / `whatsappConnections` | estoque | conectar | **não** | **não** | 1 | 3 | conexões ativas do tenant |
| `flow.automacao` / `automations` | fluxo mensal | disparo | **não** | **não** | 100/mês | 1.000/mês | registro mensal (futuro) |
| `aiCents` | fluxo mensal | chamada de IA | 0 | 0 | 0 | 0 | só complemento (D16) |
| `messages` | fluxo | envio WhatsApp | 0 | 0 | 0 | 0 | — |

### 6.2 Regras preservadas e novas

- **Ajuste obrigatório.** A matriz repete métricas de outros módulos com teto 0
  dentro de cada módulo. `atCap` (`resolve.ts:151`) testa todas, com `0 >= 0`,
  e por isso `canCreate` sai `false` em todo módulo do Free. O motor usa
  **só a métrica da operação**. A métrica com teto 0 nega aquela operação, e
  nenhuma outra.
- D2:
  - promoção vencida, pacote encerrado e módulo legado ficam em `read_export`;
  - `overQuota` impede criar e mantém o dado;
  - nada é apagado.
- `emergency` corta também a leitura. `block_create` corta só o crescimento.
- Agência (`leadforge`) e conta legada nunca consultam direito.
- O backend decide; a tela só esconde. O cliente nunca informa consumo.

## 7. Dados e migrations

- **017.0 e 017.1:** sem migration.
- **017.2:** uma migration aditiva para o vínculo organização→tenant (forma
  depende da D33: coluna única nula em `SaasOrganization` ou tabela de
  vínculo), com `down.sql`. Nenhum registro existente é alterado.
- Soft delete (`deletedAt`) e snapshots das versões comerciais são
  preservados. Contagens sempre com `deletedAt: null`.
- Nenhuma alteração em `Invoice`, `Payment`, trial ou tabelas `Saas*` de
  cobrança.

## 8. Segurança

- **Guard e tenant:**
  - o Bug-021 é pré-requisito;
  - rota não marcada é negada por padrão a tenant SaaS;
  - a organização sai do servidor (`AuthorizedOrganizationScope`), nunca do
    corpo.
- **Espaço:** o tenant SaaS tem espaço próprio definido na 017.2. Fluxo
  público, cron e webhook passam `spaceOverride` explícito.
- **Zod:** entrada das rotas novas no `validation.ts` do módulo.
- **Logs:** o log de sombra registra tenant, módulo, métrica, decisão e
  contagem. Nunca nome, e-mail, telefone ou payload.
- **Idempotência e concorrência:** cota em transação com advisory lock;
  reaplicar a mesma operação não consome duas vezes (o teste da 017.1 prova
  isso).
- **Bypass conhecidos** (seção 11.2):
  - cada função central cobre os caminhos que passam por ela;
  - os desvios diretos ao Prisma servem à agência e a fluxos públicos com
    tenant fixo `leadforge`, isentos;
  - a 017.7 varre se algum alcança tenant SaaS.
- **Dinheiro:** não se aplica (nenhuma cobrança nova).

## 8.1 UX/UI e performance

- **UX (017.6):**
  - cota com número e barra;
  - exportação disponível acima do teto;
  - estados sem direito comercial, só leitura, carregando, vazio e erro.
- Componentes: `PanelPage`, `Card`, `Badge`, `Button`.
- **Performance:**
  - o direito é carregado uma vez por requisição e só para tenant SaaS;
  - as contagens usam índices existentes (`[tenantId, space, stage,
    position]` em `Deal`).

## 9. Etapas de entrega

A ordem pedida (6.1–6.6) foi ajustada. O isolamento e o plano de dados vêm
antes da cota.

| Etapa | Objetivo | Depende de | Arquivos prováveis | Esforço | Risco | Critério de aceite |
| ----- | -------- | ---------- | ------------------ | ------- | ----- | ------------------ |
| 017.0 (Bug-021) | Conta de cadastro sem vínculo recebe 403 no `AuthGuard` global do Nest e em `getActiveSpaceId`/`getAllowedSpaceIds` | nada | `platform/auth.guard.ts`, `lib/spaces/server.ts`, `lib/saas-signup/isolation.ts`, `saas-signup/isolation.contract.integration.test.ts` | 1–2 dias | quebrar cadastro/Hub (são rotas Next, não passam pelo guard Nest) | 403 em acessos, clientes, projetos, dashboard, automacoes, cartoes; 200 em cadastro, 2FA, Hub e assinaturas; agência e conta legada inalteradas |
| 017.1 | Motor puro + `withQuota` + sombra, sem rota ligada | 017.0 | `lib/saas-entitlements/*` | 3–4 dias | divergir do resolvedor | matriz 6.1 inteira em unitário; duas transações concorrentes no teto, uma passa |
| 017.2 | **Pré-requisito: guard "vínculo com o tenant da agência" (Bug-021, 6.2).** D33 + vínculo organização→tenant na provisão; módulos do Free (CRM, clientes, projetos, tarefas, analytics) trocam `TENANT_ID` fixo pelo contexto | D33 | migration aditiva, `saas-catalog/repository.ts`, `lib/clientes`, `lib/dashboard/kpis.ts`, `lib/projetos`, `lib/tarefas/papeis.ts`, `listTeam`, `userHasSpaceAccess` | 2–3 semanas | regressão da agência ao trocar o tenant fixo | A×B por rota do Free sem vazamento; suítes da agência iguais |
| 017.3 | CRM e usuários: `openDeals` em `createDeal`, `users` em `createUser`, decorator de módulo; sombra e depois bloqueio | 017.1, 017.2, D35, D36 | `crm/repository.ts`, `usuarios/repository.ts`, controllers do CRM, `api-errors.ts` | 1 semana | 403 indevido | 11º negócio aberto no Free → 409; corrida no teto → só um passa; agência sem consulta de direito |
| 017.4 | Projetos, arquivos e IA: `storageMb` em `saveUpload` (com `tenantId`); IA negada a tenant SaaS por wrapper único em `ai/policy.ts`, incluindo `crm/:id/sugestao` | 017.3 | `uploads/storage.ts`, `ai/policy.ts`, chamadores de IA | 1 semana | escritor de arquivo fora do `saveUpload` | upload acima de 100 MB no Free → 409; IA → 403 para SaaS; agência inalterada |
| 017.5 | WhatsApp e automações negados por padrão a tenant SaaS | 017.1 | guard do WhatsApp, `automacoes/repository.ts` | 2–3 dias | desconectar sessão existente | conectar e disparar → 403 para SaaS; nenhuma sessão desconectada; agência inalterada |
| 017.6 | UX do cliente | 017.3 | painel do cliente | 1 semana | estado sem tratamento | visto no navegador em 360 e 1280 px, claro e escuro |
| 017.7 | Auditoria e portão: varredura rota × direito, A×B, regressão da agência, `make check` | todas | testes de contrato | 2–3 dias | — | nenhuma rota alcançável por tenant SaaS sem marcação; CI verde |

## 10. Validação

- **Unitários (Vitest, ao lado do arquivo):**
  - matriz 6.1 por pacote, promoção vigente e vencida, pacote encerrado (D2);
  - `emergency` e `block_create`;
  - métrica 0 de outro módulo não bloqueia.
- **Integração (Postgres `leadforge_test`):**
  - sessão de cadastro × todas as rotas do painel (017.0);
  - A×B (017.2);
  - corrida no teto com `Promise.all`, também com `connection_limit=3`;
  - cron e webhook pela função central.
- **Regressão da agência:**
  - espião garante que o tenant `leadforge` nunca chama
    `loadEffectiveRights`;
  - suítes de CRM, usuários, tarefas, planejamentos, WhatsApp e automações
    inalteradas;
  - contagem de `Invoice`/`Payment`/`Tenant` antes e depois, como na 015;
  - trial de 7 dias intocado.
- **Portão:** testes focados por etapa; `make check` uma vez antes de cada
  commit (`docs/politica-de-validacao.md`).

## 11. Riscos e pontos em aberto

### 11.1 Falhas de isolamento encontradas

| # | Gravidade | Onde | Risco | Alteração mínima | Etapa |
| - | --------- | ---- | ----- | ---------------- | ----- |
| 1 | S1 | Bug-021: repositórios com `TENANT_ID` fixo + `getActiveSpaceId` | sessão de cadastro lê e grava dados da agência (inclui o cofre de acessos) | 403 no guard Nest e no espaço | 017.0 |
| 2 | P1 | `listTeam` (`usuarios/repository.ts:90`, `GET /api/painel/equipe`) | lista usuários de todos os tenants | filtrar membership do tenant | 017.2 |
| 3 | P1 | `userHasSpaceAccess` (`tarefas/repository.ts:844`) | responsável de outro tenant aceito | conferir membership | 017.2 |
| 4 | P1 | `createClientHubInvite` (`client-hub/invite.ts:35`) | cliente buscado só por id; `requireAdmin` sem tenant | filtrar pelo tenant de quem convida | 017.2 |
| 5 | P1 | WhatsApp: `assertAccountAccess` (`whatsapp/guard.ts:34`) só espaço; `ChannelAccount` única por slug; upsert do wa-sync troca `tenantId` (`channels/sync.ts:36`) | sessão compartilhada entre tenants | negar a tenant SaaS (017.5); multi-tenant do gateway em feature própria | 017.5 |
| 6 | P2 | `/api/automacoes/callback` | aceita qualquer `automationId` | conferir tenant da automação | 017.5 |
| 7 | P2 | segredos de wa-sync, flow, n8n, machine e cron comparados com `!==` | comparação não constante | `timingSafeEqual`, como no Telegram | fora deste ciclo (registrar SEC) |
| 8 | P2 | chaves de API (`api-keys.ts:130`), scraping (`prospect/scrape/repository.ts:205`), créditos do bio | conta e insere sem trava | `withQuota` quando a etapa tocar | oportunista |
| 9 | P2 | `aiMonthlyLimitCents` | nunca aplicado e editável pelo cliente | não usar como teto de plano | 017.4 |

Itens 2 a 8 só viram vazamento com um segundo tenant real. Ficam registrados e
entram na etapa que tocar cada módulo, sem refatorar fora do escopo.

### 11.2 Inventário operacional

Legenda: `T+E` = `tenantId` e `space` do contexto; `E/fixo` = só espaço, tenant
`leadforge` fixo.

**CRM (Nest, `Back_end/src/crm`)**

| Rota | Função | Op. | Escopo | Guard | Limite hoje |
| ---- | ------ | --- | ------ | ----- | ----------- |
| `GET/POST /api/painel/crm` | `getBoard` / **`createDeal`** (`lib/crm/repository.ts:331/478`) | ler/criar | T+E | requireAuth | nenhum |
| `GET/PATCH/DELETE /api/painel/crm/:id`, `mover`, `perder` | `getDeal`, `updateDeal`, `softDeleteDeal`, `moveDeal`, `markDealLostWithReason` | ler/editar/excluir (soft) | T+E | requireAuth | — |
| `…/:id/sugestao` | `suggestNextAction` (Ollama) | IA | T+E | requireAuth | **sem política de IA** |
| pipelines e etapas (`crm-pipelines.controller.ts`) | `createPipeline`, `createStage`, `deleteStage` (**delete físico**) | CRUD | T+E | requireTenantAdmin | etapa com negócio não sai |
| contatos (`crm-contatos.controller.ts`) | `createCrmContact` + `findOrCreateContactIdentity` | CRUD | T+E | requireAuth | — |
| clientes (`clientes.controller.ts`) | `createClient` (`clientes/repository.ts:178`), `importClients` | CRUD/import | **E/fixo** | requireAuth | 2 MB por arquivo |
| prospect import | `importScrapeCompaniesToCrm` → `createDeal` | criar em lote | T+E | requireAuth | nenhum |

Desvios que criam negócio sem `createDeal`: `onboarding/repository.ts:110`,
`crm/start-acquisition.ts:236`, `bio-instagram/repository.ts:165`, e as rotas
públicas `leads`, `diagnostico` e `email/send`. Todos gravam no `leadforge`
fixo. Há ainda `POST /api/machine/propostas` (máquina, tenant padrão) e o
webhook de pagamento (`markDealWon`, busca só por id).

**Usuários (Next, `Front_End/src/app/api/painel/usuarios`)**

| Rota | Função | Escopo | Guard | Limite hoje |
| ---- | ------ | ------ | ----- | ----------- |
| `GET/POST /api/painel/usuarios` | `listUsers`, **`createUser`** (`usuarios/repository.ts:124`, user + membership na mesma transação) | tenant comprovado | requireAdminScope / requireOwnerScope | sem teto de assentos |
| `PATCH/DELETE …/[id]` | `updateUser`, `deleteUser` (**delete físico**) | idem | requireOwnerScope | último admin protegido por advisory lock |
| `…/[id]/chaves-api` | `createAgentApiKey` | tenant | requireOwnerScope | 5 por agente, sem trava |
| `GET /api/painel/equipe` (Nest) | `listTeam` | **sem tenant** | requireAuth | — |

**Projetos e tarefas (Nest)**

| Rota | Função | Escopo | Guard |
| ---- | ------ | ------ | ----- |
| `/api/painel/planejamentos` | **`createProjectPlan`** (`planejamentos/repository.ts:510`); desvio `endMeeting` (`reunioes/repository.ts:688`) | T+E | requireAdmin |
| `/api/painel/projetos` (solar legado) | `createProject` (`projetos/repository.ts:173`) | **E/fixo** | requireAuth, sem admin na escrita |
| `/api/painel/tarefas` | **`createTask`** (`tarefas/repository.ts:1259`); mais de 8 `task.create` diretos (recorrência, follow-up, tickets, template) | T+E | requireAuth |
| timers | `startTimerSession`, `stopTimerSession`; o cron de auto-pausa varre todos os tenants | T+E | requireAuth |

**Relatórios**

- `/api/painel/dashboard` e `comercial-kpis` (`dashboard/kpis.ts`): **E/fixo**.
- `/api/painel/relatorios/*` (`resolveReportContext`): T+E, com export em PDF
  e envio por e-mail.
- Metas (`goals/*`): `requireTenantAdmin`.

**WhatsApp (Nest, `whatsapp-account.controller.ts`)**

- `connect`:263, `reset`:568, `logout`:445 e `config`:239 (admin) falam com o
  gateway (`gateway/src/server.ts`).
- `send`:579, `send-media`, `send-voice` e `forward` (sessão ou chave +
  `whatsappSpaces`).
- Inbox, departamentos, fluxos e respostas rápidas.
- Escopo: **slug global**.
- Entradas sem usuário:
  - `wa-sync` e `flow-message` (segredo com `!==`);
  - cron `wa-flows`;
  - auto-reply interno do gateway (`session.ts:1895`);
  - `resume()` ao reiniciar.

**Automações**

- `/api/painel/automacoes` (Next) → `createAutomation`
  (`automacoes/repository.ts:121`, **E/fixo**).
- `executar` → `triggerWebhook` (`n8n/client.ts:326`).
- `triggerAutomationsByType` é chamado por CRM, propostas, onboarding,
  campanhas, calendário, bio e `crm/idle-sweep`, e por três rotas públicas.
- Callback `/api/automacoes/callback` sem tenant.

**IA**

| Função | Política verificada |
| ------ | ------------------- |
| `generatePostText` | `enabled` |
| `generateEditorialPlanDraft` | `enabled` |
| `generateCombos` | `enabled` |
| `suggestNextAction` | nenhuma |
| `generateBios` (público) | só o switch global |

Não há registro de custo nem captura de `response.usage`.

**Arquivos**

- `saveUpload` (`uploads/storage.ts:40`) grava no volume `leadforge_uploads`,
  sem tenant.
- `createSpaceFile` (`arquivos/repository.ts:101`, **E/fixo**): 25 MB por
  arquivo, sem total.
- `size` exato em `SpaceFile`, `TicketAttachment`, `ClientDocument`,
  `OnboardingDocument` e `ContentPostMedia`. Logos, vídeos e case de cliente
  não têm tamanho.

### 11.3 Decisões do proprietário (D33 a D36 aprovadas em 2026-11-09)

- **D33 — plano de dados da organização SaaS. APROVADA.** Um `Tenant`
  isolado por organização, somente na 017.2.
  - Recomendado: um `Tenant` por organização, criado na provisão, com vínculo
    único, adaptando só os módulos do Free.
  - Alternativa: esperar a Fase 3 (D19); neste caso o ciclo para na 017.1.
- **D34 — o que o cliente faz em `read_export` e acima do teto. APROVADA**
  (leitura e exportação permanecem; só criar é bloqueado). Detalhe adotado:
  - excluir (soft) pode, para voltar abaixo do teto;
  - editar não pode em `read_export`;
  - editar pode em `operate` com `overQuota`.
- **D35 — quem conta em `users`. APROVADA:** humanos ativos, inclusive o
  titular, e convites pendentes reservam vagas; agente de IA e Master não
  contam.
- **D36 — modo sombra antes do bloqueio (M4→M7). APROVADA:** sombra em testes
  e homologação, sem prazo arbitrário; bloqueio só após aprovação de
  segurança e regressão.
- **D6** segue: só `internal_test`, sem preço publicado. D28–D31 não bloqueiam
  este ciclo.
- **Operacional:** confirmar na VPS que `SAAS_PUBLIC_SIGNUP` está ausente e
  que não há `SaasSignupDraft` (script read-only para o dono).

### 11.4 Prompt para o Sonnet (somente a 017.1, depois da 017.0)

> Execute a Feature-017, etapa 017.1, do plano
> `docs/features/Feature-017-saas-operacional-ciclo-6.md`. Leia antes
> `CLAUDE.md`, `.agents/skills/leadforge-engineering/SKILL.md`,
> `Back_end/src/lib/saas-catalog/{types,resolve,repository,scope}.ts`,
> `saas-signup/internal-offer.ts` e `saas-billing/locks.ts`.
> Crie `Back_end/src/lib/saas-entitlements/` (`types`, `authorize`, `quota`,
> `scope`, `shadow`), em TypeScript puro, com:
> - `authorize` por módulo e operação;
> - `checkQuota` **por métrica** (a métrica 0 de outro módulo não bloqueia);
> - `resolveSaasTenantScope`, que hoje devolve sempre `agency`;
> - `withQuota(tx, tenantId, metric, fn)` com `pg_advisory_xact_lock` e
>   contagem na mesma transação;
> - log de sombra sem dado pessoal.
>
> Não ligue a nenhuma rota, não crie migration e não altere `resolve.ts`, o
> trial, o billing nem módulos da agência. Escreva unitários cobrindo a matriz
> da seção 6.1 e um teste de integração no `leadforge_test` em que duas
> transações concorrentes no teto deixam só uma passar. Rode só os testes
> focados, tsc e lint. Sem commit e sem push. Atualize o "Andamento" deste
> plano.

## 13. Motor de direitos e cotas (017.1, modo sombra)

**API** (`Back_end/src/lib/saas-entitlements/`):

- `authorizeOperation(subject, request, { now, maxRightsAgeMs? })` devolve
  `{ outcome: "allow" | "deny" | "read_only", reason, audit }`. Nunca lança.
- `subject` é `{ kind: "agency" }` (isento, o direito não é lido) ou
  `{ kind: "saas", organizationId, rights, rightsAsOf }`, com `rights` vindo
  de `loadEffectiveRights`.
- `request` traz módulo, tipo (`read|export|create|update|delete`), métrica da
  operação (só em `create`), `delta` e consumo (`TrustedUsage`).
- `requestFor(chave)` monta o pedido a partir do registro `OPERATIONS` (matriz
  6.1). `trustedUsage()` marca o consumo medido pelo servidor; número vindo do
  navegador não tem a marca e vira `usage_invalid`.
- `checkQuota`, `countSeats` (D35) e `runShadow`/`toShadowRecord` (sombra).

**Regras:**

- Só a métrica da operação entra na conta. O motor não usa `canCreate` nem
  `overQuota` do resolvedor, que testam todas as métricas do módulo e, na
  matriz INTERNAL_TEST, ficam `false` até para criar um contato.
- Teto ausente, negativo, fracionário, `NaN` ou `Infinity` nunca vira
  "ilimitado": `quota_missing`/`quota_invalid`. Teto 0 = `metric_not_included`.
- `read_export` e módulo `write=false` devolvem `read_only` em criar e editar.
  Acima do teto: não cria, mas lê, exporta, edita e exclui (D34, recomendação).
- `emergency` nega tudo; `block_create` só nega crescimento.
- Direito de outra organização (`scope_mismatch`), calculado para o futuro
  (`rights_not_effective`) ou velho demais (`rights_stale`, padrão 5 min) é
  recusado. Pagamento pendente não gera direito: ele só nasce no resolvedor.

**Limitações do modo sombra:**

- A decisão isolada **não reserva cota**. Duas requisições simultâneas podem
  ler o mesmo consumo e passar. A gravação futura (017.3) tem de decidir e
  gravar na mesma transação, com lock consultivo por organização e métrica
  (`'quota:' || org || ':' || métrica`, na ordem de `saas-billing/locks.ts`) e
  contagem relida dentro do lock.
- Sem `sink` nada é emitido. Sem rota ligada; o teste `shadow-mode.test.ts`
  falha se algo fora da pasta importar o motor.
- Não verifica `features` do módulo (`pipeline`, `contact`...): o resolvedor
  não as expõe em `ResolvedModule`. Contato no Free fica liberado pelo módulo.
- D33 a D36 foram **aprovadas em 2026-11-09** (ver `11-decisoes-pendentes.md`). O motor segue o aprovado; edição e exclusão acima do teto, e a exclusão de agente de IA e Master da conta de `users`, seguem a recomendação original, que o texto aprovado não contradiz.

## 12. Andamento

| Data | Etapa | Entregue | PR | Observação |
| ---- | ----- | -------- | -- | ---------- |
| 2026-11-09 | Bug-021 I.1 | `lib/tenant/actor-tenancy.ts`: classificador `agency`/`tenant`/`denied`, sem ligação; 58 testes | — | Pré-requisito da 017.2. Branch `fix/bug-021-classificador-tenancy`, sem commit. Próxima: I.2 (ligação), após a consulta I.0 do dono |
| 2026-11-09 | Decisões | D33, D34, D35 e D36 aprovadas pelo proprietário | — | Registradas em `11-decisoes-pendentes.md` |
| 2026-11-09 | 017.1 | `lib/saas-entitlements/` (`types`, `quota`, `authorize`, `operations`, `shadow`): decisão pura `allow`/`deny`/`read_only` por operação e métrica, em modo sombra; 78 testes | — | Sem rota ligada, sem banco, sem migration. **Não** inclui `withQuota` com lock (é I/O); fica para a 017.3. Branch `feat/feature-017-1-motor-direitos`, sem commit. Ver seção 13 |
| 2026-11-09 | 017.0 — validação final | Gate `make check` exit 0; varredura estendida a `social-publications` e `email/send`; testes de tenant próprio, IDOR entre organizações, Master e colaborador | — | **Bloqueador da 017.2:** conta com tenant próprio alcança rotas de tenant fixo (Bug-021, seção 6.2). 017.1 em modo sombra não depende disso |
| 2026-11-07 | 017.0 (Bug-021) | `saas-signup/guard.ts`, guard Nest, espaço, `requireAgencyAuth` em 6 rotas Next; 12 testes de contrato | — | Na árvore, sem commit. Produção (flags e `SaasSignupDraft`) por confirmar pelo dono |
| 2026-11-07 | Auditoria e plano | Este documento, Bug-021, D33–D36 | — | Só documentação. Sem código de produção, sem migration, sem commit. Ollama não usado |
