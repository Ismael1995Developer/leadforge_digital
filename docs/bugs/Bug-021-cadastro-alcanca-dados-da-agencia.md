# Bug-021 — Conta do cadastro Free alcança dados da agência

| Campo       | Valor                                                                                  |
| ----------- | -------------------------------------------------------------------------------------- |
| Status      | Corrigido na árvore (017.0), sem commit; produção por confirmar                        |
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

## 7. Andamento

| Data | O que aconteceu | PR |
| ---- | --------------- | -- |
| 2026-11-07 | Encontrado na auditoria da Feature-017; registrado sem correção | — |
| 2026-11-07 | Reproduzido e corrigido na árvore (017.0); testes de contrato; sem commit | — |
