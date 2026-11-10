# Bug-021 — Conta do cadastro Free alcança dados da agência

| Campo       | Valor                                                                                  |
| ----------- | -------------------------------------------------------------------------------------- |
| Status      | Corrigido para conta SEM tenant (017.0, #523) e COM tenant próprio (I.2, #526, negação por padrão); I.2 mergeada e ainda não publicada (produção em `e4d244dc`); opt-in por rota pendente na I.3 (Feature-017, seção 14.7) |
| Gravidade   | S1 (dado da agência exposto a conta externa)                                          |
| Tipo        | Defeito antigo (desde a Feature-013)                                                   |
| Área        | Back_end                                                                               |
| Branch      | `fix/bug-021-cadastro-isolamento` (ou etapa 017.0 da Feature-017)                       |
| Aberto em   | 2026-11-07                                                                             |
| Relacionado | Feature-013, Feature-014, Feature-017 (etapa 017.0), `cybersecurity/contas-saas.md`    |

## 1. Relato

Esperado: a conta criada pelo cadastro público (Free), sem vínculo com tenant,
não lê nem grava nada da agência. O cabeçalho de
`Back_end/src/lib/saas-signup/isolation.ts` e o teste
`isolation.contract.integration.test.ts` afirmam isso.

Encontrado na auditoria do Ciclo 6 (Feature-017): o bloqueio só existe dentro
de `getCurrentTenantId()`. Repositório que fixa o tenant e resolve só o espaço
nunca chama essa função. A conta do cadastro alcança o espaço `marketing` do
tenant `leadforge` por esses caminhos.

## 2. Reprodução

**Por leitura de código.** Não foi executado nesta auditoria. O teste que
reproduz faz parte da correção:

1. Com a flag ligada no ambiente de teste, criar a conta por
   `registerPublicSignup` (usuário `colaborador`, `spaces: []`, com
   `SaasSignupDraft`, sem `TenantMembership`).
2. Com a sessão dessa conta, chamar `GET /api/painel/acessos` no Nest.
3. Esperado: 403. Previsto pelo código: 200, com a lista e as estatísticas do
   cofre de acessos do `leadforge`/`marketing`.

```
node scripts/run-with-test-env.mjs npx vitest run Back_end/src/saas-signup/isolation.contract.integration.test.ts --maxWorkers=1
```

O teste atual cobre só `/api/painel/notificacoes`. A correção acrescenta as
rotas da seção 6.

## 3. Evidências

| Verificação | Resultado |
| ----------- | --------- |
| `Back_end/src/acessos/acessos.controller.ts:91-112` | `listar` só exige identidade (`usuarioAutenticado` → `getRequestPrincipal`) |
| `Back_end/src/lib/acessos/repository.ts:15,47-53,189-192` | `TENANT_ID = "leadforge"` fixo + `getActiveSpaceId()`. Não chama `getCurrentTenantId` |
| `Back_end/src/lib/spaces/server.ts:34-40,74-83` | colaborador sem espaço recebe `[DEFAULT_SPACE]` = `marketing`; não há checagem de conta de cadastro |
| `Back_end/src/lib/saas-signup/repository.ts:39-41` | a conta nasce `colaborador` com `spaces: []` |
| `Back_end/src/lib/tenant/context.ts:21` | único ponto que chama `signupSessionBlocksAgencyTenant` (fora o login) |
| `Back_end/src/platform/auth.guard.ts` | o guard global do Nest só chama `requireAuth` |
| `grep -rl 'const TENANT_ID = "leadforge"' Back_end/src/lib` | 68 arquivos fora de teste |
| `Front_End/src/middleware.ts` | redireciona só `/dashboard*`; não cobre `/api/*` |
| `GET /api/painel/acessos/:id` | recusado só por acaso: a auditoria do acesso chama `getCurrentTenantId()` (controller l.305) depois de montar o DTO com a senha decifrada |

## 4. Causa raiz

A Feature-013 isolou a conta do cadastro no ponto que resolve o **tenant**
(`getCurrentTenantId`), supondo que todo acesso a dado passasse por ele. Os
repositórios mais antigos não passam: fixam o tenant e resolvem só o
**espaço** (`getActiveSpaceId`). Para colaborador sem espaço, o espaço cai no
padrão `marketing`, em vez de recusar.

## 5. Correção

Menor correção, em dois pontos centrais, sem tocar os 68 repositórios:

1. **`AuthGuard` global do Nest:** conta de cadastro sem vínculo recebe 403 em
   toda rota não pública. Nenhuma rota Nest serve o cadastro. Cadastro, 2FA
   (`/api/painel/conta/2fa/*`), Hub (`/api/hub/*`) e assinaturas
   (`/api/saas/assinaturas/*`) são rotas Next e não passam por esse guard.
2. **`getActiveSpaceId` e `getAllowedSpaceIds`:** para a mesma conta, lançam
   `ForbiddenError` em vez de devolver `marketing`. Isso cobre as rotas Next
   com `requireAuth` e repositório de tenant fixo (`cartoes`, `ferramentas`,
   `cupons`, `combos`, `servicos`, `site-packages`, `campanhas/*`,
   `automacoes/*`, `dashboard`).

A checagem reutiliza `signupSessionBlocksAgencyTenant`, memorizada por
requisição no contexto existente para não somar consultas. Conta legada (sem
rascunho) e agência ficam inalteradas.

**Teste que reproduz:** estender `isolation.contract.integration.test.ts` com
uma varredura das rotas `/api/painel/*` do Nest e das rotas Next de tenant fixo
citadas. A sessão de cadastro deve receber 403 em todas, e 200 em cadastro,
2FA, Hub e assinaturas.

## 6. Alcance

- Todo repositório com tenant fixo que resolve espaço pela sessão. Exemplos:
  - acessos, clientes, projeto solar;
  - KPIs do dashboard, papéis, onboarding;
  - arquivos, automações, fluxos do WhatsApp.
- **Dados afetados:** nenhum dado conhecido. A rota de cadastro responde 404
  com a flag desligada (homologação da Feature-013). Confirmar na VPS:
  - `SAAS_PUBLIC_SIGNUP` ausente;
  - nenhuma linha em `SaasSignupDraft` (consulta read-only enviada ao dono).
- **Contenção até a correção:** não ligar `SAAS_PUBLIC_SIGNUP` em nenhum
  ambiente com dados reais.

## 6.1 Reprodução e correção (2026-11-07, etapa 017.0)

Reproduzido em `leadforge_test`, antes da correção, com uma conta criada por
`registerPublicSignup`:

| Superfície | Antes | Depois |
| ---------- | ----- | ------ |
| Rotas GET do Nest (`/api/*`, protegidas) | 61 respondiam 200/400/404 (cofre `/api/painel/acessos` com 200) | todas 403 |
| Rotas Next `/api/painel/**` (todos os métodos) | 38 abertas (cartões, cupons, combos, serviços, ferramentas, site-packages, automações, campanhas, dashboard, relatórios) | todas 403 |
| `getActiveSpaceId` / `getAllowedSpaceIds` | devolviam `marketing` | `ForbiddenError` |

Lacunas que o espaço sozinho não fechava (rota sem tenant nem espaço), fechadas
com `requireAgencyAuth` (`auth-guard.ts`): `automacoes/n8n` (workflows da
agência), `configuracoes/datas-comemorativas` (tenant fixo, sem espaço),
`servicos/[id]/atividades` (por id, sem tenant) e `campanhas/{metas,orcamento,analytics}`
(leitura por `clientId`).

Correção entregue (menor possível, sem tocar os 68 repositórios):

1. `lib/saas-signup/guard.ts` (novo, único): `assertNotSignupAccount`, memorizado
   por requisição; falha de leitura propaga (falha fechada).
2. `AuthGuard` global do Nest: recusa a conta de cadastro sem vínculo.
3. `getActiveSpaceId` e `getAllowedSpaceIds`: recusam a mesma conta.
4. `getCurrentTenantId` passa a usar o mesmo helper (mesma mensagem).
5. `requireAgencyAuth` nas 6 rotas Next acima.

Não alterado: `requireAuth` (cadastro, 2FA, Hub e assinaturas seguem nele; as
rotas de assinaturas, Hub e 2FA continuam atendendo a conta — testado).
Inversão do padrão do `requireAuth` para negar por padrão em todo o Next fica
para a 017.7, junto da varredura rota × direito.

Testes: `saas-signup/isolation.contract.integration.test.ts` (9) e
`isolation.next-routes.integration.test.ts` (3). Cobrem: varredura Nest e Next,
escrita válida recusada sem gravar, agência (admin e colaborador legado)
mantida, vínculo posterior libera, sessão inativa/expirada/adulterada → 401,
tenant/espaço/organização vindos do cliente ignorados.

**Pendente (produção):** confirmar `SAAS_PUBLIC_SIGNUP` ausente e zero linhas em
`SaasSignupDraft` (consulta read-only pelo dono; sem acesso nesta sessão).

## 6.2 Validação final (2026-11-09)

**Gate.** `make check` terminou com exit code 0 (291 arquivos, 3.897 testes) no
commit `38a82aa5`. Depois dele só entraram testes e documentação, validados
em foco (201 testes das áreas afetadas, tsc, ESLint e Prettier limpos).

**Rotas Next fora de `/api/painel`.** Inventariadas todas as que usam guard de
sessão. A varredura passou a cobrir `social-publications/**` e `email/send`:
todas recusam a conta (403), pois usam `getActiveSpaceId`/`getCurrentTenantId`
ou `requireAdmin`. Fora da varredura, por desenho: `auth/cadastro`, `hub`,
`saas/assinaturas` e `painel/conta` (servem a conta e usam `requireSessionAuth`),
`public/*`, `internal/*`, `machine/*` (token ou segredo próprio) e
`trust-device` (dispositivo da própria conta).
Observação (fora do Bug-021): `GET /api/email/send` é público e informa se o
SMTP está configurado. Não é dado da agência; registrar como SEC se o dono
quiser fechar.

**Autorizações específicas comprovadas** (`isolation.tenant-proprio…`): Master
passa em `/api/painel/saas/catalogo`; admin comum e conta do cadastro, não;
colaborador legítimo mantém CRM e cofre; conta com tenant próprio não lê nem
altera negócio da agência nem de outra organização (404, dado intacto) e não
vê notificação da agência. Client Hub: a conta do Hub é uma conta de cadastro,
portanto já é recusada no Nest; no Next, o escopo vem do vínculo aceito
(`hub.integration.test.ts` e `projects.integration.test.ts` passam).

### BLOQUEADOR DA 017.2 — conta com tenant próprio alcança rotas de tenant fixo

`assertNotSignupAccount` só bloqueia conta **sem** vínculo ativo com tenant.
Quando a 017.2 criar `Tenant` + `TenantMembership` para a organização SaaS, a
conta deixa de ser bloqueada, e as rotas que fixam `leadforge` (os 68 `const
TENANT_ID = "leadforge"`) passam a atendê-la. Provado em teste: com tenant
próprio, `GET /api/painel/acessos`, `/clientes`, `/equipe` e `/projetos`
respondem 200 (o teste `it.fails` "rotas de tenant fixo recusam a conta com
tenant próprio" registra isso e fica vermelho quando for corrigido).
As rotas que usam o tenant do contexto (CRM, notificações) já isolam bem.

**Recomendação mínima (sem refatorar a autorização):**

1. **Pré-condição:** a 017.2 não pode criar `TenantMembership` de organização
   SaaS antes de este guard existir.
2. **Guard por padrão, não por lista:** no `AuthGuard` do Nest e em
   `getActiveSpaceId`/`getAllowedSpaceIds`, trocar o critério "sem vínculo" por
   "sem vínculo ativo com o tenant da agência" (`getDefaultTenantId()`) para
   conta de cadastro. `getCurrentTenantId` continua devolvendo o tenant próprio.
3. **Opt-in explícito:** rota/módulo adaptado ao tenant do contexto (os do Free:
   CRM, clientes, projetos, tarefas, analytics) declara isso (decorator no Nest,
   `requireTenantAuth` no Next) e só então atende a conta SaaS. Cada módulo sai
   da negação ao trocar o `TENANT_ID` fixo, na ordem da 017.2.
4. **Aceite:** o `it.fails` vira `it`; A×B por rota do Free; varredura inalterada.

Se o item 2 exigir mudar o contrato de `getActiveSpaceId` para o resto do
sistema, parar e escalar ao Opus (arquitetura de autenticação).

## 6.3 Fusão e PR (2026-11-09)

O PR #523 (`Feature-017.0 fix(saas)…`) foi mergeado na `main` em
2026-11-08 (`e4a676bc`), com o commit `38a82aa5`. O `gh pr create` desta sessão
falhou com "No commits between main and branch" porque a branch já estava
integralmente na `main` (`git merge-base --is-ancestor` confirma). Os testes
da validação final (`isolation.tenant-proprio…`, extensão da varredura) e as
seções 6.2 e 6.3 **não** estão no #523 e seguem na árvore de trabalho.

## 6.4 Etapa I.1 — classificador de tenancy (2026-11-09)

`Back_end/src/lib/tenant/actor-tenancy.ts`: `resolveActorTenancy(principal)`
devolve `agency`, `tenant` ou `denied` (com motivo). **Não está ligado a nada**:
`requireAuth`, `AuthGuard`, layout, login e middleware seguem como estavam; um
teste estrutural falha se algum arquivo de produção o importar. Nunca lança,
lê o banco numa consulta e memoriza só dentro da requisição.

Regras (o banco é a única autoridade; `role`, `tenantId` do JWT, cookies e
espaço são ignorados):

| Situação | Resultado |
| -------- | --------- |
| Master (`admin` + `isMasterAdmin` + ativo, relido no banco) | `agency` |
| Um vínculo ativo na agência | `agency` |
| Um vínculo ativo em outro tenant | `tenant` |
| Dois ou mais vínculos ativos (inclui agência + SaaS) | `denied` |
| Só vínculo inativo ou de tenant inativo | `denied` |
| Rascunho sem vínculo | `denied` |
| Rascunho + vínculo da agência | `denied` (ambíguo) |
| Sem vínculo e sem rascunho (qualquer data de criação) | `denied` |
| Idem, criada antes de 2026-07-29 21:00 UTC **e** com `allowLegacyByCreationDate: true` | `agency` (legada) |
| Chave de API: agente de IA ativo com vínculo ativo no tenant **da chave** | `agency` ou `tenant` |
| Sessão de agente de IA, usuário inativo/inexistente, erro de banco, config em branco | `denied` |

**Decisão sobre conta legada.** A migration `20260729210000` criou vínculo em
`leadforge` para todo usuário então existente. Por isso conta anterior a ela e
sem nenhum vínculo indica vínculo apagado, não identidade de agência:
`createdAt` sozinho **não é prova**. A compatibilidade legada vem **desligada**
(`allowLegacyByCreationDate`, padrão `false`) e `resolveActorTenancy` nunca a
liga; a I.2 só pode ligá-la depois da I.0 listar as contas reais e o dono
confirmá-las. O fallback atual de `getCurrentTenantId` (cai no padrão) é mais
frouxo que o classificador, de propósito.

**Limites e bloqueadores para a I.2:**

- `tenant` significa "um vínculo ativo em tenant que não é a agência". Provar
  que é um tenant **operacional de SaaS** exige o vínculo
  `SaasOrganization`→`Tenant` (D33, 017.2); hoje não há onde ler isso.
- Revisão de segurança (I.1): achado corrigido. A data de criação concedia
  `agency` sozinha; agora é opt-in desligado.
- Antes de ligar: o dono roda a consulta somente leitura (I.0) e informa
  quantos usuários da agência têm 2+ vínculos ativos, só vínculo inativo,
  rascunho + vínculo da agência, ou nenhum vínculo (por data de criação).
  Todos ficam `denied` pela I.2.
- Fora de contexto do Nest (rotas Next) não há memoização: uma consulta por
  chamada. Avaliar `cache()` do React na I.2.
- O classificador não autentica nem confere revogação/validade de chave:
  espera um principal de `getRequestPrincipal()`.
- Testes das suítes existentes que criam usuário sem vínculo (e recente)
  passarão a `denied` na I.2; precisam de vínculo ou `createdAt` legado.

Testes: `actor-tenancy.test.ts` (33, decisão pura) e
`actor-tenancy.integration.test.ts` (25, Postgres real: agência, SaaS A e B,
cadastro, Hub, legadas, Master × `isMasterAdmin()`, chaves, vínculos
inativos e múltiplos, revogação, memoização, erro de banco).

## 6.5 Próximas etapas (plano mestre, 2026-11-09)

O detalhe está só na Feature-017, seção 14.7, para não duplicar:

- **I.0:** consulta somente leitura na VPS, já escrita e testada no
  `leadforge_test`.
- **I.2:** negação por padrão: só `agency` passa; `requireAccountAuth` para
  as rotas da própria conta.
- **I.3:** opt-in por rota (`@TenantScoped()`, `requireTenantAuth()`) e trava
  estrutural de imports.

O `it.fails` desta seção segue falhando como esperado (rodado em
2026-11-09).

Dois achados novos agravam o bloqueador, e a I.2 os neutraliza:

- Achado 11: o dono de qualquer tenant cria usuário `admin` global, e
  `requireAdmin` não é escopado.
- Achado 12: a marca `saasSignup` do JWT some quando a conta ganha tenant.

## 6.6 Evidência I.0 e decisão D38 (2026-11-09)

**Fonte: relatório externo** da auditoria somente leitura na VPS, feita pelo
proprietário em 2026-11-09. Não foi reexecutada nem verificada de forma
independente nesta etapa; os números abaixo são o que foi informado.

- 12 usuários com membership ativa na agência.
- 0 contas sem vínculo ou com vínculos ambíguos/inativos.
- 0 organizações SaaS provisionadas.
- 9 chaves de API ativas, sem impacto esperado.
- Tenant `leadforge` ativo.
- Cadastro e billing real desativados.

**D38 (decidida):** nenhuma conta sem vínculo recebe acesso à agência por data
de criação (`allowLegacyByCreationDate = false`).

## 6.7 Pré-deploy da I.2 (2026-11-10)

**Parecer: APTO**, condicionado às duas conferências da VPS abaixo. Nada foi
publicado; o deploy segue manual (`main.yml`) e é decisão do dono.

- **SHA a publicar:** `6f87b811` (merge do #526), CI da `main` verde. Entre
  `e4d244dc` (produção; `:latest` = `:e4d244dc` nas duas imagens) e ele há só
  a I.2: sem migration, sem schema, sem `middleware`, `auth.ts`, login,
  entrypoint, Dockerfile ou dependência.
- **Serviços afetados:** `frontcode` (rotas Next e layout do painel) e
  `leadforge_api` (`AuthGuard`). `wpp-gateway`, `prospect-scraper-worker` e
  `postgres` não mudam.
- **Cadastro e cobrança continuam fechados:** cobrança `off` por código com
  `NODE_ENV=production` (`saas-billing/mode.ts`); cadastro depende de
  `SAAS_PUBLIC_SIGNUP`, que o deploy não altera.
- **403 indevido:** passa quem é Master ou tem um único vínculo ativo com a
  agência; usuário criado pelo painel ganha o vínculo na mesma transação; chave
  de API passa com agente de IA e vínculo vivo no tenant da chave. Com a I.0
  (12 contas da agência, 0 nas classes de risco, 9 chaves sem impacto), não há
  conta legítima prevista para negação.
- **Conferências do dono na VPS (somente leitura), antes do deploy:**
  1. o `leadforge_api` (projeto compose à parte) tem o rótulo do Watchtower;
     sem ele, publicar o api com `up -d` do projeto `leadforge-api`;
  2. `DEFAULT_TENANT_ID` ausente ou `leadforge` nos dois containers (vazia =
     500 geral = **BLOQUEADO**); `SAAS_PUBLIC_SIGNUP` desligado;
  3. containers saudáveis e 0 migrations pendentes ou com falha.
- **Rollback só por imagem, sem restaurar banco:** `:latest` de volta para
  `:e4d244dc…` nas duas imagens (Watchtower desfaz), ou `IMAGE_TAG` /
  `API_IMAGE_TAG` fixos em `e4d244dc…` na VPS. Gatilhos: 403 ou "Acesso
  indisponível" para conta da agência, chave legítima falhando, 500 com
  "Autorização indisponível".
- **Depois do deploy:** digest de `:latest` = `:6f87b811…` e buildId novo;
  login da agência com dados no painel; Master em Configurações › SaaS; 2FA;
  uma chamada real por chave de API; 30 min de logs sem pico de 403,
  `config_error` ou `lookup_failed`.

## 7. Andamento

| Data | O que aconteceu | PR |
| ---- | --------------- | -- |
| 2026-11-07 | Encontrado na auditoria da Feature-017; registrado sem correção | — |
| 2026-11-07 | Reproduzido e corrigido na árvore (017.0); testes de contrato; sem commit | — |
| 2026-11-09 | Gate verde (exit 0); validação final; bloqueador da 017.2 registrado | — |
| 2026-11-09 | Etapa I.1: classificador `resolveActorTenancy`, sem ligação; 58 testes | — |
| 2026-11-09 | I.1 mergeada (#525) e publicada (CD de `e4d244dc`), inerte; plano da I.0 a I.3 na Feature-017, seção 14 | #525 |
| 2026-11-09 | I.2: classificador ligado (negação por padrão); `it.fails` virou `it`; testes verdes; evidência I.0 (relatório externo) e D38 registradas na seção 6.6 | #526 |
| 2026-11-09 | I.2 mergeada (`6f87b811`); CI da `main` verde. Não publicada | #526 |
| 2026-11-10 | Pré-deploy da I.2: **APTO** condicionado (seção 6.7); sem migration nem schema entre `e4d244dc` e `6f87b811` | — |
| 2026-11-10 | I.3: liberação explícita por rota (`@TenantScoped()`, `withTenantScope`) com lista versionada vazia e trava estrutural; tenant SaaS só passa em rota marcada, com tenant do banco e `SAAS_SPACE`; `make check` verde; sem commit (Feature-017, Andamento) | — |
