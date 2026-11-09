# Bug-021 — Conta do cadastro Free alcança dados da agência

| Campo       | Valor                                                                                  |
| ----------- | -------------------------------------------------------------------------------------- |
| Status      | Corrigido para conta SEM tenant (017.0, commit 38a82aa5); BLOQUEADOR aberto para conta COM tenant (017.2) |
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

## 7. Andamento

| Data | O que aconteceu | PR |
| ---- | --------------- | -- |
| 2026-11-07 | Encontrado na auditoria da Feature-017; registrado sem correção | — |
| 2026-11-07 | Reproduzido e corrigido na árvore (017.0); testes de contrato; sem commit | — |
| 2026-11-09 | Gate verde (exit 0); validação final; bloqueador da 017.2 registrado | — |
