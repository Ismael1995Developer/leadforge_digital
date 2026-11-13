# Feature-030 — Acesso do Master aos três sistemas e telas de entrada

| Campo        | Valor                                                              |
| ------------ | ------------------------------------------------------------------ |
| Status       | Implementada (2026-11-13)                                          |
| Área         | Front_End / Back_end / saas/legispro                               |
| Branch       | `feat/feature-030-acesso-master`                                   |
| Criado em    | 2026-11-12                                                         |
| Responsável  | dono (pedido) / Claude (execução)                                  |
| Relacionados | Feature-024/026 (Legispro), `cybersecurity/padrao-de-seguranca.md` |

## 1. Objetivo

O Master da LeadForge entra no **LeadForge Digital**, no **LeadForge Flow** e
no **Legispro** com a mesma conta, em modo de suporte/administração. Cada
sistema tem a própria tela de entrada para o cliente.

## 2. Escopo

- **Entra:** tela de login própria do Legispro e do Flow; entrada do Master em
  qualquer organização (modo suporte, com trilha); troca entre sistemas.
- **Fica de fora:** SSO para clientes; troca de provedor de autenticação.

## 3. Fluxo atual (auditoria inicial)

- O Legispro tem `saas/legispro/src/app/login/page.tsx` (conta própria, banco
  próprio); não há vínculo com a conta Master da LeadForge.
- O login do Flow é o `/login` do painel da LeadForge (`Front_End/src/app/login`).
- A plataforma já fala com o Legispro por `x-platform-secret`
  (`Back_end/src/lib/saas-legispro-bridge`).

## 4. O que já existe e será reutilizado

| Necessidade               | Existente                                            | Decisão                                    |
| ------------------------- | ---------------------------------------------------- | ------------------------------------------ |
| Segredo servidor→Legispro | `x-platform-secret`, rotas `/api/platform/*`         | Estender com rota de "entrada de suporte"  |
| Sessão do painel          | auth da LeadForge                                    | Usar como origem da identidade Master      |
| Tela de login             | `Front_End/src/app/login`, `saas/legispro/.../login` | Estender, sem duplicar o formulário        |
| Trilha                    | `logCommercialEvent` / auditoria existente           | Reutilizar para registrar a entrada        |

## 5. Arquitetura proposta

Entrada de suporte por **token curto de uso único**: o Master, logado na
LeadForge, pede ao servidor um token assinado (HMAC, 60 s, uso único, escopo de
uma organização); o Legispro valida com o segredo da plataforma e abre uma
sessão de suporte **somente leitura** (decisão do dono) e **trilha de auditoria** (quem entrou, em
qual organização, quando). Sem senha compartilhada. Alternativa descartada:
replicar o usuário Master em cada app (credencial duplicada).

## 6. Regras de negócio e segurança

Só o Master (titularidade comprovada) gera o token; vale para uma organização;
expira e não se repete; toda ação em modo suporte é registrada; sem
escalonamento de papel; segredo só em variável de ambiente; 2FA do Master
exigido antes de gerar o token. Seguir `cybersecurity/padrao-de-seguranca.md`.

## 7. Dados e migrations

LeadForge: registro das entradas de suporte (ou reuso da auditoria, se
atender). Legispro: registro da sessão de suporte. Migrations aditivas; a
definir na 030.2.

## 8.1 UX/UI e performance

Login do Legispro e do Flow com a marca de cada um e recuperação de senha; no
painel da LeadForge, ação "Entrar como suporte" na ficha da organização; faixa
visível "Modo suporte" enquanto ativo.

## 9. Etapas de entrega

| Etapa | Objetivo                                                        | Risco             |
| ----- | --------------------------------------------------------------- | ----------------- |
| 030.1 | Tela de entrada própria do Legispro e do Flow                   | Baixo             |
| 030.2 | Token de suporte (geração, validação, uso único, auditoria)     | Alto (segurança)  |
| 030.3 | "Entrar como suporte" na ficha da organização + faixa de aviso  | Médio             |

## 10. Validação

Unitários do token (expiração, replay, escopo errado); integração com banco;
revisão de segurança; conferência no navegador.

## 11. Decisões do dono (2026-11-12)

