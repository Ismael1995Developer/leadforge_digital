# Feature-017 — SaaS operacional (Ciclo 6): direitos aplicados aos módulos do Flow

| Campo        | Valor                                                                                                    |
| ------------ | -------------------------------------------------------------------------------------------------------- |
| Status       | 017.0 a 017.7 mergeadas na `main` (#543); fechamento do Ciclo 6 em PR (seções 15 a 17); publicação e `enforce` dependem do dono |
| Área         | Back_end + Front_End (017.6) / database: uma migration na 017.2 (D33 aprovada)                            |
| Branch       | uma por etapa: `fix/bug-021-i2-…`, `feat/feature-017-2-…` etc.                                            |
| Criado em    | 2026-11-07                                                                                               |
| Responsável  | proprietário (pedido) / Opus (auditoria, plano e revisão) / Sonnet (execução por etapa)                  |
| Relacionados | Feature-011 a 016, Bug-021, `docs/planning/saas-ecosystem/10`, `11`, `13`, `14`; decisões D2, D6, D18, D19, D21, D25–D42 |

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

### 3.1 Estado verificado

O estado atualizado (2026-11-09, com produção) está na seção 14.1. Registro de
2026-11-07:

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

017.0 e 017.1 estão entregues (ver "Andamento"). O roteiro das etapas
restantes foi refeito na auditoria de 2026-11-09 e está **só** na seção 14.7.
Resumo da ordem:

I.0 (dono) → I.2 → I.3 → 017.2 → 017.3 → 017.4 → 017.5 → 017.6 → 017.7.

A 017.5 pode correr em paralelo à 017.4. O shell e a tela de plano da 017.6
podem começar depois da 017.2.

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

### 11.4 Prompts para o Sonnet

O prompt da 017.1 foi executado (PR #524). Os prompts das etapas restantes
estão na seção 14.9.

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

## 14. Plano mestre de conclusão do Ciclo 6 (auditoria de 2026-11-09)

> **Atualização (2026-11-10):** estado, decisões técnicas da I.3, riscos,
> critérios de encerramento e o prompt executável da I.3 estão na **seção
> 14.12**. As seções 14.1 a 14.11 ficam como o retrato de 2026-11-09.

Base: `main` em `e4d244dc`, testes rodados nesta auditoria e produção sondada
de fora. **Comprovado** = visto no código, num teste executado ou numa resposta
HTTP. **Hipótese** = deduzido, e marcado como tal.

### 14.1 Diagnóstico do estado real

| Entrega | Implementada | Testada | Ligada a rota | Em produção | Disponível ao cliente |
| ------- | ------------ | ------- | ------------- | ----------- | --------------------- |
| Catálogo, consulta admin e resolvedor de direitos (011, 012, 015.6) | sim | sim | só na visão do Master | sim | não |
| Cadastro Free e verificação de e-mail (013, SEC-012) | sim | sim | sim, atrás de `SAAS_PUBLIC_SIGNUP` | sim | **não**: `/cadastro` responde 404 |
| Client Hub (014) | sim | sim | sim | sim | só por convite |
| Assinaturas (015) | sim | sim | rotas existem | sim | não: billing `off` em produção, sem tela e sem provedor real |
| Landing do Flow (016) | sim | sim | — | sim | sim (sem preço) |
| 017.0: conta sem vínculo recusada (Bug-021) | sim | sim | sim | sim | — |
| Bug-021 I.1: classificador `resolveActorTenancy` | sim | sim | **não** (teste estrutural impede) | sim, inerte | — |
| 017.1: motor de decisão (`saas-entitlements`) | sim | sim | **não** (teste estrutural impede) | sim, inerte | — |
| I.2, I.3 e 017.2 a 017.7 | não | — | — | — | — |

**Produção** (de fora, em 2026-11-09):

- O CD `main.yml` (run `42633341763`, `workflow_dispatch`, 14:18 UTC) terminou
  com sucesso no `headSha` `e4d244dc`. No Docker Hub, `:latest` = `:e4d244dc…`
  nas duas imagens.
- Rotas que não existiam em `a5d8a51b` respondem: `/leadforge-flow` 200,
  `/hub` 307, `/api/hub/projetos` 401, `/api/saas/assinaturas` 401.
- O `website` roda `migrate deploy` no boot e falha fechado. App no ar indica
  que as 16 migrations passaram (evidência indireta).
- `/cadastro` 404 é coerente com a flag desligada. O valor real não foi lido.
- **Não verificado** (exige a VPS): `SAAS_PUBLIC_SIGNUP`, `SAAS_BILLING_MODE`,
  linhas em `SaasSignupDraft`, `SaasOrganization` e `Tenant`. Tudo isso entra
  no script da I.0.

**Testes rodados nesta auditoria:**

- 124 unitários: motor, classificador e resolvedor.
- 31 de integração no `leadforge_test`: classificador e tenant próprio.
- O `it.fails` "rotas de tenant fixo recusam a conta com tenant próprio"
  **continua falhando como esperado**. O bloqueador da 017.2 segue aberto.

**Repositório:**

- `main` em `e4d244dc`, árvore limpa, nenhum PR aberto.
- A branch local `fix/bug-021-classificador-tenancy` já foi mergeada (#525).
- Os seis stashes não foram tocados.
- O índice `docs/features/README.md` está defasado para 011 e 012: diz "sem
  commit", mas o código está na `main` (#518).

### 14.2 O que falta para concluir

1. **I.2:** ligar o classificador com negação por padrão. **I.3:** criar o
   mecanismo de opt-in por rota. Sem os dois, nenhuma organização pode ganhar
   tenant.
2. **017.2:** tenant operacional por organização. Inclui:
   - a migration;
   - a provisão;
   - o classificador reconhecendo o vínculo;
   - o espaço.
3. **017.3:** adaptar e abrir CRM, contatos, funis e equipe. **017.4:**
   adaptar e abrir tarefas e arquivos. Os dois com cota em transação.
4. Fechar o vazamento por efeito colateral (achado 10) antes de abrir o CRM.
5. Provar que WhatsApp, automações e IA são negados a tenant SaaS (017.4 e
   017.5).
6. **017.6:** shell e telas do cliente, com um endpoint de plano e consumo
   que não dependa do billing.
7. **017.7:** fechamento. Inclui:
   - varredura rota × tenancy e cron × tenant;
   - `enforce` em homologação;
   - `make check`;
   - validação no navegador.

### 14.3 Achados novos desta auditoria (comprovados no código)

| #   | Gravidade    | Onde                                                                           | Achado | Etapa |
| --- | ------------ | ------------------------------------------------------------------------------ | ------ | ----- |
| 10  | S1 (latente) | `crm/repository.ts:248` → `automacoes/repository.ts:267`; `tracking/crmPurchase.ts:73` | `createDeal`, ganho e perda chamam `triggerAutomationsByType(space, …)`, que filtra `tenantId: "leadforge"` fixo e espaço. Um negócio de tenant SaaS no espaço `marketing` dispararia os webhooks n8n **da agência** com o título e o cliente do negócio. O ganho também chama `sendMetaPurchaseForWonDeal` (Meta da agência) | 017.3, antes do opt-in do CRM |
| 11  | S1 (latente) | `usuarios/validation.ts:45`, `usuarios/repository.ts` (`createUser`)            | O dono de qualquer tenant cria usuário com `role: "admin"` global. `requireAdmin` (23 arquivos) não é escopado por tenant, e `allowedSpacesFor` dá todos os espaços a admin | I.2 neutraliza (tenant não-agência é negado fora do opt-in). 017.3 proíbe `admin` em tenant SaaS |
| 12  | P1           | `Front_End/src/middleware.ts`, `auth.ts:244`                                    | O desvio de `/dashboard` usa a marca `saasSignup`, gravada no JWT no login. A conta que ganha tenant perde a marca e entra no shell da agência. Os dados continuam negados pelo backend depois da I.2 | I.2: o layout do painel decide no servidor |
| 13  | P1           | `saas-billing/self-service.ts:298`                                             | `getStatus` exige billing ligado (`assertEnabled`), e em produção ele é sempre `off`. "Meu plano" não pode usar essa rota | 017.6: endpoint próprio, só leitura |
| 14  | P2           | `Tenant.prospectScrapeEnabled` (schema)                                        | O campo nasce `true`. Um tenant SaaS criado com o padrão ganharia scraping | 017.2: a provisão grava `false` (`aiEnabled` já nasce `false`) |
| 15  | P2           | organização ↔ usuário (`organizationIdForUser`)                               | O vínculo existe só pela chave da provisão, ou seja, só para o titular. Um membro não tem como achar a organização | 017.2: organização pelo tenant |
| 16  | info         | `lib/usuarios`                                                                 | Não existe convite de membro do painel, só `ClientHubInvite`. Pela D35, "convites pendentes reservam vagas" hoje vale 0 | D39 |

Os itens 1 a 9 da seção 11.1 continuam válidos. O item 7 já está registrado
como SEC-007.

### 14.4 Matriz de módulos, APIs e interfaces

| Módulo | Existe hoje | Escopo atual | Ação mínima no ciclo | Etapa | Tela SaaS |
| ------ | ----------- | ------------ | -------------------- | ----- | --------- |
| CRM: negócios e funis | Nest `crm`, `crm-pipelines` | T+E | opt-in por handler; `openDeals` em `withQuota`; efeitos colaterais só para a agência; `:id/sugestao` fica fechado | 017.3 | `/flow/crm` |
| Contatos | Nest `crm-contatos` | T+E | opt-in; exige só o módulo | 017.3 | `/flow/contatos` |
| Clientes (empresas) | `clientes` | E/fixo | **fora do ciclo** (D40) | — | — |
| Equipe e usuários | Next `painel/usuarios` | tenant comprovado | opt-in; `users` pela D35; papel `colaborador` forçado; corrigir `listTeam` e `userHasSpaceAccess` (11.1 itens 2 e 3) | 017.3 | `/flow/equipe` |
| Tarefas | Nest `tarefas` | T+E, mais 8 `task.create` diretos | opt-in do CRUD; `projectName` como agrupamento de projeto | 017.4 | `/flow/tarefas` |
| Planejamentos e projeto solar | `planejamentos` (`requireAdmin`), `projetos` (E/fixo) | — | **nunca** para SaaS | — | — |
| Arquivos | `arquivos` + `saveUpload` | E/fixo; disco sem tenant | adaptar a T+E (`SpaceFile` já tem `tenantId` e índice); prefixo de disco por tenant; `storageMb` | 017.4 | `/flow/arquivos` |
| IA | `ai/*`, `crm/:id/sugestao` | política parcial | negar a tenant SaaS num wrapper único | 017.4 | aviso de complemento |
| WhatsApp | Nest `whatsapp-*`, gateway | slug global | só provar a negação | 017.5 | "Disponível no Plus" |
| Automações | Next `automacoes`, n8n | E/fixo | provar a negação; callback confere tenant | 017.5 | "Disponível no Plus" |
| Relatórios e dashboard | `relatorios` (T+E), `dashboard` (E/fixo) | — | **planejado**: não abrir | — | cartão "Em breve" |
| Plano e consumo | `loadEffectiveRights`, motor da 017.1 | — | `GET /api/flow/conta`, só leitura | 017.6 | `/flow`, `/flow/plano` |
| Perfil e segurança | `painel/conta/2fa/*`, `SegurancaCard` | conta | reutilizar | 017.6 | `/flow/configuracoes` |

Legenda: `T+E` = `tenantId` e `space` do contexto; `E/fixo` = só espaço, com
tenant `leadforge` fixo.

**Telas (017.6):**

- Todas usam `PanelPage`, `Card`, `Badge`, `Button`, `Skeleton`, `ProgressBar`
  e `DataTable`.
- Toda API passa por `requireTenantAuth`. A fonte dos dados é sempre o banco
  do tenant da sessão.
- Os componentes do CRM (`CRMBoard`, `DealForm`, `DealDetail`) importam
  propostas, precificação, WhatsApp e onboarding da agência. Eles são
  reaproveitados por **propriedade que desliga as ações da agência**, e não
  por cópia. Se o corte não couber, parar e escalar.

| Rota | Conteúdo | API | Permissão | Aceite |
| ---- | -------- | --- | --------- | ------ |
| `/flow` | nome da organização, pacote, 3 cartões de consumo reais (negócios abertos, usuários, armazenamento), atalhos | `GET /api/flow/conta` | membro | números iguais às contagens do banco; sem métrica inventada |
| `/flow/crm` | funil e negócios | rotas do CRM com opt-in | membro; criar exige `crm.deal.create` | 11º negócio no Free mostra o aviso de limite (409); exportação continua disponível |
| `/flow/contatos` | lista e cadastro | `crm-contatos` | membro | — |
| `/flow/tarefas` | quadro de tarefas | `tarefas` com opt-in | membro | — |
| `/flow/equipe` | membros e assentos usados/limite | `painel/usuarios` com opt-in | ver: membro; criar e remover: dono | no Free o botão "Adicionar" mostra o limite (titular = 1/1) |
| `/flow/arquivos` | arquivos e uso de armazenamento | `arquivos` com opt-in | membro | upload acima do teto recusado com mensagem |
| `/flow/plano` | pacote, fim da promoção, módulos (ativo, só leitura, indisponível, planejado), limites e uso; histórico de assinatura só com billing ligado | `GET /api/flow/conta` | membro (dono vê histórico) | **nenhum preço** (D6); billing `off` mostra "assinatura ainda não disponível" |
| `/flow/configuracoes` | perfil, 2FA, sessões | `painel/conta/2fa/*` | a própria conta | — |

Estados obrigatórios em todas as telas:

- carregando (`Skeleton`), vazio, erro e acesso negado (403);
- sem direito (módulo indisponível, sem preço) e só leitura (aviso fixo,
  criação desabilitada);
- teclado e foco visível; 360 e 1280 px; claro e escuro.

### 14.5 Bloqueadores e decisões pendentes

**Bloqueadores:**

- **B1. I.0, com o dono.** A consulta somente leitura da seção 14.7 roda na VPS
  antes da I.2. **Resolvido (2026-11-09):** relatório externo do dono, no
  Bug-021, seção 6.6.
- **B2.** I.2 e I.3 mergeadas antes de qualquer `TenantMembership` de
  organização SaaS. Um teste da 017.2 garante isso.
- **B3.** O achado 10 é corrigido antes do opt-in do CRM.
- **B4.** O modo `enforce` só liga depois da aprovação de segurança e
  regressão (D36).

**Decisões novas** (registradas em
`docs/planning/saas-ecosystem/11-decisoes-pendentes.md`):

| # | Decisão | Recomendação | Alternativa |
| - | ------- | ------------ | ----------- |
| D37 | Espaço do tenant SaaS | **Chave fixa `marketing` dentro do tenant próprio.** Fica numa constante explícita (`SAAS_SPACE`), nunca por omissão. O espaço é só partição; o isolamento vem do `tenantId` | Espaço novo `flow`. Exige `SpaceConfig` completo e exclusão em seletor, financeiro consolidado e Tickets |
| D38 | Conta sem vínculo e sem rascunho | Manter `allowLegacyByCreationDate = false`. Se a I.0 achar contas reais, criar o vínculo por migration de dados aprovada, não por data | Ligar a exceção por data |
| D39 | Convite de membro | Neste ciclo, sem convite: o dono cria a conta pela tela de equipe (`createUser`), com convites = 0 na conta de assentos. O convite com token fica para o próximo ciclo | Tabela de convite agora: +1 migration, +3 dias |
| D40 | Escopo mínimo do Free no ciclo | CRM (negócios, contatos, funis), tarefas, equipe e arquivos. Clientes (empresas) e relatórios ficam "planejado" | Seguir a lista da D33, com clientes e analytics: +1,5 semana |
| D41 | `features` por módulo (`task`/`stage`/`delivery`, `summary`/`funnel`/`cohort`) | Não aplicar neste ciclo nem anunciar na tela. O motor não as vê (seção 13) | Definir o mapeamento recurso → rota |
| D42 | Escritas acima do teto ainda não confirmadas por texto | Confirmar o que o motor já faz: editar em `operate` acima do teto pode; exclusão lógica em `read_export` pode; reabrir negócio consome `openDeals`; ganho ou perda libera vaga; no downgrade ninguém é desativado e só o novo membro é recusado | — |

**Status (2026-11-09):** D37, D39, D40, D41 e D42 **aprovadas** conforme a
recomendação da tabela. D38 **decidida** em 2026-11-09 conforme a recomendação
(`allowLegacyByCreationDate = false`), com o relatório externo da I.0 (Bug-021,
seção 6.6).

### 14.6 Arquitetura mínima para finalizar

```
requisição → autenticação (sessão ou chave, como hoje)
  → resolveActorTenancy (I.1, memorizado por requisição)
      agency → caminho atual, sem consultar direito
      tenant → só passa em rota marcada: @TenantScoped() (Nest) ou
               requireTenantAuth() (Next); a marca grava tenantOptIn no
               contexto; getCurrentTenantId → tenant próprio;
               getActiveSpaceId → SAAS_SPACE só com tenantOptIn, senão 403
      denied → 403, exceto rotas da própria conta (requireAccountAuth:
               cadastro, 2FA, Hub, assinaturas, trust-device)
  → handler → serviço central
      cresce consumo e é tenant SaaS → withQuota(tx): advisory lock por
      organização+métrica → loadEffectiveRights(tx) → contagem →
      authorizeOperation → grava  [SAAS_ENTITLEMENTS_MODE = shadow | enforce]
  → efeito colateral da agência (n8n, Meta, e-mail comercial) só se agency
```

**Peças:**

| Peça | Onde | Novo ou reuso |
| ---- | ---- | ------------- |
| Ligação do classificador | `platform/auth.guard.ts`, `lib/auth-guard.ts`, `lib/tenant/context.ts`, `lib/spaces/server.ts` | reuso de `resolveActorTenancy`; substitui `assertNotSignupAccount` nesses pontos |
| `requireAccountAuth` (só identidade) e `requireTenantAuth` (opt-in) | `lib/auth-guard.ts` | novos, junto dos guards existentes. `requireAuth` passa a negar `tenant` sem opt-in e `denied`; `requireAgencyAuth` vira sinônimo |
| `@TenantScoped()` | `platform/auth.guard.ts` | novo, mesmo padrão de `@Public()` |
| Organização ↔ tenant | `SaasOrganization.tenantId` + `ensureOrganizationTenant(tx, …)` em `saas-signup/provision.ts`; `organizationForTenant` | migration nova; o resto estende o existente |
| `withQuota` e modo | `lib/saas-entitlements/with-quota.ts`, `mode.ts` | novos, na pasta do motor |
| Erros de plano | `api-errors.ts`: `PlanLimitError` (409 `PLAN_LIMIT`) e `PlanAccessError` (403 `PLAN_MODULE` / `PLAN_READ_ONLY`) | extensão. A resposta segue `handleApiError` |
| Shell do cliente | `Front_End/src/app/(flow)/flow/*`, com layout que exige `tenant` no servidor | novo grupo de rotas; componentes reutilizados |
| Endpoint de plano | `GET /api/flow/conta` (Next) | novo, só leitura. Sem preço, sem id interno |

**Banco:** uma única migration, aditiva, com `down.sql`:
`SaasOrganization.tenantId String? @unique`, FK para `Tenant` com
`onDelete: Restrict`.

Justificativa:

- Um tenant por organização (D33). O `@unique` impede dois.
- `NULL` mantém válidas as organizações existentes, que recebem o tenant de
  forma preguiçosa e idempotente.
- `Restrict` impede apagar um tenant que tem organização.

**Não precisam de migration:**

- o tipo de tenant, derivado do vínculo;
- o contador, porque estoque é contado ao vivo e fluxo vale 0;
- os arquivos, porque `SpaceFile.tenantId` já existe.

Só a D39, na alternativa, acrescentaria uma tabela.

### 14.7 Roadmap detalhado

**I.0. Consulta da produção (dono, 30 min).** Só leitura. Devolve contagens,
sem dado pessoal. Espelha `classifyActorTenancy` com
`allowLegacyByCreationDate = false`. Revisada em 2026-11-09: master exige
`role = 'admin'`, agente de IA e chaves de API têm seção própria, e há a
âncora do tenant da agência. Validada no `leadforge_test` com os dados reais
do banco e com uma fixture sintética de todas as classes, revertida por
`ROLLBACK`.

```sql
-- docker exec -i -e PGOPTIONS='-c default_transaction_read_only=on' leadforge_postgres psql -U leadforge -d leadforge
BEGIN READ ONLY;

-- 1) Pessoas (sessão). resultado_i2 = o que a I.2 faria.
WITH m AS (
  SELECT u.id, u.active, u.kind::text AS kind, u.role::text AS role,
         u."isMasterAdmin" AS master,
         u."createdAt" < TIMESTAMPTZ '2026-07-29 21:00:00+00' AS pre_migration,
         EXISTS (SELECT 1 FROM "SaasSignupDraft" d WHERE d."userId" = u.id) AS draft,
         COUNT(tm.id) FILTER (WHERE tm.active AND t.active) AS ativos,
         COUNT(tm.id) FILTER (WHERE tm.active AND t.active AND t.id = 'leadforge') AS ativos_agencia,
         COUNT(tm.id) AS total
  FROM "User" u
  LEFT JOIN "TenantMembership" tm ON tm."userId" = u.id
  LEFT JOIN "Tenant" t ON t.id = tm."tenantId"
  GROUP BY u.id
), c AS (
  SELECT kind, role,
    CASE
      WHEN NOT active                                   THEN '9 inativo (ignorado)'
      WHEN kind <> 'HUMAN'                              THEN 'A agente de IA (so por chave)'
      WHEN master AND role = 'admin'                    THEN '0 master'
      WHEN total > 20                                   THEN '3 vinculos demais'
      WHEN ativos >= 2                                  THEN '3 dois ou mais vinculos ativos'
      WHEN ativos = 1 AND ativos_agencia = 1 AND draft  THEN '6 rascunho + vinculo agencia'
      WHEN ativos = 1 AND ativos_agencia = 1            THEN '1 agencia (ok)'
      WHEN ativos = 1                                   THEN '2 outro tenant'
      WHEN total > 0                                    THEN '4 so vinculo inativo'
      WHEN draft                                        THEN '5 rascunho sem vinculo'
      WHEN pre_migration                                THEN '7 sem vinculo, anterior a 2026-07-29'
      ELSE                                                   '8 sem vinculo, posterior'
    END AS classe
  FROM m
)
SELECT classe,
       CASE WHEN classe IN ('0 master','1 agencia (ok)') THEN 'agency'
            WHEN classe = '2 outro tenant' THEN 'tenant (403 nas rotas atuais)'
            WHEN classe LIKE '9%' OR classe LIKE 'A%' THEN '-'
            ELSE 'denied' END AS resultado_i2,
       kind AS tipo, role AS papel, COUNT(*) AS usuarios
FROM c GROUP BY 1, 2, 3, 4 ORDER BY 1, 3, 4;

-- 2) Chaves de API ativas (agente de IA): só passam se o vínculo vivo bater com o tenant da chave.
SELECT CASE
         WHEN NOT u.active OR u.kind::text <> 'AI'                       THEN 'denied (usuario inativo ou nao e IA)'
         WHEN NOT EXISTS (SELECT 1 FROM "TenantMembership" tm JOIN "Tenant" t ON t.id = tm."tenantId"
                           WHERE tm."userId" = k."userId" AND tm."tenantId" = k."tenantId"
                             AND tm.active AND t.active)                 THEN 'denied (sem vinculo vivo no tenant da chave)'
         WHEN k."tenantId" = 'leadforge'                                 THEN 'agency'
         ELSE 'tenant (403 nas rotas atuais)'
       END AS resultado_i2, COUNT(*) AS chaves
FROM "UserApiKey" k JOIN "User" u ON u.id = k."userId"
WHERE k."revokedAt" IS NULL AND (k."expiresAt" IS NULL OR k."expiresAt" > now())
GROUP BY 1 ORDER BY 1;

-- 3) Totais e a âncora do tenant da agência (agencia_ok deve ser 1).
SELECT (SELECT COUNT(*) FROM "Tenant") AS tenants,
       (SELECT COUNT(*) FROM "Tenant" WHERE active) AS tenants_ativos,
       (SELECT COUNT(*) FROM "Tenant" WHERE id = 'leadforge' AND active) AS agencia_ok,
       (SELECT COUNT(*) FROM "SaasOrganization") AS organizacoes,
       (SELECT COUNT(*) FROM "SaasSignupDraft") AS rascunhos,
       (SELECT COUNT(*) FROM "TenantMembership" WHERE active) AS vinculos_ativos,
       (SELECT COUNT(*) FROM "_prisma_migrations" WHERE finished_at IS NULL) AS migrations_pendentes;

-- 4) Usuários ativos com 2+ vínculos ativos, por combinação.
SELECT COUNT(*) FILTER (WHERE ag > 0) AS com_agencia_e_outro,
       COUNT(*) FILTER (WHERE ag = 0) AS so_outros
FROM (SELECT tm."userId", COUNT(*) AS n,
             COUNT(*) FILTER (WHERE t.id = 'leadforge') AS ag
      FROM "TenantMembership" tm JOIN "Tenant" t ON t.id = tm."tenantId"
      JOIN "User" u ON u.id = tm."userId"
      WHERE tm.active AND t.active AND u.active
      GROUP BY tm."userId" HAVING COUNT(*) >= 2) x;
ROLLBACK;
```

**Configuração (também só leitura).** As duas flags e o tenant padrão não são
segredo; mesmo assim o comando imprime só o estado, não o ambiente inteiro:

```sh
for c in frontcode leadforge_api; do
  for v in SAAS_PUBLIC_SIGNUP SAAS_BILLING_MODE DEFAULT_TENANT_ID; do
    docker exec "$c" printenv "$v" >/tmp/v 2>/dev/null && echo "$c $v=$(cat /tmp/v)" || echo "$c $v=<ausente>"
  done
done; rm -f /tmp/v
```

Leitura: cadastro só abre com `SAAS_PUBLIC_SIGNUP` igual a `1` ou `true`
(`saas-signup/access.ts`). `SAAS_BILLING_MODE` é sempre `off` com
`NODE_ENV=production`, qualquer que seja o valor (`saas-billing/mode.ts`).
`DEFAULT_TENANT_ID` ausente vale `leadforge`; em branco derruba o
classificador em `denied` (`config_error`); qualquer valor diferente de
`leadforge` invalida a consulta acima e exige trocar o literal dela.

**Como ler o resultado:**

- Viram `denied` na I.2: classes 3, 4, 5, 6, 7 e 8 (a 5 são as contas do
  cadastro ainda sem tenant; o esperado). A 2 vira 403 nas rotas atuais até a
  I.3 e a 017.2.
- Agente de IA por sessão é `denied`; por chave segue a seção 2.
- Zero nas classes 3, 4, 6, 7 e 8, e `agencia_ok` = 1: a I.2 segue. Qualquer
  valor acima de zero: o dono decide a D38 antes.

---

#### Pré-017.2 — I.2: ligar o classificador com negação por padrão

1. **Objetivo.** Apenas `agency` alcança as rotas atuais. `tenant` e `denied`
   recebem 403, exceto nas rotas da própria conta.
2. **Depende de.** I.0 e D38.
3. **Arquivos.**
   - `platform/auth.guard.ts`, `lib/auth-guard.ts`, `lib/tenant/context.ts`
     e `lib/spaces/server.ts`;
   - `Front_End/src/app/(panel)/layout.tsx`;
   - as rotas Next da própria conta (`auth/cadastro/*`, `hub/*`,
     `saas/assinaturas/*`, `painel/conta/2fa/*`, `trust-device`);
   - os testes de isolamento.
4. **Alterações.**
   - O `AuthGuard` troca `assertNotSignupAccount` por `resolveActorTenancy`.
   - `requireAuth` nega o que não é `agency`.
   - Nasce `requireAccountAuth`, só identidade, para as rotas da própria
     conta. `requireSessionAuth` passa a usá-la.
   - Com `denied`, `getCurrentTenantId` e `getActiveSpaceId` lançam 403. A
     queda para o tenant padrão sai.
   - O layout do painel redireciona quem não é `agency` (`/cadastro/painel`
     por ora).
   - Agente de IA por chave segue a regra do classificador.
   - O Telegram pessoal (`painel/conta/telegram`) fica `agency`: ele liga
     notificações da agência.
5. **Testes.**
   - O `it.fails` da 017.0 vira `it`.
   - A varredura Nest e Next roda com três atores: sem vínculo, tenant
     próprio e Hub.
   - Agência: admin, colaborador, Master e chave de agente.
   - Sessão expirada, revogada e adulterada → 401.
   - Usuário inativado no meio da sessão → 403 na chamada seguinte.
   - Suítes existentes que criam usuário sem vínculo ganham vínculo; nenhuma
     é pulada.
6. **Aceite.**
   - Varredura: 0 rota de agência atende `tenant` ou `denied`.
   - Cadastro, 2FA, Hub e assinaturas continuam respondendo.
   - Suítes da agência iguais.
   - `make check` verde.
7. **Riscos e rollback.**
   - Risco: trancar um usuário real da agência. A I.0 mitiga.
   - Rollback: reverter o commit. Não há migration.
8. **Esforço.** 4 dias.

#### Pré-017.2 — I.3: opt-in explícito e trava estrutural

1. **Objetivo.** Ter o mecanismo de liberação por rota, ainda sem nenhuma
   rota liberada.
2. **Depende de.** I.2.
3. **Arquivos.** `platform/auth.guard.ts`, `lib/auth-guard.ts`,
   `lib/auth/request-context` e um teste estrutural novo.
4. **Alterações.**
   - `@TenantScoped()` e `requireTenantAuth()` gravam `tenantOptIn` no
     contexto.
   - `getActiveSpaceId` devolve `SAAS_SPACE` (D37) só com `tenantOptIn`.
   - Um teste estrutural percorre os imports de cada rota marcada e falha se
     alcançar um arquivo com `TENANT_ID = "leadforge"`, `getDefaultTenantId`,
     `triggerAutomationsByType` ou `ai/*`. Mesmo padrão de
     `shadow-mode.test.ts`.
   - Uma lista versionada (snapshot) das rotas marcadas faz cada liberação
     aparecer na revisão.
5. **Testes.**
   - Uma rota de teste marcada atende `tenant` e não atende `denied`.
   - Rota não marcada → 403.
   - Para a agência, a marca é indiferente.
6. **Aceite.**
   - Snapshot vazio na `main`.
   - Trava estrutural verde.
7. **Riscos e rollback.**
   - Risco: um falso positivo da trava em import indireto. A trava aceita uma
     lista de exceção comentada.
   - Rollback: reverter.
8. **Esforço.** 2 dias.

#### 017.2 — Tenant operacional (D33)

1. **Objetivo.** Cada organização ganha um `Tenant` próprio e o titular vira
   `owner` dele, na mesma transação da provisão.
2. **Depende de.** I.2, I.3 e D37.
3. **Arquivos.**
   - `database/schema.prisma` e a migration nova;
   - `saas-signup/provision.ts`;
   - `saas-catalog/scope.ts` ou `client-hub/access.ts`
     (`organizationForTenant`);
   - `lib/tenant/actor-tenancy.ts`, que reconhece o vínculo.
4. **Alterações.**
   - A migration da seção 14.6.
   - `ensureOrganizationTenant(tx, org, titular)`, chamada dentro de
     `concludeInTransaction`, que já trava o `User` com `FOR UPDATE`. Ela cria
     o `Tenant` com:
     - slug `org-<cuid>`, nunca derivado do nome;
     - `aiEnabled` e `prospectScrapeEnabled` `false`;
     - `TenantMembership` com papel `owner`.
   - Se a organização já tem tenant, a função reaproveita. Um `P2002` faz
     reler.
   - Uma organização já provisionada recebe o tenant quando o titular repete
     o `POST /concluir`, que já é idempotente. Sem backfill em lote.
   - O classificador devolve `tenant` só quando o tenant é de uma
     organização. Sem isso: `denied` com o motivo `tenant_not_linked`.
5. **Testes.**
   - Provisão repetida, inclusive dupla em `Promise.all`, gera um tenant e
     um vínculo.
   - Uma falha no meio desfaz tudo.
   - A×B: cada titular só vê o próprio tenant.
   - O Hub continua funcionando com o vínculo novo.
   - Contagem de `Invoice`, `Payment` e `Tenant` da agência antes e depois.
   - A migration é aplicada em banco descartável e no `leadforge_test`.
6. **Aceite.**
   - Toda rota de agência devolve 403 ao titular provisionado (herdado da
     I.2).
   - Nenhum registro existente alterado.
7. **Riscos e rollback.**
   - Risco: um tenant órfão se a transação não envolver tudo. Por isso é uma
     transação só.
   - Rollback: `down.sql`, sem perda de dado da agência.
8. **Esforço.** 4 dias.

#### 017.3 — CRM e usuários

1. **Objetivo.** Organização SaaS opera negócios, contatos, funis e equipe no
   próprio tenant, com `openDeals` e `users` aplicados.
2. **Depende de.** 017.2, D35, D39, D42 e B3.
3. **Arquivos.**
   - `crm/*.controller.ts`, `lib/crm/repository.ts`,
     `lib/crm/pipelines/repository.ts` e `lib/automacoes/repository.ts`
     (`triggerAutomationsByType` recebe `tenantId`);
   - `lib/tracking/crmPurchase.ts`;
   - `lib/usuarios/{repository,validation}.ts`, as rotas
     `painel/usuarios` e `usuarios/repository.ts` (`listTeam`);
   - `tarefas/repository.ts:844`;
   - `lib/saas-entitlements/{with-quota,mode}.ts` e `api-errors.ts`.
4. **Alterações.**
   - `@TenantScoped()` nos handlers de leitura e escrita de negócio, contato
     e funil. `sugestao` e as ações de proposta e aquisição ficam de fora.
   - `createDeal` e reabrir: caminho SaaS com contagem e `deal.create` dentro
     de `withQuota`, e os efeitos colaterais depois do commit. O caminho da
     agência fica idêntico.
   - n8n, Meta e e-mail comercial só disparam para `agency`.
   - Ids de catálogo e cliente da agência são recusados no corpo de um
     negócio SaaS.
   - Usuários com `requireTenantAuth`. Em tenant SaaS:
     - `role` é sempre `colaborador`;
     - `kind = AI` e chave de API são recusados;
     - os espaços são `[SAAS_SPACE]`;
     - `users` é contado por `countSeats` (D35).
   - `listTeam` e `userHasSpaceAccess` filtram por membership.
   - `SAAS_ENTITLEMENTS_MODE` com `shadow` como padrão.
5. **Testes.**
   - O 11º negócio aberto no Free: em `shadow` grava e registra; em
     `enforce` devolve 409 `PLAN_LIMIT`.
   - Corrida no teto com `Promise.all` e `connection_limit=3`: só um passa.
   - Exportação e leitura acima do teto continuam.
   - `read_export` recusa criar e editar e aceita excluir.
   - IDOR A×B por id em `GET`, `PATCH` e `DELETE`.
   - Negócio SaaS não chama `triggerAutomationsByType` da agência (espião).
   - A agência nunca chama `loadEffectiveRights` (espião).
   - SaaS cria usuário `admin` → 400. Segundo usuário no Free → 409.
6. **Aceite.**
   - Tudo acima verde.
   - Snapshot do opt-in revisado.
   - Suítes do CRM e de usuários da agência iguais.
7. **Riscos e rollback.**
   - Risco: um efeito colateral esquecido. A trava estrutural da I.3 pega.
   - Rollback: tirar a marca do opt-in. A rota volta a 403.
8. **Esforço.** 8 dias.

#### 017.4 — Tarefas, arquivos e IA

1. **Objetivo.**
   - Tarefas e arquivos no tenant próprio, com `storageMb`.
   - IA negada a tenant SaaS.
2. **Depende de.** 017.3 e D41.
3. **Arquivos.**
   - `tarefas/*.controller.ts` e `lib/tarefas/repository.ts`;
   - `lib/arquivos/repository.ts` (`TENANT_ID` fixo → contexto),
     `lib/uploads/storage.ts` (subpasta `tenants/<id>/`) e a rota de
     download;
   - `lib/ai/policy.ts`.
4. **Alterações.**
   - Opt-in do CRUD de tarefas. Recorrência, follow-up e template herdam o
     `tenantId` da tarefa de origem; se algum não herdar, corrigir.
   - Upload SaaS em `withQuota` (`SUM(size)` com `deletedAt: null`).
   - O download confere tenant e espaço.
   - `assertAiAllowed(tenantId)`: agência segue a política atual; tenant
     SaaS → 403 (D16, `aiCents` = 0).
5. **Testes.**
   - Upload acima de 100 MB acumulados no Free → 409.
   - O arquivo de A não baixa por B (IDOR).
   - Nenhum arquivo fora da pasta do tenant.
   - IA → 403 para SaaS e inalterada para a agência.
   - Tarefa recorrente de A nasce em A.
6. **Aceite.** Verde, com a agência inalterada (arquivos, tarefas, IA).
7. **Riscos e rollback.**
   - Risco: um escritor de arquivo fora do `saveUpload`. Fica fora do opt-in.
   - Rollback: tirar o opt-in.
8. **Esforço.** 5 dias.

#### 017.5 — WhatsApp e automações

1. **Objetivo.** Provar e travar que tenant SaaS não conecta, não envia e não
   dispara.
2. **Depende de.** I.3. Pode correr em paralelo à 017.4.
3. **Arquivos.**
   - `whatsapp/*.controller.ts` (só testes);
   - `Front_End/src/app/api/automacoes/callback` (tenant da automação);
   - `lib/automacoes/repository.ts`.
4. **Alterações.**
   - Nenhum opt-in.
   - O callback confere se a automação existe no tenant esperado (11.1,
     item 6).
   - Nenhuma sessão é desconectada.
   - SEC-007 segue fora do ciclo.
5. **Testes.**
   - Varredura de todas as rotas de WhatsApp e automação com sessão SaaS e
     chave de API de tenant SaaS → 403.
   - Os callers de `triggerAutomationsByType` × tenant.
   - Callback com `automationId` de outro tenant → recusado.
6. **Aceite.** Verde. O gateway e as sessões da agência ficam intocados.
7. **Riscos e rollback.**
   - Risco: baixo; só testes e o callback.
   - Rollback: reverter.
8. **Esforço.** 2 dias.

#### 017.6 — Interfaces do cliente SaaS

1. **Objetivo.** As telas da seção 14.4, integradas aos dados reais.
2. **Depende de.**
   - 017.2, para o shell e `/flow/plano`;
   - 017.3, para CRM e equipe;
   - 017.4, para tarefas e arquivos.
3. **Arquivos.**
   - `Front_End/src/app/(flow)/flow/*` e `Front_End/src/app/api/flow/conta`;
   - uma propriedade de variante em `CRMBoard`, `DealForm` e `TarefasBoard`;
   - `components/panel/shared/PlanNotice` (aviso de limite, só leitura e
     indisponível), que nasce na segunda tela que precisar dele;
   - o layout do painel e `/cadastro/painel`, que passam a redirecionar o
     `tenant` para `/flow`.
4. **Alterações.**
   - `GET /api/flow/conta` devolve, por módulo, `access`, `limits` e o uso
     medido no servidor, mais o fim da promoção.
   - Sem preço, sem id interno e sem dado de outro membro além do nome.
5. **Testes.**
   - Componentes, com estados vazio, erro, 403, só leitura e limite.
   - Contrato do endpoint A×B.
   - Navegador em 360 e 1280 px, claro e escuro, só teclado.
   - Roteiro de homologação autenticada (`homologacao-autenticada-roteiro`).
6. **Aceite.**
   - Cada tela visto funcionando no navegador, com print.
   - Nenhum número fictício.
   - Lighthouse de acessibilidade ≥ 90 nas telas novas.
7. **Riscos e rollback.**
   - Risco: o corte dos componentes do CRM vazar uma ação da agência. Teste
     de renderização da variante.
   - Rollback: a rota do shell volta a redirecionar para `/cadastro/painel`.
8. **Esforço.** 10 dias.

#### 017.7 — Auditoria final e portão

1. **Objetivo.** Encerrar o ciclo com evidência.
2. **Depende de.** Todas as etapas anteriores e D36.
3. **Arquivos.** Testes de contrato e o relatório neste plano.
4. **Alterações.**
   - Varredura automática de todas as rotas Nest e Next × {agência, SaaS A,
     SaaS B, sem vínculo, Hub}.
   - Matriz cron × tenant: os jobs de tenant fixo ignoram o SaaS; os que
     varrem todos os tenants escrevem no tenant de origem.
   - `enforce` em homologação.
   - Revisão de segurança (`padrao-de-seguranca.md`).
   - `make check`.
5. **Testes.** A matriz da seção 14.8 inteira, mais a suíte completa do
   `make check`.
6. **Aceite.**
   - 0 rota alcançável sem marca.
   - A×B sem vazamento.
   - Sombra sem falso positivo no tenant de teste.
   - `make check` verde e CI da `main` verde.
   - Telas vistas no navegador.
7. **Riscos e rollback.** Se a sombra mostrar falso positivo, `enforce` não
   liga.
8. **Esforço.** 4 dias.

### 14.8 Matriz de testes e validação final

| Dimensão | Casos | Etapa |
| -------- | ----- | ----- |
| Atores | agência (admin, colaborador, Master, chave de agente) × SaaS A × SaaS B × sem vínculo × Hub, em toda rota | I.2, 017.7 |
| Pacotes | Free, promoção vigente e vencida, Plus, Premium, complemento, pacote encerrado (D2), `emergency`, `block_create` | 017.1 (feito), 017.3 |
| Sessão | expirada, revogada, adulterada, usuário inativado, papel trocado no banco, chave revogada | I.2 |
| IDOR | `GET`/`PATCH`/`DELETE` por id de A com sessão de B, em negócio, contato, funil, tarefa, arquivo e usuário | 017.3, 017.4 |
| Cota e concorrência | teto exato, teto + 1, `Promise.all` com `connection_limit=3`, replay da mesma operação | 017.3, 017.4 |
| Ciclo de vida | upgrade (vale no próximo período, D32), downgrade com excesso (nada apagado), fim da promoção, suspensão | 017.3 |
| Assíncrono | crons da seção 14.7 (017.7), callback de automação, `wa-sync` e `flow-message` (negados a SaaS) | 017.5, 017.7 |
| Arquivos | pasta por tenant, download cruzado, soma do armazenamento | 017.4 |
| Interface | estados, 360 e 1280 px, claro e escuro, teclado, leitor de tela nos avisos | 017.6 |
| Regressão da agência | suítes inteiras de CRM, usuários, tarefas, planejamentos, WhatsApp, automações e faturamento; contagens de `Invoice`/`Payment`/`Tenant`; trial de 7 dias | todas |
| Desempenho | uma consulta de tenancy por requisição (memorizada); direito carregado só para tenant SaaS | I.2, 017.3 |

**Encerramento do ciclo:**

- `make check` verde e CI verde;
- interfaces vistas no navegador;
- varredura com 0 exceção;
- D36 aprovada por escrito;
- nenhum signup público nem pagamento real ligado.

### 14.9 Prompts para o Sonnet

Base comum de todos os prompts (cole antes de cada um):

> Leia `CLAUDE.md`, `.agents/skills/leadforge-engineering/SKILL.md`,
> `cybersecurity/padrao-de-seguranca.md` e a seção 14 de
> `docs/features/Feature-017-saas-operacional-ciclo-6.md`.
> Proibido:
> - ligar `SAAS_PUBLIC_SIGNUP` ou pagamento real;
> - tocar faturamento, trial, gateway WhatsApp, Hub, Master, ERP Jurídico,
>   LegisPro ou website;
> - migration fora da etapa que a prevê;
> - commit, push ou PR.
>
> Integração só com `.env.prospect.test.local` carregado. Rode testes
> focados, tsc e lint. Se a mudança exigir refatorar autenticação além do
> descrito, pare e escale ao Opus. Ao terminar, atualize o "Andamento".

- **I.2.** Execute a etapa I.2 da seção 14.7: ligue `resolveActorTenancy` no
  `AuthGuard`, em `requireAuth`, `getCurrentTenantId`, `getActiveSpaceId`,
  `getAllowedSpaceIds` e no layout do painel. Só `agency` passa. Crie
  `requireAccountAuth` para as rotas da própria conta listadas. Troque o
  `it.fails` por `it`, estenda a varredura para três atores e ajuste as suítes
  que criam usuário sem vínculo. Antes, confirme que o resultado da I.0 e a
  D38 estão registrados no plano; se não estiverem, pare.
- **I.3.** _(Substituído pelo prompt detalhado da seção 14.12.)_ Execute a etapa I.3: crie `@TenantScoped()` e `requireTenantAuth()`,
  que gravam `tenantOptIn` no contexto, e `SAAS_SPACE` (D37). Crie a trava
  estrutural de imports e o snapshot das rotas marcadas. Não marque nenhuma
  rota real.
- **017.2.** Execute a 017.2: crie a migration
  `SaasOrganization.tenantId @unique` (com `down.sql`), aplicada só em banco
  descartável e no `leadforge_test`. Crie `ensureOrganizationTenant` dentro
  de `concludeInTransaction` (slug `org-<cuid>`, IA e scraping desligados,
  membership `owner`) e faça o classificador exigir o vínculo
  (`tenant_not_linked`). Testes de idempotência em `Promise.all`, rollback
  parcial e A×B.
- **017.3.** Execute a 017.3: corrija primeiro o achado 10
  (`triggerAutomationsByType` com `tenantId`; Meta e e-mail comercial só para
  a agência). Depois:
  - crie `with-quota.ts`, `mode.ts` e os erros de plano;
  - marque com `@TenantScoped()` as rotas de negócio, contato e funil
    listadas;
  - ponha o caminho SaaS de `createDeal` e reabrir em `withQuota`;
  - adapte usuários para tenant SaaS (papel `colaborador`, sem IA, `users`
    pela D35) e corrija `listTeam` e `userHasSpaceAccess`.

  O caminho da agência fica byte a byte igual. Testes da seção 14.7.
- **017.4.** Execute a 017.4: opt-in de tarefas (confira se os
  `task.create` diretos herdam o `tenantId`); `arquivos` com o tenant do
  contexto, pasta por tenant, download conferido e `storageMb` em
  `withQuota`; `assertAiAllowed` negando tenant SaaS. Testes de IDOR e cota.
- **017.5.** Execute a 017.5: varredura de negação de WhatsApp e automações
  para sessão e chave de tenant SaaS, e o callback de automação conferindo o
  tenant. Sem opt-in e sem tocar sessão do gateway.
- **017.6.** Execute a 017.6: shell `app/(flow)/flow` com layout que exige
  `tenant` no servidor, `GET /api/flow/conta` (sem preço) e as telas da seção
  14.4. Reuse `PanelPage`, `Card`, `Badge`, `Button`, `ProgressBar`,
  `Skeleton` e uma variante dos componentes do CRM e de tarefas, sem copiar.
  Valide no navegador em 360 e 1280 px, claro e escuro, só com teclado, e
  anexe os prints.
- **017.7.** Execute a 017.7: varredura automática rota × ator, matriz cron ×
  tenant, `enforce` em homologação e revisão de segurança. Rode `make check`
  (com `NODE_OPTIONS=--max-old-space-size=6144`). Registre a evidência neste
  plano. Não faça deploy.

### 14.10 Ordem recomendada e estimativa

| Ordem | Etapa | Dias úteis | Bloqueia |
| ----- | ----- | ---------- | -------- |
| 0 | I.0 (dono) e D37–D42 | 0,5 | I.2 |
| 1 | I.2 | 4 | tudo |
| 2 | I.3 | 2 | 017.2 |
| 3 | 017.2 | 4 | 017.3, shell da 017.6 |
| 4 | 017.3 | 8 | 017.4, telas de CRM e equipe |
| 5 | 017.4 ∥ 017.5 | 5 (+2 em paralelo) | telas de tarefas e arquivos |
| 6 | 017.6 | 10 (shell e plano podem começar depois da 017.2) | 017.7 |
| 7 | 017.7 | 4 | encerramento |

**Total:**

- cerca de 37 dias úteis de execução sequencial, ou 7,5 semanas;
- com 20% de margem para revisão e correção, de **9 a 10 semanas**.

**Corte possível:** se a D40 for aceita sem arquivos, saem cerca de 3 dias.

O caminho crítico é I.2 → 017.2 → 017.3. Nada no plano exige grande
refatoração. Se a I.2 mostrar que `requireAuth` não pode mudar de contrato
sem quebrar mais de 44 rotas, a alternativa é manter `requireAuth` e trocar
as rotas uma a uma. Isso deve ser escalado antes.

### 14.11 Parecer I.0 (2026-11-09)

**Parecer: BLOQUEADO para iniciar a I.2**, por falta do dado de produção, não
por defeito do plano.

**Fatos comprovados:**

- Não há acesso autorizado à VPS nesta sessão. Nenhuma contagem real de
  produção existe; nada foi inferido.
- A consulta da seção 14.7 foi revisada contra o classificador real e contra
  o schema. Correção feita: master agora exige `role = 'admin'`, como em
  `isMaster`; agente de IA e chaves de API têm seção própria; entrou a âncora
  `agencia_ok`.
- Validação no `leadforge_test` (somente leitura, depois com fixture revertida
  por `ROLLBACK`): os dados reais do banco de teste deram 1 master, 4 contas da
  agência e 2 com rascunho + vínculo da agência; a fixture cobriu as classes 0
  a 9 e A e as duas formas de chave de API, todas no resultado esperado.
- Produção está em `e4d244dc`, com o cadastro fechado (404 em `/cadastro`) e o
  billing sempre `off` por código. Esse último é fato de código; o valor da flag
  do cadastro na VPS não foi lido.

**Matriz de impacto (o que a I.2 faz com cada classe):**

| Classe | Resultado | Risco | Ação antes da I.2 |
| ------ | --------- | ----- | ----------------- |
| 0 master; 1 agência | `agency` | Nenhum | — |
| 2 outro tenant | 403 nas rotas atuais | Nenhum hoje: só existe com tenant SaaS, e a 017.2 não rodou | Conferir que a contagem é 0 |
| 3 dois ou mais vínculos | `denied` | Bloqueia pessoa legítima (ex.: consultor em dois tenants) | Dono lista e escolhe o vínculo; nada é corrigido automaticamente |
| 4 só vínculo inativo | `denied` | Bloqueio correto (revogado) | Conferir que é intencional |
| 5 rascunho sem vínculo | `denied` | Esperado: conta do cadastro ainda sem tenant | — |
| 6 rascunho + vínculo da agência | `denied` | Ambígua: pode ser colaborador da agência que se cadastrou | Dono decide caso a caso |
| 7 e 8 sem vínculo | `denied` | Possível bloqueio indevido de conta antiga; a data sozinha não prova agência | D38 |
| A agente de IA | `denied` por sessão; chave só com vínculo vivo no tenant da chave | Chave sem vínculo vivo para de funcionar | Seção 2 da consulta |
| Master, Client Hub | Master segue; Hub usa `requireAccountAuth` (rotas próprias da conta) | Nenhum previsto | Testes da I.2 |

**Recomendação para a D38:** manter `allowLegacyByCreationDate = false`. Se a
consulta achar contas nas classes 3, 6, 7 ou 8, o dono confirma cada uma e
elas ganham o vínculo por **migration de dados aprovada**, nunca por data nem
por correção automática. Alternativa descartada: ligar a exceção por data, que
trata a ausência de vínculo como prova de agência.

**Pré-requisitos da I.2 (todos obrigatórios):**

1. O dono roda a consulta e a configuração da seção 14.7 e devolve só as
   contagens.
2. Classes 3, 4, 6, 7 e 8 em zero, ou D38 decidida para cada conta.
3. `agencia_ok` = 1 e `DEFAULT_TENANT_ID` ausente ou `leadforge` nos dois
   containers.
4. Chaves de API ativas: nenhuma `denied` inesperada.
5. Backup `pg_dump` recente antes de qualquer migration de dados.

Com as cinco satisfeitas o parecer passa a **APTO**.

### 14.12 Revisão do roadmap (2026-11-10)

#### Estado confirmado no repositório

- `main` em `6f87b811`, com a I.2 mergeada (#526) e o CI verde.
- A I.2 está presente no código:
  - `assertAgencyActor` em `requireAuth`, no `AuthGuard`, em
    `getCurrentTenantId`, `getActiveSpaceId` e `getAllowedSpaceIds`;
  - `panel-access.ts` no layout do painel;
  - o `it.fails` virou `it`.
- `isolation.contract` já cobre: sessão inativa, expirada ou adulterada → 401;
  vínculo inativo ou ambíguo → 403; tenant, espaço e organização enviados pelo
  cliente ignorados.
- `requireAdmin` passa por `requireAuth`, então um dono SaaS nunca é admin. O
  achado 11 fica neutralizado até a 017.3.
- O PR #527 (só documentação) está aberto. Os seis stashes não foram tocados.
- Produção segue em `e4d244dc`, anterior à I.2.
- **Decisão do dono (2026-11-10):** concluir o Ciclo 6 antes de publicar, sem
  backup nesta fase. Cadastro público e cobrança real continuam desligados.

| Etapa | Estado |
| ----- | ------ |
| I.0 | Feita (relatório externo, Bug-021, seção 6.6) |
| I.1 e I.2 | Mergeadas (#525, #526); a I.2 não está publicada |
| I.3 | **Próxima.** Não iniciada |
| 017.2 a 017.7 | Não iniciadas |

#### Decisões técnicas da I.3

Tomadas dentro da arquitetura da seção 14.6. Nenhuma altera decisão do dono.

- **T1. Onde mora a liberação.**
  - `lib/tenant/scope-store.ts` é um arquivo-folha. Guarda o escopo de duas
    formas: num `AsyncLocalStorage` próprio (Next) e num `WeakMap` chaveado
    pelo contexto da requisição (Nest), o mesmo padrão da memória do
    classificador.
  - `requireTenantAuth()` e `withTenantScope()` ficam em `lib/auth-guard.ts`.
  - `getCurrentTenantId`, `getActiveSpaceId` e `getAllowedSpaceIds` consultam
    o escopo antes do caminho da agência.
- **T2. Autoridade.** Na rota liberada, o tenant vem do classificador, que lê
  o banco. O `tenantId` do JWT, o cookie de espaço, o header da aba e
  `lf_admin_tenant` nunca decidem. O espaço é `SAAS_SPACE` (D37).
- **T3. Só método.** O guard lê a marca só em `getHandler()`. Marca na classe
  não tem efeito, e a trava estrutural a reprova.
- **T4. Só sessão.** Chave de API de tenant fora da agência recebe 403 na rota
  liberada, coerente com a 017.3, que recusa `kind = AI` em tenant SaaS.
- **T5. A liberação não afrouxa nada.** `requireAuth`, `requireAdmin`,
  `requireMasterAdmin` e `assertAgencyActor` continuam negando `tenant`, mesmo
  dentro de rota marcada.
- **T6. Trava por marcador de uso, não por import.** Quase todo arquivo
  importa `tenant/context.ts`, então proibir o import acusaria tudo. Os
  marcadores proibidos são:
  - o tenant `leadforge` literal (78 arquivos hoje);
  - a chamada `getDefaultTenantId(` fora de
    `tenant/{default,context,actor-tenancy}.ts`;
  - `triggerAutomationsByType`;
  - qualquer arquivo em `lib/ai/`.

  A granularidade é por arquivo, o que superestima o alcance. Uma exceção só
  entra com comentário que cite o teste que prova o caminho seguro. O
  caminhante de imports de `test/architecture.test.ts` vira o helper
  `test/import-graph.ts`, porque esta é a segunda vez que ele é usado.
- **T7. Snapshot das rotas liberadas.** Fica em
  `Back_end/infra/rotas-tenant-scoped.txt`, vazio na I.3.

#### Dependências e riscos

- **R1. Publicação única no fim.** O deploy final junta a I.2, a I.3, a
  migration da 017.2 e todo o opt-in. Mitigação:
  - cada etapa deixa produção inerte: cadastro fechado, billing `off` e
    nenhuma organização com tenant;
  - a 017.7 escreve a publicação em duas ondas. A primeira leva I.2 e I.3, sem
    migration. A segunda leva a 017.2 em diante, com a migration. Cada onda
    tem rollback por imagem.

  A I.2 sozinha pode ser publicada antes, se o dono quiser (parecer APTO no
  Bug-021, seção 6.7).
- **R2. O achado 10 é mais largo que o CRM.** São 13 arquivos que chamam
  `triggerAutomationsByType`, entre eles propostas, onboarding, campanhas,
  `crm/idle-sweep.ts` (cron), `metaCapi` e 3 rotas públicas. No ciclo, só
  importa o que uma rota liberada alcança, e a trava T6 aponta isso.
  `idle-sweep` entra na matriz cron × tenant da 017.7.
- **R3. Tenant fixo em 78 arquivos.** A trava vai acusar parte do CRM e das
  tarefas. A 017.3 e a 017.4 corrigem o caminho em vez de engordar a lista de
  exceção.
- **R4. Granularidade por controller.** A T6 pode exigir dividir um
  controller na 017.3. Isso é preferível a abrir uma exceção.
- **R5. O classificador ainda não exige organização.** O motivo
  `tenant_not_linked` só chega na 017.2. Até lá, todo vínculo único fora da
  agência vira `tenant`. É inofensivo com o snapshot vazio (B2).
- **R6. Desempenho.** No Next, uma requisição pode ler o classificador até 3
  vezes, porque fora do Nest não há memória por requisição. Medir na 017.7 e
  usar o `cache()` do React se for preciso.
- **R7.** Os achados 13 (`getStatus` do billing) e 14
  (`prospectScrapeEnabled`) seguem nas etapas previstas (017.6 e 017.2).

#### Acréscimos aos critérios de aceite da seção 14.7

- **I.3:**
  - T1 a T7 cobertos por teste;
  - um controller só de teste prova liberado × não liberado;
  - a trava prova que não passa em branco: acusa `crm/repository.ts` e
    `automacoes/repository.ts`.
- **017.2:**
  - um teste falha se nascer `TenantMembership` de organização sem a I.3 na
    base (B2);
  - contagens da agência iguais antes e depois.
- **017.3 e 017.4:**
  - o snapshot cresce só com as rotas da seção 14.4;
  - toda exceção nova da trava cita o teste que a justifica.
- **017.5:** chave de API de tenant SaaS recebe 403 em WhatsApp e automações.
- **017.6:** componentes visuais isolados podem começar antes, com dados
  fictícios só em teste e sem chamar API.

#### Ciclo 6 concluído quando

1. `rotas-tenant-scoped.txt` contém exatamente as rotas da seção 14.4: CRM
   (negócios, contatos e funis), equipe, tarefas, arquivos e
   `GET /api/flow/conta`.
2. A varredura automática rota × ator roda com agência (admin, colaborador,
   Master, chave), SaaS A, SaaS B, sem vínculo e Hub. Resultado:
   - 0 rota não marcada atende SaaS;
   - 0 rota marcada entrega dado de A para B;
   - a agência tem o mesmo status de hoje em todas as rotas.
3. A trava estrutural está verde, e cada exceção cita o teste que a justifica.
4. As cotas `openDeals`, `users` e `storageMb` passam no teto exato, no
   teto + 1 e em `Promise.all` com `connection_limit=3`. A D42 está coberta,
   e o downgrade não apaga nem desativa nada.
5. Espiões provam que dado SaaS nunca aciona n8n, Meta, e-mail comercial nem
   IA, e que a agência nunca chama `loadEffectiveRights`.
6. A matriz cron × tenant está registrada, e nenhum job de tenant fixo
   processa dado SaaS.
7. As contagens de `Invoice`, `Payment`, `Tenant`, `Deal`, `Task` e `User` da
   agência no `leadforge_test` ficam iguais antes e depois das suítes da
   017.x.
8. As telas `/flow/*` foram vistas no navegador em 360 e 1280 px, nos temas
   claro e escuro e só com teclado, com prints anexados. O Lighthouse de
   acessibilidade dá 90 ou mais.
9. O modo `enforce` rodou em homologação sem falso positivo, e a D36 tem
   aprovação escrita do dono.
10. O `make check` completo está verde, e o CI da `main` passou no último
    merge.
11. Nada fica ligado: `SAAS_PUBLIC_SIGNUP` desligado, billing `off` por código
    e `SAAS_ENTITLEMENTS_MODE` com padrão `shadow`.
12. O plano de publicação está escrito (ondas da R1, migration da 017.2,
    conferências somente leitura na VPS e rollback por imagem), sem ser
    executado.

#### Ordem e estimativa atualizadas

I.3 (2) → 017.2 (4) → 017.3 (8) → 017.4 ∥ 017.5 (5) → 017.6 (10; o shell e o
plano começam depois da 017.2) → 017.7 (4). São cerca de 33 dias úteis, ou de
8 a 9 semanas com margem.

#### Prompt executável da I.3 (Sonnet)

Cole antes a base comum da seção 14.9.

> **I.3: opt-in explícito e trava estrutural (Bug-021 / Feature-017,
> seção 14.12).**
>
> **Preparação.** Rode `git status`, `git stash list` (6 stashes, não toque)
> e `git fetch`. Crie a branch `fix/bug-021-i3-opt-in-tenant` a partir da
> `origin/main`. Leia: `lib/auth-guard.ts`, `lib/saas-signup/guard.ts`,
> `lib/tenant/{actor-tenancy,context}.ts`, `lib/spaces/{server,config}.ts`,
> `lib/auth/request-context.ts`,
> `platform/{auth.guard,request-context.middleware}.ts`,
> `test/architecture.test.ts`, `saas-entitlements/shadow-mode.test.ts` e
> `saas-signup/isolation.tenant-proprio.integration.test.ts`.
>
> **Objetivo.** Criar o mecanismo para uma rota atender conta de tenant SaaS
> **sem liberar nenhuma rota real**. O comportamento da agência fica igual.
>
> **Faça (testes primeiro; eles devem falhar antes do código):**
>
> 1. `SAAS_SPACE: SpaceId = "marketing"` (D37), exportado de
>    `lib/spaces/config.ts`.
> 2. `lib/tenant/scope-store.ts`, arquivo-folha que importa só
>    `request-context`. Contém:
>    - o tipo `TenantScope = { userId, tenantId, space }`;
>    - um `AsyncLocalStorage` próprio e `runInTenantScope(scope, fn)`;
>    - `markTenantScope(scope)`: grava num `WeakMap` chaveado por
>      `activeRequestContext()`; sem contexto, lança;
>    - `activeTenantScope()`: lê o ALS, depois o `WeakMap`; `null` se não
>      houver.
> 3. Em `lib/auth-guard.ts`:
>    - `requireTenantAuth()` = `requireAccountAuth()` + `resolveActorTenancy`.
>      Com `agency`, devolve `{ kind: "agency", user }`. Com `tenant` por
>      sessão, devolve `{ kind: "tenant", user, scope }`, com o tenant do
>      classificador e `SAAS_SPACE`. Com `tenant` por chave de API, 403. Com
>      `denied`, 403; `lookup_failed` e `config_error` viram erro comum,
>      igual a `assertAgencyActor`.
>    - `withTenantScope(fn)` para rotas Next: chama `requireTenantAuth`; para
>      `tenant`, roda `fn` dentro de `runInTenantScope`; para `agency`, chama
>      `fn` direto.
> 4. Em `platform/auth.guard.ts`:
>    - `TenantScoped = () => SetMetadata(ROTA_TENANT, true)`;
>    - o guard lê a marca **só** em `context.getHandler()`;
>    - com a marca, `requireTenantAuth()`, e `markTenantScope` quando for
>      `tenant`;
>    - sem a marca, `requireAuth()` exatamente como hoje.
> 5. `getCurrentTenantId`, `getActiveSpaceId` e `getAllowedSpaceIds`:
>    - se `activeTenantScope()` existir e o principal for **o mesmo usuário
>      por sessão**, devolvem `scope.tenantId`, `scope.space` e
>      `[scope.space]`, sem ler JWT, cookie ou header;
>    - se o usuário divergir, lançam (falha fechada);
>    - sem escopo, o código atual sem mudança.
> 6. Não altere `requireAuth`, `requireAdmin`, `requireMasterAdmin` nem
>    `assertAgencyActor`.
> 7. `test/import-graph.ts`: extraia de `test/architecture.test.ts` os
>    `importsDeValor`, o `resolverBackend` e um `alcancaveis(arquivo)`
>    transitivo. O `architecture.test.ts` passa a importá-los **sem mudar
>    nenhuma asserção**.
> 8. Trava `test/tenant-scope.arch.test.ts`:
>    - encontra `@TenantScoped()` em `Back_end/src/**/*.controller.ts` e
>      `withTenantScope(` em `Front_End/src/app/**/route.ts`, sem contar
>      testes;
>    - compara com `Back_end/infra/rotas-tenant-scoped.txt`, que fica vazio
>      (formato `Controller#metodo` ou o caminho da rota Next);
>    - reprova `@TenantScoped()` aplicado a classe;
>    - nenhum arquivo alcançável a partir de um arquivo marcado pode:
>      - casar com `(TENANT_ID|tenantId)\s*[:=]\s*["']leadforge["']`;
>      - chamar `getDefaultTenantId(` fora de
>        `lib/tenant/{default,context,actor-tenancy}.ts`;
>      - citar `triggerAutomationsByType`;
>      - estar em `lib/ai/`.
>    - a lista de exceções começa vazia;
>    - prova que não passa em branco: o caminhante acusa
>      `lib/crm/repository.ts` e `lib/automacoes/repository.ts`.
>
> **Testes:**
>
> - Unitários do escopo: as quatro saídas de `requireTenantAuth`; `tenant`
>   por chave → 403; dois `withTenantScope` concorrentes não misturam o
>   escopo. Mock do principal no padrão de `auth-guard.test.ts`.
> - Integração Nest no `leadforge_test`, com um controller **só de teste**
>   (`Test.createTestingModule({ imports: [AppModule], controllers: [Sonda] })`).
>   Ele tem um handler marcado e um não marcado, e os dois devolvem
>   `getCurrentTenantId()`, `getActiveSpaceId()` e `getAllowedSpaceIds()`:
>   - conta de tenant próprio por sessão: marcado → 200 com o próprio tenant
>     e `marketing`; não marcado → 403;
>   - mesma conta com `lf_space`, header da aba e `lf_admin_tenant` forjados:
>     o mesmo resultado;
>   - conta do cadastro sem vínculo, com vínculo revogado ou com vínculo
>     ambíguo: 403 nos dois;
>   - agência (admin, colaborador, Master e chave): 200 nos dois, com o mesmo
>     resultado de hoje;
>   - `requireAdmin()` chamado dentro do handler marcado por tenant próprio:
>     403;
>   - chave de agente de tenant fora da agência no handler marcado: 403.
> - As suítes de isolamento existentes passam sem alteração.
>
> **Validação.** Testes focados, `npm run typecheck`, lint dos arquivos
> tocados e `make check-fast`. **Não** rode o `make check` completo, não
> commite e não abra PR: o Opus revisa antes.
>
> **Aceite:**
>
> - snapshot vazio;
> - trava verde e provadamente não vazia;
> - nenhuma rota real marcada;
> - o diff não toca repositório de domínio, schema, migration, telas nem
>   rotas da agência;
> - "Andamento" atualizado na Feature-017 e no Bug-021.
>
> **Pare e escale ao Opus se:**
>
> - o escopo gravado no guard não aparecer no handler do Nest;
> - for preciso mudar `requireAuth` ou `assertAgencyActor`;
> - extrair o caminhante mudar alguma asserção do `architecture.test.ts`;
> - algum teste só passar marcando uma rota real;
> - houver ciclo de import entre `auth-guard`, `tenant/context` e
>   `spaces/server`.

## 15. Encerramento do Ciclo 6 — os 12 critérios (2026-11-11)

Situação final contra "Ciclo 6 concluído quando" (seção 14.12). Evidências de
acessibilidade e `enforce`: `docs/features/Feature-017-evidencias/`.

| #   | Critério                                                                           | Situação                                                | Evidência                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| --- | ---------------------------------------------------------------------------------- | ------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 1   | `rotas-tenant-scoped.txt` igual à seção 14.4                                       | Atendido                                                | 36 entradas: contatos (5), funis (8), negócios (8), equipe (4), tarefas (6), arquivos (4) e `GET /api/flow/conta`; trava `test/tenant-scope.arch.test.ts`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| 2   | Varredura rota × ator                                                              | Atendido, com um limite declarado                       | `homologacao-ciclo6.integration.test.ts` (18 testes): SaaS A, SaaS B, chave de API SaaS, conta sem vínculo e conta de cadastro/Hub (rascunho) recebem 403 em TODAS as rotas de painel não liberadas (e sem vínculo e rascunho, também nas liberadas); a agência (colaborador, admin, Master e chave de agente) entra em todas as **leituras** sem 401 e sem o bloqueio de tenant; rotas `/saas/` (Master) dão 403 a SaaS e a colaborador. **Limite:** os atores da agência varrem só `GET` (e as rotas liberadas); mandar `POST`/`DELETE` vazio a 400 rotas da agência poderia gravar no banco de teste                                                                                      |
| 3   | Trava estrutural verde, exceção cita o teste                                       | Atendido                                                | `test/tenant-scope.arch.test.ts`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| 4   | `openDeals`, `users`, `storageMb`: teto, teto + 1 e simultâneos com pool de 3; D42 | Atendido                                                | `test/pool-limit.ts` (pool de 3 como o CI) importado por `with-quota`, `equipe.tenant-scope` e `arquivos-itens.tenant-scope`; 5 simultâneos no teto 2 (negócios), 6 no teto 2 (assentos e MB), downgrade abaixo do uso sem apagar nada. **Mutação:** sem o `pg_advisory_xact_lock` os três testes de corrida falham; com ele passam. Os testes antigos de corrida (3 para 1 vaga) não detectavam a falta do lock e foram fortalecidos                                                                                                                                                                                                                                                           |
| 5   | Espiões: nada SaaS aciona n8n, Meta, e-mail ou IA; agência não chama o motor       | Atendido                                                | `integracoes-isolamento.integration.test.ts` (72), `with-quota.integration.test.ts`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| 6   | Matriz cron × tenant                                                               | Atendido                                                | seção "matriz cron × tenant" da homologação                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| 7   | Contagens da agência iguais antes e depois                                         | Atendido                                                | último teste da homologação: `Deal`, `Task`, `Invoice`, `Payment`, `Client`, `Contract`, contatos, arquivos (tenant `leadforge`), `Tenant` e `User` (fora os da suíte) iguais                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| 8   | Telas em 360 e 1280 px, tema, teclado, prints, Lighthouse ≥ 90           | Atendido                                                | Lighthouse mínimo 98; axe 0 violação em 16 combinações (8 telas × 360 e 1280 px); Tab com foco visível; 16 prints. **Tema escuro não existe no produto** (sem `ThemeProvider`), então vale só o claro                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| 9   | `enforce` em homologação sem falso positivo e **aprovação escrita do dono**        | **Parcial: depende do dono**                            | `enforce` rodou em testes e no navegador, em ambiente isolado (Free: 11º negócio e 2º membro recusados; leitura e exclusão livres). **A aprovação do dono para ligar o bloqueio não existe e não foi pedida**                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| 10  | `make check` verde e CI da `main` no último merge                                  | Ver seção 16                                            | CI da `main` em `a1e5c280` verde; gate do fechamento na seção 16                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| 11  | Nada ligado                                                                        | Atendido                                                | `SAAS_ENTITLEMENTS_MODE` padrão e valor inválido = `shadow`; `SAAS_PUBLIC_SIGNUP` e billing desligados por código; nenhuma flag alterada                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| 12  | Plano de publicação escrito                                                        | Atendido (não executado)                                | seção 17                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |

**Achados do fechamento:** (a) download do Flow quebrado no servidor real sob
`tsx` e a mesma anomalia do `StreamableFile` na agência (ver Andamento;
produção por verificar, passo da onda 2); (b) SEC-014 resolvida
(`getSpaceFileForDownload` confere a pasta e usa `documentDownloadHeaders`);
(c) testes de corrida fracos, fortalecidos; (d) contraste do botão primário do
Flow; (e) `heading-order` residual do banner de cookies do WebSite.

## 16. Gate do fechamento

`make check` completo em 2026-11-11, **verde** (1230 s, Node 24 local; CI e imagem usam Node 20): Prisma generate, Prettier, TypeScript, ESLint, trava de SMTP, unitários, validação e drift do schema, migrations no banco de teste, integração serial e `next build`. Revisão inalterada entre o check-fast e o check-full. O CI da `main` após o merge é conferido à parte.

## 17. Plano de publicação do Ciclo 6 (escrito, NÃO executado)

Nada daqui foi feito. Cada onda só começa com ordem do dono. O último estado
conhecido da produção é `e4d244dc` (2026-11-09), sem evidência de deploy
posterior; o CD "Build & Push" gerou imagens depois disso, mas o deploy na VPS é
manual.

**O que muda entre `e4d244dc` e a `main`:** duas migrations aditivas
(`20261113120000_saas_organization_tenant`, que acrescenta
`SaasOrganization.tenantId` nulo e único com FK `Restrict`, e
`20261114120000_crm_saas_gestao_erp_juridico`, que acrescenta
`Deal.saasOrganizationId`, FK, índice único parcial e **cria duas pipelines**
com etapas no CRM da agência); o job `saas-crm-sincronizar` (de hora em hora);
a SEC-014 e os testes; o `/flow`. Código da agência com comportamento novo:
`listTeam` e `userHasSpaceAccess` por vínculo com o tenant, callback do n8n
recusa `automationId` inexistente (400), download de arquivo da agência só serve
a pasta do espaço, pelo tipo da extensão e com `nosniff` e CSP.

**Onda 0 — antes de tocar em qualquer coisa (só leitura, o dono executa):**

1. PR de fechamento mergeado e CI da `main` verde.
2. **Confirmar que existe um backup recente do Postgres e dos uploads** (este
   plano não cria nem ativa rotina de backup). Sem backup confirmado, não segue.
3. Consultas somente leitura: `SELECT count(*)` em `"SaasOrganization"` e em
   `"SaasSignupDraft"` (o sincronizador cria um negócio por organização
   existente; saber quantos antes) e a última linha de `_prisma_migrations`.
4. `df -h`, memória livre e o digest das imagens em uso (para saber a que
   voltar).

**Onda 1 — imagem do app (`frontcode`).** O `entrypoint.sh` aplica
`prisma migrate deploy` a cada boot do container, então **subir a imagem aplica
as duas migrations sem outro passo manual**. Verificar: log do boot sem erro de
migration; `_prisma_migrations` com as duas novas; coluna
`Deal.saasOrganizationId` e as pipelines "SaaS Gestão" e "ERP Jurídico"
existentes; login, `/dashboard`, CRM, Tarefas e Arquivos da agência abrem como
antes.

**Onda 2 — imagem da API (`leadforge_api`),** depois da 1: o código novo lê as
colunas novas, então a API não pode subir antes do app (que migra). Lembrar do
Bug-004 (o Watchtower não recria o `api`; na VPS ele é um projeto à parte,
`docker-compose.api.yml`). Verificar: `/api/painel/...` sem sessão devolve 401;
com sessão da agência, 200; baixar um arquivo da agência; **abrir o modelo CSV
de importação (`/api/painel/acessos/import/template`) e conferir que vem o CSV,
não um JSON** (tira a dúvida do `StreamableFile` em produção).

**Onda 3 — observação de 24 a 48 h, sem mudar nada.** Sem evento
`saas.crm_sync_failed`; negócios novos só nas duas pipelines SaaS; nenhuma
automação, e-mail ou mensagem disparada por eles (trava B3); contagens da
agência estáveis.

**Fora deste plano (decisões do dono, cada uma com aprovação própria):** abrir
o cadastro público (`SAAS_PUBLIC_SIGNUP`), ligar billing, criar o primeiro
tenant SaaS real e **ligar o `enforce`** (D36: só depois de observar o modo
sombra com tenants reais).

**Reversão — o que cada passo desfaz e o que não desfaz.**

- _Voltar a imagem_ (por digest, ao estado anterior) desfaz **só o código**.
  **Não reverte migrations nem dados.** As migrations são aditivas e o código
  antigo ignora as colunas novas, então a imagem antiga roda sobre o esquema
  novo; as pipelines, etapas e negócios criados pelo sincronizador
  **permanecem**. Voltar a imagem também para o job de sincronização.
- _Reverter o esquema_ não é automático: cada migration tem `down.sql`, mas é
  decisão manual, com o backup confirmado e revisão humana. O `down.sql` da
  018.1 só apaga as pipelines que não têm negócio; o da 017.2 remove `tenantId`
  de `SaasOrganization` e deixaria tenants sem organização.
- _Desfazer dados_ (negócios criados pelo sincronizador, tenants) só pelo
  backup ou por correção pontual, nunca "limpando" registros (soft delete e
  snapshots congelados valem).
- Se algo falhar na onda 1 depois do `migrate deploy`: **não** repetir a
  migration; parar, voltar a imagem e analisar antes de qualquer `down.sql`.

## 12. Andamento

| Data | Etapa | Entregue | PR | Observação |
| ---- | ----- | -------- | -- | ---------- |
| 2026-11-10 | 017.2 — tenant operacional por organização (código na árvore) | Migration aditiva `20261113120000_saas_organization_tenant` (`SaasOrganization.tenantId` nulo e `@unique`, FK `Restrict`, com `down.sql`; aplicada só em banco descartável e no `leadforge_test`). `saas-signup/organization-tenant.ts`: `ensureOrganizationTenant` dentro de `concludeInTransaction` (linha da organização travada, slug `org-<id da organização>`, IA e scraping desligados, vínculo `owner`, recusa titular não humano, com papel global elevado ou com outro vínculo vivo, evento `organization_tenant_provisioned`). Classificador: tenant que não é da agência nem de organização vira `denied` / `tenant_not_linked` (sessão e chave). `organizationForTenant` (achado 15). Testes: 9 de integração da provisão (inicial, repetida, simultânea, rollback, titular recusado, legado preguiçoso, A×B×agência, I.2/B2, resposta sem tenant) + unitários do classificador; mutações conferidas | — | Branch `feat/feature-017-2-provisionamento-tenant` a partir de `019f0bc1`, rebaseada na `main` (6b10c5e6). Gate completo verde em 2026-11-10 (unitários, integração serial, build); a integração falhou uma vez em 3 arquivos da fila de Tickets por resíduo de um chamado de teste no `leadforge_test` (IN_QUEUE criado por um teste que estourou o tempo), removido, e os 3 arquivos passaram isolados. Lista `rotas-tenant-scoped.txt` segue vazia; nenhuma rota liberada; espaço `marketing` é a constante `SAAS_SPACE`, não há linha de espaço a criar. Cadastro público e billing seguem desligados. O cron do Kickoff (`listActiveTenantIds`) passa a varrer o tenant novo: leitura sem efeito, entra na varredura da 017.7. Ollama não usado |
| 2026-11-10 | I.3 — código pronto na árvore | `@TenantScoped()` (só método, lido em `getHandler()`), `requireTenantAuth`/`withTenantScope`, `lib/tenant/scope-store.ts` (ALS no Next, `WeakMap` por contexto no Nest), `SAAS_SPACE`; tenant, espaço e espaços permitidos leem o escopo antes do caminho da agência; `rejectTenancy` compartilhado; lista `Back_end/infra/rotas-tenant-scoped.txt` **vazia**; trava `test/tenant-scope.arch.test.ts` (base comum auditada com 6 arquivos, marcadores de tenant fixo, `getDefaultTenantId`, n8n, IA/Meta/WhatsApp); `test/import-graph.ts` extraído da `architecture`. Testes: 20 unitários, 10 de integração Nest (sonda), 12 estruturais; mutações conferidas. `make check` completo verde (unit 529 arquivos, integração 294) | — | Branch `fix/bug-021-i3-opt-in-tenant`, sem commit. Nenhuma rota real liberada. Alcance medido para a 017.3/017.4: `crm-contatos` 0 marcador além da base, `arquivos` 2, `tarefas` 10, `crm-deals` 35. Ollama não usado |
| 2026-11-10 | Revisão do roadmap | Seção 14.12: estado confirmado, decisões técnicas T1–T7 da I.3, riscos R1–R7, acréscimos de aceite, critérios de encerramento do ciclo e prompt executável da I.3 | — | Só documentação, sem commit. Dono decidiu concluir o ciclo antes de publicar. I.3 não iniciada. Ollama não usado |
| 2026-11-10 | I.2 — pré-deploy | Parecer **APTO** condicionado (Bug-021, seção 6.7): SHA `6f87b811`, sem migration nem schema desde `e4d244dc`; afeta `frontcode` e `leadforge_api` | — | Só documentação. Falta o dono conferir na VPS o Watchtower do `leadforge_api` e `DEFAULT_TENANT_ID`; deploy manual, não executado. I.3 não iniciada |
| 2026-11-09 | I.2 — mergeada | Gate completo verde; merge `6f87b811`; CI da `main` verde | #526 | Não publicada: produção segue em `e4d244dc`. As linhas abaixo que dizem "falta `make check`" ou "não iniciada" ficaram superadas |
| 2026-11-09 | I.2 — código pronto na árvore | Classificador ligado: `requireAuth` e `AuthGuard` só deixam `agency` passar; `requireAccountAuth`/`requireSessionAuth` só identidade; `getCurrentTenantId`, `getActiveSpaceId` e `getAllowedSpaceIds` negam; layout do painel decide pelo classificador (`panel-access.ts`); Telegram pessoal exige agência. Unitários 235 e integração 174 verdes; typecheck limpo | — | Branch `fix/bug-021-i2-ligar-classificador`. **Falta:** `make check` completo e a consulta I.0 de produção (dono) antes de merge/deploy |
| 2026-11-09 | I.2 — não iniciada | Pedido de execução recebido; regra de parada aplicada: a I.0 não tem contagens de produção (memberships e contas que seriam bloqueadas) | — | Nenhum guard, teste ou código alterado. Bloqueador: o dono roda a consulta da 14.7 na VPS e devolve as contagens; depois, D38 se houver conta nas classes de risco |
| 2026-11-09 | I.0 (auditoria preparada) | Consulta da 14.7 revisada (master, chaves de API, âncora da agência), validada no `leadforge_test`; parecer 14.11 | — | Só documentação. **BLOQUEADO** para a I.2 até o dono devolver as contagens da VPS. Sem acesso à VPS; D37, D39–D42 aprovadas, D38 pendente. Ollama não usado |
| 2026-11-09 | Plano mestre (auditoria) | Seção 14: diagnóstico com produção, achados 10–16, matriz, D37–D42, roteiro I.0→017.7, testes, prompts | — | Só documentação. Produção em `e4d244dc` (CD de 14:18 UTC): 017.0, 017.1 e I.1 publicadas e inertes. 155 testes rodados (124 unitários, 31 de integração); o `it.fails` do bloqueador segue falhando. Ollama não usado |
| 2026-11-09 | Fusões | 017.0 (#523), 017.1 (#524) e I.1 (#525) mergeadas na `main` | #523, #524, #525 | As linhas abaixo que dizem "sem commit" ficaram superadas |
| 2026-11-09 | Bug-021 I.1 | `lib/tenant/actor-tenancy.ts`: classificador `agency`/`tenant`/`denied`, sem ligação; 58 testes | — | Pré-requisito da 017.2. Branch `fix/bug-021-classificador-tenancy`, sem commit. Próxima: I.2 (ligação), após a consulta I.0 do dono |
| 2026-11-09 | Decisões | D33, D34, D35 e D36 aprovadas pelo proprietário | — | Registradas em `11-decisoes-pendentes.md` |
| 2026-11-09 | 017.1 | `lib/saas-entitlements/` (`types`, `quota`, `authorize`, `operations`, `shadow`): decisão pura `allow`/`deny`/`read_only` por operação e métrica, em modo sombra; 78 testes | — | Sem rota ligada, sem banco, sem migration. **Não** inclui `withQuota` com lock (é I/O); fica para a 017.3. Branch `feat/feature-017-1-motor-direitos`, sem commit. Ver seção 13 |
| 2026-11-09 | 017.0 — validação final | Gate `make check` exit 0; varredura estendida a `social-publications` e `email/send`; testes de tenant próprio, IDOR entre organizações, Master e colaborador | — | **Bloqueador da 017.2:** conta com tenant próprio alcança rotas de tenant fixo (Bug-021, seção 6.2). 017.1 em modo sombra não depende disso |
| 2026-11-07 | 017.0 (Bug-021) | `saas-signup/guard.ts`, guard Nest, espaço, `requireAgencyAuth` em 6 rotas Next; 12 testes de contrato | — | Na árvore, sem commit. Produção (flags e `SaasSignupDraft`) por confirmar pelo dono |
| 2026-11-07 | Auditoria e plano | Este documento, Bug-021, D33–D36 | — | Só documentação. Sem código de produção, sem migration, sem commit. Ollama não usado |
| 2026-11-11 | 017.3a — fundação de cota e B3 | `lib/saas-quota/` (camada com efeito sobre o motor puro): `mode.ts` (`SAAS_ENTITLEMENTS_MODE` off/shadow/enforce, padrão e valor inválido = `shadow`) e `with-quota.ts` (agência sem motor e sem `loadEffectiveRights`; tenant SaaS em `saasTransaction` com lock por tenant e métrica, contagem, decisão e gravação no MESMO `tx`; `enforce` → 409 `PLAN_LIMIT`/`PLAN_READ_ONLY` ou 403; sombra registra só o que seria negado, depois do commit, evento `saas.entitlement_shadow`). `PlanLimitError` (409 com `code`) no formato único de erro. B3: `triggerAutomationsByType` não procura nem dispara sob escopo SaaS; `notifyDealAutomation` recusa negócio de tenant de organização SaaS também fora de requisição. Travas: `shadow-mode.test.ts` passa a permitir só `lib/saas-quota` importar o motor; `tenant-scope.arch.test.ts` lista os 2 arquivos que LEEM o escopo para restringir. 2 + 9 testes (corrida no teto estável com `connection_limit=3`) | — | Nenhuma rota liberada ainda (lista vazia). Desvio do desenho: B3 pelo escopo da requisição em vez de novo parâmetro `tenantId` (cobre os 9 chamadores sem mudar assinatura). Ollama não usado |
| 2026-11-11 | 017.3b — contatos | **Primeiras rotas liberadas a tenant SaaS:** os 5 handlers de `crm-contatos` (`@TenantScoped` + `rotas-tenant-scoped.txt`). Criar, editar e excluir por `withQuota` (operações novas `crm.contact.update`/`delete` no registro do motor). **Falha corrigida:** `createCrmContact`/`updateCrmContact` aceitavam `clientId` de outro tenant/espaço e o DTO devolvia o nome da empresa alheia; agora 400 genérico. `withQuota` grava a sombra na trilha do PRÓPRIO tenant SaaS (código alcançável por rota SaaS não escreve no tenant da agência; a regra 4 da trava passou sem exceção). Trava: o teste "lista vazia" virou snapshot das rotas aprovadas. Contrato A×B×agência (6 testes, mutação do vínculo conferida): criação no próprio tenant, IDOR GET/PATCH/DELETE → 404, vínculo alheio → 400 sem vazar nome, duplicidade sem vazar entre tenants, chave de API SaaS e conta sem vínculo → 403, agência igual | — | Leitura/listagem não passam por `withQuota` (o Free sempre tem o CRM, D40). Ollama não usado |
| 2026-11-11 | 017.3c — medição e decisão | Medição da regra 4 da trava a partir dos controllers: `crm-contatos` 64 arquivos/0 marcadores; `crm-pipelines` 47/0; `crm-deals` 283/**35**, dos quais **20 vêm do próprio `lib/crm/repository.ts`** (Meta, n8n, propostas, tickets, clientes, cobrança). Ponto de parada acionado e levado ao dono. **Decisão do dono (2026-11-11): extrair o núcleo de negócio** (`lib/crm/deals/core.ts`, CRUD e troca de etapa sem efeito da agência); `crm/repository.ts` delega a ele e mantém os efeitos só para a agência. Descartadas: ~20 exceções na trava; adiar negócios. A 017.3c vira 017.3c-1 (funis) e 017.3c-2 (núcleo de negócio + opt-in dos negócios) | — | — |
| 2026-11-11 | 017.3c-1 — funis e etapas | Os 8 handlers de `crm-pipelines` liberados (`@TenantScoped`, lista e snapshot). Escrita: agência segue com `requireTenantAdmin`; tenant SaaS exige o titular (`isTenantOwner`, papel `owner`) — membro comum só lê — e passa por `assertPlanAllows` (nova, em `lib/saas-quota`: módulo e "só leitura" sem transação, para operação sem métrica; recusa operação com métrica). Operações `crm.pipeline.create/update/delete`; tipo `OperationKey` reexportado por `saas-quota` (só ela importa o motor). Contrato (4 testes; mutação da regra do titular conferida): titular cria no próprio tenant, B e agência não veem; membro só lê (403 em criar funil/etapa, editar, apagar); IDOR do titular de B em GET/PATCH/etapas/reordenar/DELETE → 404 e nada muda; agência igual. `assertPlanAllows`: 4 testes (agência sem direito; só leitura bloqueia criar/editar e deixa excluir; sombra na trilha do tenant; recusa métrica) | — | O funil padrão de um tenant SaaS novo nasce com as 9 etapas genéricas de `PROSPECTION_STAGE_SEED` (revisar na 017.6). Ollama não usado |
| 2026-11-11 | 017.3c-2 — núcleo de negócio | `lib/crm/deals/core.ts`: quadro, opções, ler, criar, editar, mover, excluir e histórico SEM efeito da agência; relações (contato, funil/etapa, responsável) só no mesmo tenant e espaço (400 genérico); ganho e perda manuais (perda exige motivo; D42); reabrir consome `openDeals`; lock por negócio no mover. `validation.ts` estrita (campos da agência como `clientId`/`comboId` → 400). Controller novo `crm-negocios.controller.ts` em `/api/painel/crm/negocios` (8 rotas liberadas), registrado antes do `CrmDealsController`; criar/reabrir por `withQuota` com contagem de abertos, editar/mover/excluir pelo plano; trilha no tenant do negócio. **Alcance medido: 66 arquivos, 0 marcadores — nenhuma exceção na trava.** Delegação: `crm/repository.ts` passa a usar `wonLostAtPatch` do núcleo; o fluxo comercial da agência (proposta, diagnóstico, aquisição, IA, e-mail, gate financeiro do ganho) e as rotas `/api/painel/crm/*` da agência ficam como estavam, por desenho, para não arriscar regressão. Contrato 6 testes (mutação da validação de contato conferida): tenant próprio, B e agência não alcançam; IDOR em editar/mover/excluir/histórico; relações e campos da agência → 400; ganho/perda manuais sem n8n/Meta; `enforce`: teto, ganho libera vaga, reabrir no teto 409, excluir libera e editar acima do teto continua. 28 suítes de CRM verdes (338) | — | Desvio do desenho: rotas SaaS de negócio em controller próprio (as da agência não são liberadas) em vez de opt-in no `crm-deals`. Gate: a integração falhou 1× em `repair-production-data` (timeout de 60 s, determinístico) por 3.774 funis órfãos `test-tenant-*` acumulados por outras suítes no `leadforge_test`; removidos 3.693 sem negócio vinculado, o teste caiu de 234 s para 6,9 s; build refeito verde. Ollama não usado |
| 2026-11-11 | 017.3d — equipe | **Achados 11.1 itens 2 e 3 corrigidos (valem para a agência também):** `listTeam` listava todo usuário ativo da instalação (a agência via membros de organizações SaaS e vice-versa) e `userHasSpaceAccess` aceitava responsável/executor de outro tenant — os dois agora exigem vínculo ativo com o tenant corrente. `createUser` movido sem mudança de comportamento para `lib/usuarios/create-user.ts` (reexportado), com `createUserInTx` para rodar no `withQuota`; `listTeam` movido para `lib/usuarios/team.ts`; assentos (D35) em `lib/saas-quota/seats.ts`. `EquipeController`: `GET /api/painel/equipe` liberado; `GET/POST /membros` e `PATCH /membros/:id` só para o titular da organização SaaS (agência → 403; ela segue em `/api/painel/usuarios`, sem mudança). Conta criada pelo titular (D39): `colaborador`, humana, `[SAAS_SPACE]`, vínculo `member` — corpo estrito recusa `role`, `kind`, `tenantId`, `spaces`. Criar e religar consomem assento; desligar não apaga; titular não se desliga. Alcance: 68 arquivos, 0 marcadores. Contrato 6 testes (mutação do filtro de vínculo conferida); fixtures de 2 suítes de tarefas ganharam o vínculo que todo usuário real tem desde a I.2 (41 suítes vizinhas verdes, 622) | — | Sem convite nem troca de senha pelo titular neste ciclo (D39). Gate: integração 299/300 — o fixture de `reunioes/repository.integration.test.ts` também criava responsável sem vínculo; corrigido igual, a suíte (84) passou e check-fast + build refeitos verdes. Ollama não usado |
| 2026-11-11 | 017.4a — tarefas | Medição: `tarefas.controller.ts` alcança 160 arquivos / **10 marcadores** (tickets, clientes, arquivos, precificação, usuários). Mesma solução aprovada para negócios: `lib/tarefas/core.ts` (quadro por coluna, ler, criar, editar, mover de status com `completedAt`, excluir) SEM efeito da agência; validação estrita (`core-validation.ts`); controller próprio `tarefas-itens.controller.ts` em `/api/painel/tarefas/itens` (6 rotas), antes do `TarefasController`; plano por `withQuota` no módulo `flow.projetos` (operações `projects.task.update/delete`). Regra "responsável é membro ativo do tenant" extraída para `lib/tenant/members.ts` (usada pelos núcleos de negócio e de tarefa). **Alcance: 64 arquivos, 0 marcadores.** Contrato 5 testes (mutação da validação de negócio conferida): tenant próprio e agência sem alcance (inclusive pela rota da agência); IDOR editar/mover/excluir; responsável/contato/negócio alheios, status de outro espaço e campos da agência (`clientId`, `projectPlanId`, `recurrence`) → 400; `completedAt` ao concluir e limpo ao reabrir; `enforce` em só leitura: criar/editar/mover 409, ler e excluir continuam. 33 suítes de tarefas e CRM verdes (475) | — | Recorrência, cronômetro, projeto e ticket fora do núcleo (D41); a herança de tenant da recorrência da agência segue no repositório dela. Ollama não usado |
| 2026-11-11 | 017.4b — arquivos | `lib/arquivos/core.ts` + `arquivos-itens.controller.ts` em `/api/painel/arquivos/itens` (4 rotas, antes do `ArquivosController`), SEM relatório arquivado, documentação de projeto nem e-mail. Pasta por tenant `tenants/<id>/arquivos/<espaço>/` (nada na pasta da agência); download recusa caminho que não comece pela pasta do tenant (linha forjada com caminho de B, `../` ou pasta legada → 404) e declara o tipo pela EXTENSÃO (nunca pelo `mimeType` gravado), com `nosniff`, CSP e `inline` só para imagem/PDF confirmados pelos bytes (`documentDownloadHeaders`); arquivo sumido do volume → 404 claro. Cota `storageMb` por `withQuota`: `SUM(size)` do tenant em MB inteiros para cima, medido na transação; o arquivo só vai ao disco depois da decisão do plano e é removido se a gravação falhar; excluir (linha + arquivo físico) vale até em só leitura (D42). Operação `files.delete`. **Alcance: 65 arquivos, 0 marcadores.** Contrato 10 testes com volume temporário (mutação da checagem de pasta conferida; corrida estável com `connection_limit=3`): pasta do tenant, B e agência sem alcance (inclusive pela rota de download da agência), cabeçalhos seguros, caminho forjado, sumiço do arquivo, excluir físico, vazio → 400, `enforce` no teto 409 sem gravar nem sobrar arquivo e excluir libera, 3 envios simultâneos no teto 1 MB → só um, só leitura, `shadow` | — | **Achado para a agência (não alterado aqui):** o download da agência (`arquivos.controller.ts`) serve o `mimeType` gravado no upload e sem `nosniff`/CSP — mesmo padrão que o Bug de anexos de ticket; relatar como SEC (registrar em `padrao-de-seguranca.md` na 017.7). Ollama não usado |
| 2026-11-11 | 017.4c — IA negada ao SaaS | `getTenantAiPolicy` devolve IA desligada (sem auto-resposta e sem limite) para tenant de organização SaaS, **mesmo com o kill switch, a auto-resposta e o `aiEnabled` do tenant ligados**; nova `assertAiAllowed(tenantId?)` lança 403 para o SaaS e não faz nada para a agência. A agência segue exatamente pela política de antes. Já valia por desenho (tenant SaaS nasce `aiEnabled=false`; nenhuma rota de IA está liberada); a trava passa a valer na política, para um `aiEnabled` ligado à mão ou uma rota de IA liberada no futuro não abrir a IA da agência (chave, custo e dado) a um cliente SaaS. 4 testes de integração (mutação conferida) | — | Os módulos que só leem o kill switch global (`bio-ai`, `calendario-editorial`, `planejamento-editorial`, `precifica/combo-ai`) são da agência e não são alcançáveis por rota SaaS; a varredura completa de rotas é a 017.5/017.7. Ollama não usado |
| 2026-11-11 | 017.5 — WhatsApp e automações | Sem opt-in. **Achado 6 da 11.1 corrigido:** o callback do n8n (`/api/automacoes/callback`, sem sessão) gravava execução para QUALQUER `automationId`; agora só aceita automação que existe e que NÃO é de tenant de organização SaaS (`isCallbackAutomation`), com a mesma resposta 400 genérica para "inexistente" e "de SaaS" (sem oráculo de ids). Varredura nova: as rotas de painel de WhatsApp e canais são DESCOBERTAS lendo os controllers (rota nova entra sozinha; a varredura falha se achar menos de 10) e chamadas com sessão SaaS e com chave de API de tenant SaaS → 403 (2 × 29); as 9 rotas Next de automações do painel com sessão SaaS → 403; callback × tenant (SaaS e inexistente 400 iguais e sem gravar, agência grava, 503/401 como antes); `triggerAutomationsByType` só dispara automação da agência (a de tenant SaaS nunca sai). 72 testes, 2 mutações conferidas (callback e `@TenantScoped` forçado numa rota de WhatsApp — este só a trava estrutural pega: o handler já exige papel de agência, então são duas camadas) | — | Gateway e sessões de WhatsApp da agência intocados; SEC-007 segue fora do ciclo. Ollama não usado |
| 2026-11-11 | 017.6 — interface `/flow` | `GET /api/flow/conta` (opt-in, `withTenantScope`): por módulo, estado (ativo, só leitura, indisponível, planejado) e, por limite, teto e **uso medido no servidor** (`openDeals`, `users` por `countSeats`, `storageMb`), fim da promoção, `isOwner`; **sem preço, sem id interno, sem campo técnico do resolvedor, métrica sem rótulo não aparece** (`lib/saas-quota/account.ts`). Casa do cliente: `panelAccessFor` manda tenant para `/flow` (rascunho sem tenant continua em `/cadastro/painel`, que agora redireciona o já provisionado, mesmo com o cadastro público desligado). Layout `(flow)/flow` no servidor: tenant entra, agência volta a `/dashboard`, rascunho vai ao cadastro, o resto vê aviso (sem laço); navegação só com módulos que o plano tem. Telas (todas consomem os núcleos liberados, nada de CRM/tarefa da agência): Início, `/flow/crm` (quadro, criar, mover com motivo da perda, excluir com confirmação), `/flow/contatos` (busca, criar, duplicata com "salvar mesmo assim"), `/flow/equipe` (titular cria conta/liga/desliga e vê o assento; membro só vê nomes), `/flow/tarefas`, `/flow/arquivos` (envio multipart, teto de 25 MB, download pela rota segura), `/flow/plano`, `/flow/configuracoes` (reusa `SegurancaCard`). Componentes novos: `PlanNotice` (aviso de limite/só leitura/sem permissão, em `panel/shared`), `FlowShell`, `FlowStates` (carregando, erro com nova tentativa, vazio, `LimitMeter`) e um cliente HTTP que preserva o `code` de plano. Testes: 22 de componente (estados vazio, erro, 403, só leitura, limite, duplicata, multipart; mutação do `disabled` conferida) + 6 de integração da conta (A×B, sem vazamento, IA fora do assento). **Desvio do desenho:** os componentes `CRMBoard`/`DealForm`/`TarefasBoard` da agência NÃO foram reaproveitados por propriedade — importam proposta, precificação, WhatsApp e onboarding e dependem de DTOs da agência; as telas do Flow usam os DTOs dos núcleos (decisão já aprovada para o backend, mesma lógica de "parar e escalar" do plano) | — | **Não visto no navegador e Lighthouse não rodado** (pendências da homologação); sem arrastar-e-soltar (mover por seletor, acessível por teclado). Ollama não usado |
| 2026-11-11 | 017.7 — homologação e portão | `Back_end/src/saas-signup/homologacao-ciclo6.integration.test.ts` (12 testes, ~20 s): **varredura de TODAS as rotas Nest de painel, descobertas lendo os controllers** (400+; falha se achar menos) × {SaaS A, SaaS B, chave de API SaaS, conta sem vínculo}: rota fora da lista → 403 para A e B; chave de API e conta sem vínculo → 403 (ou 429 do limitador) em todas, inclusive as liberadas; rota liberada nunca dá 401 à sessão SaaS nem à agência. **Mutação no guard global acusou 142 rotas.** Rotas Next de painel: as 102 chamam um guard reconhecido (nenhuma esquecida). Percurso A×B nos 5 domínios (o que A cria não aparece para B nem para a agência; B com contagens zeradas). **Sombra sem falso positivo com os números reais do Free** (`internalFlowOfferSnapshot`): uso normal = 0 registros; passar de 10 negócios abertos = exatamente os registros esperados sem bloquear; `enforce` em homologação: o 11º negócio é 409 `PLAN_LIMIT` e o 2º membro no Free (titular 1/1) também, leitura continua. **Matriz cron × tenant:** o único job que varre todos os tenants é o reconciliador de Kickoff (`listActiveTenantIds`) — inclui o SaaS e não escreve nada nele nem na agência (teste); nenhum outro código enumera tenants (teste estrutural); os demais jobs usam o tenant fixo da agência e ignoram o SaaS por construção. **Revisão de segurança** (`padrao-de-seguranca.md`): SEC-014 relatada e ABERTA (download de arquivos da agência serve o `mimeType` do upload sem `nosniff`/CSP; o núcleo SaaS já serve certo); SEC-015 (`listTeam`/`userHasSpaceAccess`), SEC-016 (contato com cliente de outro tenant) e SEC-017 (callback do n8n) resolvidas no ciclo. Fixtures: três suítes de tarefas/reuniões ganharam o vínculo que todo usuário real tem desde a I.2 | — | O gate do ciclo (`make check`) e o CI da `main` vêm no PR final; **pendentes:** conferência no navegador e acessibilidade (Lighthouse) das telas `/flow`, `enforce` só em homologação (nunca em produção neste ciclo). Ollama não usado |
| 2026-11-11 | 017.6/017.7 — conferência no navegador | Playwright (Chromium) contra Next + Nest locais no banco de teste, tenant SaaS descartável (removido ao fim): as 8 telas `/flow` em 1280 e 360 px (tema escuro não existe no produto; a rodada "escuro" era o claro), sem erro de console nem rolagem horizontal; criar/mover/perder/excluir negócio (perda pede motivo), contato com aviso de duplicata, tarefa, envio e download de arquivo, criação de membro, plano sem preço, Tab alcança a navegação, sem sessão `/flow` vai ao login e `/api/flow/conta` dá 401, `/dashboard` com sessão SaaS vai a `/flow`. **Defeito achado:** o download de `arquivos/itens/:id/download` saía como JSON do `StreamableFile` ao rodar o Nest com `tsx` nesta máquina Windows (cabeçalhos certos, corpo errado; o supertest não reproduz). O mesmo ocorre com o modelo CSV da agência (`acessos/import/template`), então **não é do Flow**; causa raiz não encontrada (mesma classe e mesmo módulo no `require`; Node 20 e 24 iguais) e **produção (Linux) não verificada**. O núcleo do Flow passou a `res.set(headers).send(buffer)`, que funciona nos dois ambientes | — | **Lighthouse/axe não rodados** (acessibilidade só por teclado e rótulos). Ollama não usado |
| 2026-11-11 | Fechamento do Ciclo 6 | SEC-014 resolvida; `StreamableFile` do núcleo de arquivos trocado por `res.send`; testes de corrida com pool de 3 (`test/pool-limit.ts`) fortalecidos e provados por mutação; matriz de atores completa (rascunho/Hub, admin, Master, chave de agente); invariante de contagens da agência; botões primários do Flow em `primaryContrast`; Lighthouse mínimo 98, axe 0 violação, `enforce` homologado em ambiente isolado; plano de publicação (seção 17); critérios 1 a 12 na seção 15 | — | Gate verde. **Dependem do dono:** aprovação do `enforce` (D36), publicação, e conferir em produção o modelo CSV (dúvida do `StreamableFile`). Tema escuro não existe no produto. Ollama não usado |