1. **404 no login do Legispro — causa (auditoria):** o Legispro é um app
   separado (`saas/legispro`). O `/login` dele redireciona para
   `/painel/login`, que responde 200 quando o app está de pé. No LeadForge
   não existe rota `/painel/login`, então quem chega lá pelo domínio da
   LeadForge cai no 404. Além disso: a página `/legispro` do site só mostra o
   botão "Entrar" se `PUBLIC_LEGISPRO_APP_URL` estiver definida (não está no
   `.env` local), e o `npm run dev` do Legispro usa a porta 3000, a mesma do
   painel da LeadForge (rodar os dois ao mesmo tempo colide).
2. O Master **escolhe a organização antes** de entrar.
3. Em modo suporte o Master **só vê** (somente leitura); nenhuma escrita.

Em aberto: nenhum bloqueante. A 030.1 inclui definir a URL do app (env
pública), uma porta própria para o dev do Legispro e o botão "Entrar" levando
ao `/painel/login`.

## 11.1 Desenho técnico (auditoria de 2026-11-13)

**Flow (LeadForge):** quem entra em `/flow` é decidido por
`resolveActorTenancy` (`Back_end/src/lib/tenant/actor-tenancy.ts`), usado no
layout do Flow e no `auth-guard`. O Master é "agência" e volta ao painel.

- Tabela `SupportSession` (masterUserId, organizationId, tenantId, motivo,
  `expiresAt` = 60 min, `endedAt`, criado por quem/quando). Cookie
  `lf_support` HttpOnly com o id assinado (HMAC com `AUTH_SECRET`).
- Ação "Entrar como suporte" na ficha da organização (Gestão SaaS): só Master
  com 2FA; grava a sessão e a trilha; abre `/flow`.
- `resolveActorTenancy`: Master **com sessão de suporte válida** (cookie
  confere, não expirada, não encerrada) resolve para o tenant da organização,
  marcado `support: true`. Sem cookie válido, nada muda.
- **Somente leitura em duas camadas:** o middleware do Next recusa (403)
  qualquer `POST/PUT/PATCH/DELETE` em `/api/**` enquanto o cookie existir
  (exceto sair do modo suporte e o próprio login/logout); o guard global do
  Nest repete a recusa, para o caso de a API ser chamada sem passar pelo Next.
- Faixa "Modo suporte — somente leitura · Sair" no topo do Flow.

**Legispro:** sessão por JWT em cookie; Master da plataforma é a allowlist
`PLATFORM_ADMIN_USER_IDS` (`src/lib/tenant/context.ts`).

- A LeadForge emite um token de uso único (HMAC com o segredo da plataforma,
  60 s, `jti`, slug do escritório, e-mail do Master) e redireciona para
  `/api/platform/support/enter` do Legispro.
- O Legispro confere assinatura, validade e `jti` não usado (tabela
  `SupportEntry`), abre sessão do usuário Master da plataforma com
  `supportTenantId` e `readOnly: true` no JWT; `resolveTenantContext` aceita o
  tenant do suporte só para usuário da allowlist; toda escrita é recusada
  enquanto `readOnly`.

## 12. Andamento

| Data       | Etapa | Entregue      | PR  | Observação                   |
| ---------- | ----- | ------------- | --- | ---------------------------- |
| 2026-11-12 | —     | Plano escrito | —   | Aguardando respostas do dono |
| 2026-11-12 | —     | Decisões do dono e causa do 404 registradas | — | Legispro local testado em http://localhost:3200/painel/login (200) |
| 2026-11-13 | 030.1–030.3 | LeadForge: `SaasSupportSession` (migration `20261125120000`), `lib/saas-master-access` (cookie `lf_support` assinado, sessão 60 min conferida no banco e no Master com 2FA; emissor do token do Legispro), `requireTenantAuth` aceita a sessão só para Master, layout do Flow com faixa "Modo suporte", middleware recusa escrita com o cookie, rotas `/api/saas/suporte` e `/sair`, botão "Entrar como suporte" na ficha da organização; links do site com `PUBLIC_PAINEL_URL`. Legispro (PR #14): `/api/platform/support/enter`, `SupportEntry` de uso único, sessão de 1 h somente leitura (middleware + `requirePermission`), faixa no painel, dev na 3200, fix do BOM na migration `20261112181000` | — | Testes: unidade (guard, trava, token), integração (5 LeadForge, 2 Legispro). Variáveis: `LEGISPRO_PUBLIC_URL` (LeadForge) e `PLATFORM_ADMIN_USER_IDS` (Legispro, com o mesmo e-mail do Master) |
