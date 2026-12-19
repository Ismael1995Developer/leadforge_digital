# Feature-076 — Login social (Google e Microsoft) e cadastro simplificado

| Campo        | Valor                                                                                                                         |
| ------------ | ----------------------------------------------------------------------------------------------------------------------------- |
| Status | Em execução (076.0 a 076.3 mescladas na main pelo PR #725; 076.4 a 076.7 em commit local, sem push; 076.8 feita nos dois repositórios, sem commit). Primeira versão: só Google |
| Área         | Front_End + Back_end + database + legispro                                                                                    |
| Branch       | `feat/feature-076-login-social` (aqui e no repo legispro)                                                                     |
| Criado em    | 2026-12-18                                                                                                                    |
| Responsável  | dono (pedido) / Claude (execução)                                                                                             |
| Relacionados | Feature-033.D2 (entrada do titular), 036 (checkout-ticket), 049 (maioridade), 074 (teste de 7 dias), 075 (preços); `contas-saas.md` |

## 1. Objetivo

Hoje, para entrar na LeadForge e no LegisPro, a pessoa cria e-mail e senha e
confirma um código. Isso atrapalha a chegada de clientes novos, que em geral
vêm pelo teste de 7 dias do LegisPro. A feature permite cadastrar e entrar com
**Google** e **Microsoft**, sem senha para quem usa só o provedor, e mantém o
cadastro tradicional, a recuperação de senha, o 2FA, o Turnstile, o aceite dos
termos e da maioridade, o RBAC, o isolamento entre tenants, o bloqueio de
agentes de IA, a regra do teste gratuito e os eventos de conversão.

## 2. Escopo

- **Entra:** login e cadastro com Google e Microsoft na LeadForge; vincular e
  desvincular provedores na área de Segurança; registro que impede um segundo
  teste gratuito (para todos os cadastros); botões no login do LegisPro que
  passam pela LeadForge (titular do escritório); provedores ligados um a um
  por configuração.
- **Primeira versão (decisão de 2026-12-19): só Google.** A Microsoft fica
  no código, testada e desligada (`SOCIAL_LOGIN_MICROSOFT_ENABLED=false`),
  e não bloqueia a conclusão da 076. Ela será ligada depois, em liberação
  própria.
- **Fica de fora:** OIDC nativo no LegisPro para a equipe do escritório (fase
  2 opcional, outra feature); Google One Tap; outros provedores (a estrutura
  comporta, cada um é uma entrada nova no registro); ativar o 2FA do LegisPro;
  SEC-002 e SEC-005.

### Decisões do dono

| Data       | Decisão                                                                                                                                                                                                                 |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 2026-12-18 | Identidade **centralizada na LeadForge**. O LegisPro ganha botões que passam pela ponte "Entrar com LeadForge" (Feature-033.D2), só para o titular. A equipe do LegisPro continua com e-mail e senha                     |
| 2026-12-18 | Microsoft: endpoint `common` (contas pessoais e corporativas)                                                                                                                                                            |
| 2026-12-18 | O registro contra teste repetido vale para **todos** os cadastros (senha, Google e Microsoft), com backfill a partir das concessões existentes. Muda a regra da Feature-074                                                |
| 2026-12-18 | Master, equipe interna da agência e agentes de IA **não** usam login social                                                                                                                                              |
| 2026-12-18 | Conta externa identificada por **emissor + identificador estável do provedor**. **Domínio corporativo não comprova a titularidade do e-mail**                                                                            |
| 2026-12-18 | Worktrees independentes para a 076, autorizados pelo dono, sem mexer no checkout da 075 (exceção à regra "sem `git worktree`" do `CLAUDE.md`)                                                                           |
| 2026-12-19 | **Primeira versão só com Google** (login e cadastro). A implementação da Microsoft fica preservada, com `SOCIAL_LOGIN_MICROSOFT_ENABLED=false`, e não bloqueia a conclusão da 076 |
| 2026-12-19 | O cliente OAuth do Google Cloud e as variáveis de produção **já foram configurados pela FORGE**. Callback autorizado: `https://leadforgedigital.com.br/api/auth/callback/google`. As credenciais não são pedidas nem expostas (nem em documento, log ou teste) |
| 2026-12-19 | `SOCIAL_LOGIN_GOOGLE_ENABLED=false` em produção até a homologação e a autorização de publicação |
| 2026-12-19 | Botão de provedor desligado **não aparece**. A falta das credenciais da Microsoft não pode impedir o Google                                                                                                              |

## 3. Fluxo atual

### LeadForge

- **Login:** `Front_End/src/auth.ts:130`, `Credentials`. Zod → rate limit por
  e-mail e IP (`consumeSharedRateLimit`, Postgres `RateLimitBucket`) →
  Turnstile (`verifyTurnstile`) → `prisma.user.findUnique` → `active`,
  `emailVerifiedAt`, `canLoginWithPassword` (só `kind === HUMAN`) → bcrypt →
  2FA com dispositivo confiável e step-up por risco (`auth.ts:211`) →
  `recordAccess` / `recordActivity` → claims da sessão (tenant ou
  `saasSignup`, `adultPending`, `stayConnected`). Falha sempre por
  `recusar()`, com a mesma resposta.
- **Sessão:** Auth.js `next-auth` 5.0.0-beta.32 (`@auth/core` 0.41.3), JWT,
  **sem adapter**. O callback `jwt` (`auth.ts:93`) confere
  `User.sessionsValidFrom` a cada 60 s (`revalidateSessionToken`,
  `lib/auth/session-claims.ts`). Cookie em `auth.config.ts:8`.
- **Entrada por ticket:** `Credentials` `checkout-ticket` (`auth.ts:299`)
  consome `CheckoutLoginTicket` (hash, 5 min, uso único) num cookie httpOnly.
  Recusa 2FA, Master, inativo e e-mail não confirmado
  (`canEnterWithCheckoutTicket`).
- **Cadastro:** `POST /api/auth/cadastro` (`app/api/auth/cadastro/route.ts`).
  Rate limit → Turnstile → produto → política do teste (`getPublicOffer`,
  074.3) → `registerPublicSignup` (`lib/saas-signup/repository.ts`), que
  devolve a mesma resposta para conta existente, com aviso por e-mail ao
  dono → aceite de termos, privacidade e maioridade (`SignupTermsAcceptance`,
  `terms.ts`, `age.ts`) → Meta CAPI `sendLegisproCompleteRegistration` só com
  consentimento de marketing → código de verificação e cookie
  `pending-verify`.
- **Teste gratuito:** `SaasPromotionGrant`
  (`@@unique([organizationId, productId])`) criado em
  `lib/saas-catalog/repository.ts:224`. Funil em
  `lib/saas-signup/trial-funnel.ts`. Nada impede outro teste com outro alias
  do mesmo e-mail.
- **Isolamento:** `signupSessionBlocksAgencyTenant`
  (`lib/saas-signup/isolation.ts`).
- **Vínculo com prova de posse:** Telegram (`TelegramLinkToken`,
  `lib/telegram/link.ts`).
- **Ponte do LegisPro:** `/api/saas/legispro/entrar` emite o token `owner`
  (`lib/saas-legispro-bridge/owner-entry.ts`).
- **Modelo:** `User.password` é `NOT NULL`. Não há tabela de identidade
  externa.

### LegisPro

- Autenticação própria (`src/lib/auth.ts`, `jsonwebtoken` + `bcryptjs`,
  cookie `blog_session`, `jti` + `SessionRevocation`). Login em
  `src/app/api/auth/login/route.ts`: hash fictício contra enumeração, trava
  com código por e-mail após 3 erros, Turnstile, `accessBlockForUser` (acesso
  decidido pela LeadForge), agente de IA recusado.
- **Sem MFA ativo:** `src/lib/auth/totp/*` está atrás de `TOTP_2FA_ENABLED`
  (padrão desligado), sem rota.
- **Titular:** `/painel/login/leadforge` → LeadForge → token `owner` (HMAC,
  5 min, `OwnerEntry.jti` único) → `consumeOwnerToken`. **Nenhum link da tela
  de login aponta hoje para essa rota**: a 076.8 cria o primeiro ponto de
  entrada visível.
- O cliente OAuth do Google existente serve só à Agenda
  (`src/lib/integracoes/google.ts`) e **não** é reaproveitado.

## 4. O que já existe e será reutilizado

| Necessidade                       | Existente encontrado                                                                   | Decisão                                                                                                     |
| --------------------------------- | -------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| OAuth 2.0 / OIDC                  | Auth.js 5 (`next-auth`), provedores `google` e `microsoft-entra-id` do `@auth/core`     | **Usar.** Nenhuma biblioteca nova. Na Microsoft, conferência própria do `iss` (ver §5.4)                    |
| Sessão a partir de um ticket      | `Credentials` `checkout-ticket` + `CheckoutLoginTicket`                                | **Mesmo padrão**, novo provedor `social-ticket`. A tabela não serve (`userId` obrigatório, sem identidade) |
| 2FA no login                      | `verifyTotp`, `matchBackupCode`, `verifyTrustToken` (`lib/2fa/*`)                      | **Usar** sem mudar a regra                                                                                  |
| Rate limit e Turnstile            | `consumeSharedRateLimit`, `verifyTurnstile` / `checkTurnstile`                         | **Usar**                                                                                                    |
| Cadastro, organização e teste     | `registerPublicSignup`, `getPublicOffer`, provisionamento e ponte                      | **Estender** (`password` opcional, `hasPassword`, e-mail já confirmado)                                     |
| Termos, privacidade e maioridade  | `SignupTermsAcceptance`, `terms.ts`, `checkBirthDate`, `conta/completar-cadastro`      | **Usar**                                                                                                    |
| Conversão e consentimento         | `sendLegisproCompleteRegistration`, `hasMarketingConsentFromRequest`, `lp_meta_attr`, `REFERRAL_COOKIE` | **Usar** com a mesma regra                                                                  |
| Confirmação de e-mail             | `EmailVerificationCode` / `email-verification*.ts`                                     | **Usar** quando o e-mail do provedor não comprova titularidade                                             |
| Vínculo com prova de posse        | Telegram (`lib/telegram/link.ts`)                                                      | **Padrão de referência** para o vínculo de provedor                                                         |
| Avisos ao titular                 | `lib/auth/account-notices.ts`                                                          | **Estender** (provedor vinculado ou desvinculado)                                                           |
| Trilha                            | `recordAccess`, `recordActivity`                                                       | **Usar**                                                                                                    |
| Redirecionamento seguro           | `Front_End/src/app/login/safe-next.ts`                                                 | **Usar** em todo `next`                                                                                     |
| Entrada do titular no LegisPro    | `/painel/login/leadforge`, `leadforgeEntryUrl`, `/api/saas/legispro/entrar`, token `owner` | **Usar** e acrescentar `via` em lista fechada                                                           |

## 5. Arquitetura escolhida

### 5.1 O OAuth nunca abre sessão sozinho

O Auth.js cuida do redirecionamento ao provedor, de `state`, `nonce` e PKCE
(`checks: ["pkce", "state", "nonce"]`) e da troca do código. O callback
`signIn` **sempre devolve um redirect** para uma página nossa, e o Auth.js não
cria sessão. A sessão só nasce no `Credentials` `social-ticket`, no padrão do
`checkout-ticket`. Assim todas as regras de entrada ficam num lugar só.

```
[Botão] → /api/auth/signin/{google|microsoft-entra-id}   (state + nonce + PKCE, prompt=select_account)
  → provedor → /api/auth/callback/{id}                    (troca do código; id_token conferido)
  → signIn({ account, profile }) → resolveSocialIdentity()  (Back_end/src/lib/auth/social/, puro)
      ├─ identidade vinculada            → ticket LOGIN  → /login/social
      ├─ identidade nova, e-mail livre    → ticket SIGNUP → /cadastro/social (076.5; na 076.4: /login?social=sem-conta, nada criado)
      ├─ identidade nova, e-mail em uso   → nada é vinculado → /login?social=conta-existente
      ├─ intenção de conta (076.6)        → ticket LINK ou REAUTH → /flow/configuracoes?social=… (nunca vincula no callback)
      └─ recusa                           → /login?social=indisponivel
/login/social → Credentials "social-ticket" (+ TOTP se exigido) → mesmo JWT de sessão de hoje
```

### 5.2 Identificação da conta externa

- **Chave = `(issuer, subject)`**, normalizada, com `@@unique`. O
  `provider` fica gravado só para exibição e filtro.
- **Google:** `iss` aceito como `https://accounts.google.com` ou
  `accounts.google.com` e gravado sempre como
  `https://accounts.google.com`. `subject` = `sub`.
- **Microsoft:** `iss` = `https://login.microsoftonline.com/{tid}/v2.0`, com o
  `tid` do próprio token. `subject` = `sub`, que é estável e próprio deste app.
  O mesmo `sub` em outro diretório é outra identidade.
- **Nunca são chave:** `email`, `preferred_username`, `upn`, `name`, `hd`,
  `oid` sozinho. Mudam ou são controlados pelo administrador do diretório.

### 5.3 E-mail confiável (titularidade)

O domínio corporativo **não** comprova que a pessoa é dona do endereço.
**Só o Gmail dispensa a verificação adicional** (correção do dono na 076.1).

| Origem                                                                         | Comprova titularidade?  |
| ------------------------------------------------------------------------------ | ----------------------- |
| Google, endereço `@gmail.com` ou `@googlemail.com`, `email_verified === true` e **sem** `hd` | Sim                     |
| Google com e-mail externo (endereço de outro domínio cadastrado como conta Google) | Não: código por e-mail |
| Google com `hd` (Workspace), com qualquer valor                                | Não: código por e-mail  |
| Google com `email_verified !== true`                                           | Não: código por e-mail  |
| Microsoft (pessoal ou corporativa), mesmo com `email_verified` ou `xms_edov`   | Não: código por e-mail  |

A regra mora em `googleEmailOwnershipProven` (`lib/auth/social/claims.ts`) e
é aplicada sobre os claims com assinatura já conferida (§5.4).

Quando o e-mail não comprova a titularidade, o cadastro social segue, mas a
**conta só é criada depois do código** de 6 dígitos enviado ao e-mail (código
próprio do ticket de cadastro, §7.9; não usa `EmailVerificationCode`, porque
não existe usuário antes da prova), e a resposta para e-mail de conta
existente é a mesma de um cadastro novo.

### 5.4 Compatibilidade do Auth.js (resultado do spike da 076.1)

Conferido no código instalado (`next-auth` 5.0.0-beta.32, `@auth/core`
0.41.3, `oauth4webapi` 3.8.6) e num fluxo completo simulado
(`Front_End/src/auth.social.contract.test.ts`). **Nenhuma dependência
precisa ser atualizada nem acrescentada.** O `jose` não foi necessário para
o emissor da Microsoft; ele é usado (na versão já instalada) só para conferir
a assinatura do id_token, abaixo.

- **Microsoft `common` funciona sem código próprio.** O plano previa uma
  falha de emissor, e ela **não acontece**. O `customFetch` troca
  `{tenantid}` por `common` só no discovery do início. No callback, o
  `@auth/core` lê o `tid` do id_token, refaz o discovery do tenant real e o
  oauth4webapi confere `iss` contra `https://login.microsoftonline.com/{tid}/v2.0`.
  Contas pessoal (tenant de consumidores) e corporativa passam; `tid` trocado,
  emissor-modelo `{tenantid}` e `common` são recusados.
  `socialIdentityFromClaims` refaz a conferência como segunda barreira.
- **`checks` precisa ser declarado.** O padrão do Auth.js para provedor OIDC
  é `["pkce"]`, sem `state` nem `nonce`. A configuração da 076 declara
  `["pkce", "state", "nonce"]`. A mutação para `["pkce"]` derruba 13 testes.
- **O provedor da Microsoft do Auth.js pede demais.** O padrão pede o escopo
  `User.Read` e, no `profile()`, baixa a foto no Microsoft Graph com o access
  token. A 076 sobrescreve: escopo `openid profile email` e perfil montado
  dos claims, sem chamada ao Graph.
- **Assinatura do id_token.** No fluxo por código, o oauth4webapi confere
  `iss`, `aud`, `azp`, `exp`, `iat`, `sub` e `nonce`, mas **não** a
  assinatura (nem busca o JWKS). A OIDC Core 3.1.3.7 (item 6) aceita isso
  quando o token vem direto do endpoint por TLS, com autenticação do cliente.
  Por pedido do dono, a 076 confere mesmo assim, como defesa em
  profundidade: `verifiedSocialIdentity` (`lib/auth/social/id-token.ts`) usa
  o `jose` 6.2.7, **o mesmo que o `@auth/core` já instala** (agora declarado
  no `package.json`, sem pacote nem versão nova; no lockfile muda uma linha).
  Regras: URL das chaves fixa (Google
  `https://www.googleapis.com/oauth2/v3/certs`; Microsoft
  `https://login.microsoftonline.com/{tid}/discovery/v2.0/keys`, com o `tid`
  GUID do `iss` e igual ao claim `tid`, iguais aos `jwks_uri` dos documentos
  públicos), só `RS256`, emissor, audiência, `sub`, `iat` e `exp` conferidos
  de novo, chave com tempo limite de 5 s e cache. Falha na busca da chave
  recusa (`unavailable`). A identidade sai dos claims **verificados**, nunca
  do `profile` do Auth.js. O `signIn` da 076.4 chama
  `socialIdentityFromAccount` (`Front_End/src/auth.social.ts`). Um teste
  continua documentando que o Auth.js, sozinho, não confere a assinatura.
- **Callback `signIn` com texto:** o Auth.js redireciona antes de criar o JWT.
  Confirmado no código (`handleAuthorized`) e no teste: nenhum cookie de
  sessão nasce.
- **Metadados reais** (leitura dos documentos públicos de discovery em
  2026-12-18, sem login): Google `https://accounts.google.com`; Microsoft
  `common` com `{tenantid}`; tenant de consumidores com o emissor concreto.
  Iguais ao simulado. A Microsoft não anuncia `code_challenge_methods_supported`;
  o Auth.js manda S256 de qualquer forma. Conferir no login real.

### 5.5 Onde cada parte mora

| Parte                                                                             | Local                                                                                   |
| --------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| Registro de provedores, resolução, e-mail confiável, issuer, e-mail canônico     | `Back_end/src/lib/auth/social/` (TypeScript puro, testes ao lado)                       |
| Registro contra teste repetido                                                    | `Back_end/src/lib/saas-signup/trial-claim.ts`, chamado da concessão                     |
| Provedores e `social-ticket`                                                      | `Front_End/src/auth.ts`                                                                 |
| Telas                                                                             | `Front_End/src/app/login/social`, `app/cadastro/social`, `(panel)/dashboard/conta`       |
| Rotas                                                                             | `Front_End/src/app/api/auth/cadastro/social`, `app/api/painel/conta/identidades` (lista, `iniciar`, `confirmar`, `desvincular`; Next, como as irmãs `api/auth/*` e `api/painel/conta/*`) |
| Botões                                                                            | `SocialSignInButtons` em `Front_End/src/components/ui` e no LegisPro em `src/components` |

### 5.6 Provedores por configuração

`lib/auth/social/providers.ts` lista os provedores com `enabled` lido de
`SOCIAL_LOGIN_GOOGLE_ENABLED` e `SOCIAL_LOGIN_MICROSOFT_ENABLED` (padrão
desligado). Sem client id ou secret, o provedor fica desligado. Um provedor
desligado não entra em `providers`, não aparece em tela, e o callback dele
responde "indisponível". Provedor novo = uma entrada no registro, regra de
e-mail confiável própria e configuração.

Cada provedor é ligado **independentemente**: o Google funciona sem nenhuma
variável da Microsoft (teste "primeira versão só com Google" em
`auth.social.integration.test.ts`). A lista de provedores do Auth.js é
montada na subida do processo; o `iniciar` e o callback releem a
configuração a cada requisição, então um provedor desligado também é recusado
no callback (falha fechada), sem gravar nada.

### 5.7 Alternativas descartadas

- **Adapter Prisma do Auth.js:** cria usuário sozinho e incentiva vínculo por
  e-mail; trocaria a sessão JWT por tabela.
- **`allowDangerousEmailAccountLinking`:** vínculo automático por e-mail,
  proibido.
- **OIDC próprio sem Auth.js:** duplicaria `state`/`nonce`/PKCE que a
  biblioteca já faz.
- **OIDC nativo no LegisPro agora:** código de segurança em dois repositórios;
  adiado por decisão do dono.

## 6. Regras de negócio

1. **Sem vínculo automático por e-mail.** O e-mail social igual ao de uma
   conta existente nunca vincula nem entra. Se o e-mail comprova a
   titularidade (§5.3), a tela diz "Já existe uma conta com este e-mail.
   Entre com sua senha e vincule o Google em Segurança." Caso contrário, a
   mensagem é a genérica do cadastro.
2. **Sem senha para conta só social.** A conta **não tem senha nenhuma**:
   `password` NULL e `hasPassword = false` (076.5; o plano previa um hash
   aleatório inutilizável, trocado a pedido do dono por "nenhuma senha
   artificial"). O banco exige hash quando `hasPassword` é true (§7.3).
   "Esqueci minha senha" **define** a primeira senha (prova posse do e-mail)
   e liga `hasPassword` (feito na 076.6, §7.10).
3. **Recusa social:** `isMasterAdmin`, vínculo ativo com o tenant da agência,
   `kind !== HUMAN`, `active = false`, tenant inativo e provedor desligado.
   Mesma resposta genérica, `LOGIN_FAILED` na trilha. Essas contas também não
   conseguem vincular provedor.
4. **Sem escalada:** a conta social nasce pelo mesmo `createSignupAccount`
   (extraído de `registerPublicSignup`) e pelo mesmo provisionamento do
   cadastro com senha (mesmo papel, espaços e tenant).
   Nenhum claim do provedor (`hd`, `tid`, grupos, papéis) vira permissão.
5. **Cadastro social** (`/cadastro/social`, 076.5, §7.9): nome e e-mail do
   provedor aparecem só para leitura. A tela pede o nome do escritório
   (opcional, padrão do teste), a declaração de maioridade (como no teste da
   074: só a declaração, sem a data), o aceite de termos e privacidade e o
   Turnstile. Não pede senha. Produto, intenção e indicação atravessam o
   redirect num cookie **assinado e preso ao vínculo do navegador**, gravado
   antes de sair para o provedor, e vão para o ticket. A atribuição
   `lp_meta_attr` e o consentimento são lidos na criação, como no cadastro
   com senha. **Na 076.5 só existe o contexto da 074 (LegisPro, teste)**:
   compra ("assinar") e Flow seguem pelo cadastro com e-mail e senha.
6. **Teste gratuito:** a mesma política de `getPublicOffer`; teste desligado
   ou desconhecido responde como na 074 (409, nada criado). A concessão é a
   da 074 (`provision_trial`), com o registro da 076.3 conferindo o e-mail
   **e a identidade** da conta na transação da concessão. Com registro já
   existente, a conta fica criada e a concessão responde o aviso neutro da
   076.3 ("Este e-mail já usou o teste grátis"), com o caminho de assinar —
   o mesmo do cadastro com senha (o plano previa criar a conta já como
   compra; ficou igual à 074 para não haver dois comportamentos).
7. **Conversão e consentimento:** `sendLegisproCompleteRegistration` só na
   criação, com a mesma regra de consentimento (`hasMarketingConsentFromRequest`
   ou `lp_mkt_consent`). O funil `trial-funnel` conta o cadastro social como os
   outros (mesmo rascunho de teste). A origem `google`/`microsoft` no funil
   **não** foi gravada na 076.5 (pendência, §11).
8. **Último método de acesso:** desvincular é recusado quando
   `(hasPassword ? 1 : 0) + identidades restantes` ficaria em 0.
9. **LegisPro:** o titular social abre o escritório pelo token `owner` de
   sempre. O "defina sua senha" (074.11) não muda.

## 7. Dados e migrations

Migrations **só aditivas** (076.2). Nada é apagado nem reescrito nos dados
gravados. Migration `20270101100000_social_login_076`, com `down.sql` ao
lado (reversão manual; ver §7.6). Os CHECKs garantem no banco o que o código
já faz.

### 7.1 `UserIdentity`

`id`, `userId` (FK, cascade), `provider` (`google | microsoft`), `issuer`,
`subject`, `emailAtLink` (só para exibir na Segurança), `emailOwnershipProven`
(boolean no momento do vínculo), `createdAt`, `lastUsedAt`.
`@@unique([issuer, subject])` e `@@unique([userId, provider])`: **uma conta
de cada provedor por usuário** (decisão da 076.2; trocar de conta Google é
desvincular e vincular de novo). As duas unicidades resolvem a vinculação
concorrente no banco: a mesma identidade disputada por várias contas, ou
várias contas Google chegando à mesma pessoa ao mesmo tempo, deixam uma linha
só (a outra recebe violação de unicidade). Desvincular **apaga** a linha
(minimização; o fato fica na trilha, sem o e-mail).

CHECKs: `provider` em lista fechada e casado com o emissor **normalizado**
(Google só `https://accounts.google.com`; Microsoft só
`https://login.microsoftonline.com/{GUID minúsculo}/v2.0`). Sem isso, duas
grafias do mesmo emissor furariam a unicidade. `subject` em ASCII visível, de
1 a 255 caracteres; `emailAtLink` em minúsculas, até 320.

### 7.2 `SocialAuthTicket`

(Campos do cadastro, da 076.5: ver §7.9.)

`tokenHash @unique`, `purpose` (`login | signup | link`), `userId?`,
`provider`, `issuer`, `subject`, `email?`, `emailOwnershipProven`, `name?`,
`browserBindingHash`, `expiresAt` (5 min no `login`; 30 min no `signup`,
076.5), `usedAt`. A 076.2 trocou o
JSON `identity` previsto por colunas, para o banco conferir cada campo.
Consumo atômico (`updateMany where usedAt is null and expiresAt > now`).
Tickets usados ou vencidos há mais de 24 h são apagados pela limpeza diária
(cron `auth-social-tickets-limpeza`, 03:55, 076.4; os dados da identidade são
pessoais e não ficam além disso).

CHECKs: `login` e `link` sempre com `userId`, `signup` nunca; os dois hashes
em hexadecimal de 64; validade de no máximo **10 minutos** a partir da
criação (30 no `signup`, desde a 076.5) e `usedAt` nunca antes dela; emissor e `subject` como na
`UserIdentity`; e-mail em minúsculas e nome até 200.

### 7.3 `User.hasPassword`

`Boolean @default(true)` (as contas atuais ficam `true`: no Postgres 11+ a
coluna com default constante não reescreve a tabela, e o default é o
backfill). `canLoginWithPassword` exige `hasPassword` (076.2).

**076.5:** `password` passa a aceitar NULL (migration
`20270102100000_social_signup_076_5`), com o CHECK
`User_password_presence_check` (`hasPassword = false OR password IS NOT
NULL`): conta com senha nunca fica sem hash. Toda conta existente já
cumpre. O login com senha recusa antes de comparar (e confere o hash nulo
como segunda trava).

**076.6:** a redefinição de senha grava o hash **e** `hasPassword = true` na
mesma escrita; na conta que não tinha senha, o aviso é "Uma senha foi
definida" e a trilha `PASSWORD_SET` (nas outras, `PASSWORD_CHANGED`). O 2FA
da conta sem senha é desligado com um novo login no provedor vinculado mais
o código (§7.10).

### 7.4 Registro contra teste repetido: retenção e minimização

**Finalidade única:** impedir que a mesma pessoa receba de novo o teste
gratuito do mesmo produto. Não serve a marketing, perfil, cobrança nem
suporte, e não vai para a ponte do LegisPro.

**Tabela `SaasTrialClaim`:**

| Campo        | Conteúdo                                                                             |
| ------------ | ------------------------------------------------------------------------------------ |
| `id`         | cuid                                                                                 |
| `productId`  | produto do teste                                                                     |
| `kind`       | `email` ou `provider`                                                                |
| `keyVersion` | versão do segredo usado                                                              |
| `digest`     | HMAC-SHA256 (segredo do servidor) do e-mail canônico ou de `issuer + "\n" + subject` |
| `createdAt`  | data da concessão                                                                    |
| `expiresAt`  | `createdAt` + 24 meses                                                               |

`@@unique([productId, kind, digest])`.

**Minimização:**

- Não guarda e-mail, nome, IP, documento nem `userId`/`organizationId`. A
  concessão em si continua no `SaasPromotionGrant`, como hoje.
- O HMAC usa uma chave secreta (`TRIAL_CLAIM_HMAC_SECRET`). Sem ela, ninguém
  confere um e-mail contra a tabela por dicionário. Ainda assim é dado
  **pseudonimizado**, e por isso pessoal (LGPD, art. 13, §4º): ele é tratado
  como tal.
- **E-mail canônico** (`lib/auth/social/canonical-email.ts`): minúsculas, sem
  `+tag`; em `gmail.com`/`googlemail.com`, sem pontos e com domínio unificado.
  Usado **só** para calcular o `digest`, nunca para achar ou juntar conta.
- O digest não vai para log, trilha, tela nem resposta da API. A recusa diz
  só "este e-mail já usou o teste".

**Retenção:**

- 24 meses a partir da concessão (proposta, sujeita ao aceite jurídico). A
  limpeza diária apaga as linhas vencidas.
- Excluir a conta **não** apaga o registro: ele não aponta para a conta, e a
  finalidade antifraude continua. Isso entra na Política de Privacidade.
- Base legal proposta: legítimo interesse (LGPD, art. 7º, IX) para prevenir
  fraude na oferta, com registro do teste de balanceamento. Confirmação
  jurídica pendente.

**Escrita e backfill:**

- O registro é conferido e gravado **na mesma transação** do
  `saasPromotionGrant.create`. O `@@unique` resolve concessões simultâneas: a
  segunda falha e não ganha teste.
- Backfill idempotente a partir dos `SaasPromotionGrant` existentes, usando o
  e-mail do titular da organização, com contagem antes e depois. Nenhuma
  concessão existente é alterada. É **script**, não migration, porque o HMAC
  precisa do segredo do servidor: `scripts/backfill-trial-claims.ts`
  (`--report` só lê; `--apply --confirm-database=<nome>` grava;
  `--product-id=` opcional). Conta todo titular do tenant (`role = "owner"`,
  ativo ou não); organização sem tenant ou sem titular fica de fora e é
  contada; concessão com mais de 24 meses não gera registro; o mesmo e-mail
  canônico em duas organizações vira um registro, com a data da primeira. A
  saída tem só contagens. **Quando rodar:** depois que **todas** as
  instâncias estiverem na 076.3 (ordem na §7.7). Só a execução completa (sem
  `--product-id`) que termina com `pendentes: 0` grava a marca de conclusão
  (`SaasTrialClaimBackfill`) da versão atual do segredo; sem essa marca o teste
  fica indisponível.
- **Rotação do segredo:** `TRIAL_CLAIM_HMAC_KEY_VERSION` (padrão 1) numera o
  segredo atual; `TRIAL_CLAIM_HMAC_SECRET_PREVIOUS` é a versão anterior e fica
  ativo até o vencimento das linhas dela. A conferência calcula as duas e a
  gravação também grava as duas (§7.7, rotação). Segredo com menos de 32
  caracteres, versão fora do formato ou anterior igual ao atual: a
  configuração é recusada.

**Falso positivo aceito:** endereços diferentes que só se distinguem por
`+tag` contam como um só. Quem cair nisso usa o caminho de assinatura ou o
suporte.

### 7.5 LegisPro

Nenhuma migration.

### 7.6 Reversão (`down.sql`)

Manual, fora do `migrate deploy`, numa transação. **Aborta sem mexer em
nada** se houver conta com `hasPassword = false`, identidade vinculada ou
registro de teste do tipo `provider` (não dá para refazer). Registros do tipo
`email` saem, porque o backfill os refaz; tickets são efêmeros. Depois de
ligar as flags, reverter deixa de ser possível sem antes tratar essas contas.

A 076.3 tem migration própria (`20270101110000_trial_claim_backfill_076_3`,
só a tabela `SaasTrialClaimBackfill`) com `down.sql` próprio. O `down.sql` da
076.2 recusa enquanto essa tabela existir: reverte-se a 076.3 primeiro.

A 076.5 (`20270102100000_social_signup_076_5`) também tem `down.sql`: aborta
se houver conta com `password` NULL (voltar o `NOT NULL` exigiria inventar
uma senha); senão apaga os tickets de cadastro (efêmeros), remove as colunas
e os CHECKs novos e devolve o prazo de 10 min.

A 076.6 (`20270103100000_social_account_076_6`, só a finalidade `reauth` no
ticket) tem `down.sql`: apaga os tickets `reauth` (efêmeros) e devolve a trava
antiga. Validado no banco descartável (reverter, reaplicar, `migrate diff`
vazio). Ordem de reversão: 076.6, 076.5, 076.3, 076.2.

### 7.7 Conferência na concessão (076.3)

**Onde:** `grantInitialPromotion` é o único ponto que cria `SaasPromotionGrant`
e passa a exigir a decisão do registro (`trialClaims`). Confere e grava o
registro na mesma transação da concessão
(`lib/saas-signup/trial-claim-store.ts`).

**A pessoa** é o e-mail canônico da conta mais cada identidade vinculada
(`UserIdentity`). Basta uma chave já registrada no produto para o teste contar
como usado; a concessão grava todas as chaves. Trocar entre senha, Google e
Microsoft não dá um teste novo.

**Falha fechada.** O teste só é concedido com as duas condições:

1. segredo válido (`TRIAL_CLAIM_HMAC_SECRET` com 32+ caracteres, versão e
   anterior coerentes);
2. backfill completo registrado em `SaasTrialClaimBackfill` para a versão
   atual **ou** a anterior do segredo.

Sem uma delas o teste fica **temporariamente indisponível**. Nada mais muda:
login, assinaturas existentes e compra de plano pago seguem iguais. Sai um
aviso técnico por processo e por motivo (`trial_claim_unavailable`, motivo
`unconfigured` ou `backfill_pending`), sem dado pessoal. Conta sem nenhuma
chave válida (e-mail que não canoniza e sem identidade) também falha fechada:
erro 500, nada criado.

| Caminho                                          | Quem já usou o teste                                                                                                 | Teste indisponível                                                                                                                       |
| ------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| Teste do LegisPro (`provision_trial`, 074)       | 409 com o texto "já usado". Nada é criado e o rascunho fica intacto. A tela "Indisponível" oferece "Ver planos"      | 409 com o texto neutro. Nada é criado e o rascunho fica intacto (a pessoa pode tentar depois ou assinar)                                 |
| Compra (`provision_checkout`) e cadastro do Flow | Organização sem teste, pelo caminho do teste desligado (`trialSkipped: "already_used"` no evento)                   | Organização sem teste (`trialSkipped: "unavailable"`). A compra não é bloqueada                                                          |
| Adicionar LegisPro                               | Produto vinculado sem teste. A resposta traz `trialAlreadyUsed: true` e a tela mostra um aviso neutro                | Recusado (409, `code: "TRIAL_UNAVAILABLE"`), nada gravado. A tela mostra aviso neutro (`role="status"`), não erro                       |
| Repetir o concluir (mesma conta)                 | Devolve o que já tem: o registro da própria concessão não recusa                                                     | Devolve o que já tem (não concede nada novo)                                                                                             |

No "Adicionar LegisPro" a indisponibilidade **recusa** em vez de vincular sem
teste: o vínculo é permanente e tiraria de vez o teste de quem tem direito a
ele. Quem quer pagar já pode assinar pelo caminho de compra.

Textos:

- já usado: "O teste grátis do LegisPro já foi usado com este e-mail ou esta
  conta. Nada foi criado nem cobrado. Você pode assinar um plano para
  continuar."
- indisponível (cadastro): "O teste grátis está temporariamente indisponível.
  Nada foi criado nem cobrado. Tente de novo mais tarde ou assine um plano."
- indisponível (Adicionar): "O teste grátis do LegisPro está temporariamente
  indisponível. Nada foi alterado. Tente de novo mais tarde."

Os textos só aparecem depois da posse do e-mail confirmada, não dizem qual
chave coincidiu nem o motivo técnico, então não servem para descobrir quem é
cliente nem o estado do servidor.

**Concorrência:** um lock transacional por produto (`pg_advisory_xact_lock`)
serializa a conferência e a gravação das concessões de teste do produto, entre
processos e instâncias. O `@@unique` continua como segunda trava, e
`grantInitialPromotion` recusa (`TRIAL_ALREADY_USED`, 409 na rota) se uma
corrida passar da primeira conferência.

**Rotação entre instâncias.** Durante a troca convivem instâncias com só a v1
e instâncias com v2 + anterior v1. A instância nova **grava as duas versões**
(dual-write); a antiga grava só a v1 e a nova também confere a v1. Assim cada
uma enxerga o que a outra gravou, e o lock por produto impede que as duas
concedam ao mesmo tempo (testado com as duas em paralelo). Configuração só com
a v2 (sem a anterior) e sem marca da v2 fica indisponível, em vez de conceder
sem enxergar os registros v1.

**Validade:** registro vencido não conta, mesmo antes da limpeza, e é trocado
pelo novo na concessão seguinte. A limpeza diária é o cron
`saas-registro-teste-retencao`, às 03:50, e devolve só a contagem.

**Ordem segura de publicação e backfill:**

1. Configurar `TRIAL_CLAIM_HMAC_SECRET` (e `TRIAL_CLAIM_HMAC_KEY_VERSION`, se
   não for 1) na FORGE, em todas as instâncias.
2. Publicar a 076.3 (aplica a migration `20270101110000`). A partir daqui o
   teste fica **indisponível** até o passo 4; compra e login seguem.
3. Com **todas** as instâncias na 076.3 (nenhuma versão antiga concedendo sem
   registro), rodar `--report`, depois `--apply --confirm-database=<nome>`
   **sem** `--product-id`, depois `--report`.
4. A saída do `--apply` deve trazer `pendentes: 0` e `concluido: true`. Com
   isso a marca da versão atual é gravada e o teste volta. Se `pendentes`
   ficar acima de 0, repetir o `--apply`.

Rotação do segredo: publicar em todas as instâncias a v2 com
`TRIAL_CLAIM_HMAC_SECRET_PREVIOUS` = v1 (o teste segue disponível pela marca
v1), rodar o backfill completo de novo para gravar a marca da v2 e manter a
anterior configurada até as linhas v1 vencerem (24 meses). Ligar os
provedores (076.9) exige a marca da versão em uso.

**Assinaturas existentes:** nenhuma concessão, vínculo ou assinatura que já
existe é alterada; só as concessões novas passam pela conferência.

**Identidade vinculada depois da concessão (076.6):** a concessão grava as
identidades que a conta tem naquele momento. Ao vincular Google ou Microsoft
depois, a 076.6 grava o registro por provedor da nova identidade para cada
concessão ainda válida da conta, com a **data e o vencimento da concessão
original** (não reinicia os 24 meses). O backfill já faz assim para as
identidades que existirem quando rodar.

### 7.8 Login social na prática (076.4)

**Início** (`POST /api/auth/social/iniciar`, JSON, `Origin` conhecida, nada
cross-site, limite por IP): grava o cookie de **vínculo do navegador**
(32 bytes aleatórios, 15 min) e, se houver, o destino interno
(`safeNextPath`). Provedor desligado responde 404. A tela segue para o
`signIn` do Auth.js com o `authjsId` devolvido (os botões são da 076.7).

**Callback** (`signIn` do Auth.js, `auth.social.ts` → `flow.ts`): sem o
cookie de vínculo, volta a `/login?social=expirado` sem gravar nada. Com ele,
confere a assinatura do id_token (§5.4), resolve a decisão (§6) e:

| Decisão                                   | Destino                          | Grava                                   |
| ----------------------------------------- | -------------------------------- | --------------------------------------- |
| Identidade vinculada a conta apta         | `/login/social`                  | ticket `login` (5 min) e o cookie dele  |
| Identidade nova, e-mail livre              | `/login?social=sem-conta`         | nada (começo pelo login; com contexto de cadastro, §7.9) |
| E-mail de conta existente, não comprovado  | `/login?social=sem-conta`         | nada (mesma mensagem: não revela conta; com contexto de cadastro, §7.9) |
| E-mail de conta existente, Gmail comprovado | `/login?social=conta-existente`  | nada (nunca vincula)                    |
| Recusa (Master, agência, IA, inativa, tenant inativo, provedor desligado, assinatura, erro) | `/login?social=indisponivel` | `LOGIN_FAILED` sem e-mail, quando há conta |

"Equipe da agência" inclui a conta antiga sem tenant e sem rascunho de
cadastro, que no login com senha cai no tenant padrão: o login social recusa.
Erros do próprio Auth.js (`state` adulterado, cancelamento no provedor)
voltam a `/login?error=…` (`pages.error`), que mostra o aviso genérico sem
repetir o valor.

**Gravar cookie no callback:** o `signIn` do Auth.js não recebe a requisição
nem a resposta. A rota `/api/auth/[...nextauth]` passa por
`withSocialAuthContext`, que guarda a requisição num `AsyncLocalStorage` e
acrescenta na resposta os `Set-Cookie` pedidos pelo callback e pelo
`social-ticket`. Não depende de `cookies()` do Next. Sem contexto, recusa.

**Sessão** (`Credentials` `social-ticket`, registrado só com algum provedor
ligado): confere o ticket deste navegador (finalidade `login`, vínculo,
livre, no prazo), o provedor ainda ligado, a identidade ainda vinculada à
mesma conta, a conta apta (de novo), o e-mail confirmado e a revogação
(`sessionsValidFrom` posterior ao ticket derruba). 2FA com a régua do login
com senha (dispositivo confiável, risco pelo contador `login:<e-mail>`,
TOTP ou backup via `acceptSecondFactor`), até 5 tentativas por ticket. Só
então o consumo atômico; quem perde a corrida não entra. Depois grava
`lastLoginAt`, `lastUsedAt` da identidade, `LOGIN_SUCCESS` e a atividade
`LOGIN` (entidade `UserIdentity`, sem e-mail), apaga os cookies do fluxo e
devolve o mesmo formato de usuário do login com senha.

**Tela** `/login/social`: não consome o ticket. Mostra "Continuar", o
"Permanecer conectado" e, se a regra pedir, o campo do código e "Confiar
neste dispositivo". Ticket inválido: "expirou ou já foi usado", sem motivo.
Se o código passar a ser exigido durante a tentativa (sinal de risco do
login), a recusa faz a tela reler o estado do ticket, sem consumi-lo, e mostrar
o campo com "Por segurança, informe o código de verificação", em vez de
"código incorreto". A decisão continua no servidor.

**Nenhum token do provedor é guardado:** access, refresh e id_token ficam só
na memória do callback; o `jwt` recusa conta OAuth/OIDC como segunda trava.

### 7.9 Cadastro social na prática (076.5)

**Começo:** a tela de cadastro (hoje só o teste grátis do LegisPro, 074)
chama `POST /api/auth/social/iniciar` com `cadastro: { produto, intencao:
"teste", ref? }`. Além do vínculo, a rota grava o cookie
`lf_social_signup`: o contexto (produto, intenção, indicação normalizada,
o link valendo mais que o cookie de indicação) assinado com HMAC (chave
derivada do `AUTH_SECRET`) **sobre o vínculo + o contexto**. Contexto fora da
lista ou cadastro público desligado: 404. Começo sem `cadastro` apaga esse
cookie: **começo de login nunca cria conta**.

**Callback:** identidade nova (ou e-mail de conta existente **não**
comprovado) com contexto que confere com o vínculo → grava o ticket
`signup` (30 min, com o contexto em `signupContext`), renova o vínculo pelo
mesmo prazo, apaga o cookie do contexto e manda para `/cadastro/social`. Sem
contexto válido, segue a §7.8. Gmail comprovado de conta existente continua
em `conta-existente`.

**A conta só nasce com a posse do e-mail provada.** Antes disso não existe
usuário: isso fecha a tomada de conta antecipada (alguém criar a conta com o
e-mail de outra pessoa e a própria identidade vinculada, esperando a dona
confirmar o e-mail).

| Caso | `POST /api/auth/cadastro/social` |
| --- | --- |
| Gmail comprovado (§5.3) | Termos, maioridade e Turnstile conferidos → conta criada na hora |
| E-mail não comprovado (Google externo, Workspace, Microsoft) | 1ª chamada: código de 6 dígitos para o e-mail (resposta `codigo`). 2ª chamada, com o código: conta criada |
| Provedor sem e-mail | A tela pede o e-mail; segue como "não comprovado" |
| E-mail de conta existente, não comprovado | **Mesma resposta** `codigo`, mas nenhum código vale: o dono recebe o aviso "você já tem conta" (1 por 6 h). Nada é vinculado |
| Conflito na criação (e-mail ou identidade já cadastrados, inclusive por envio simultâneo) | 409 neutro "Já existe uma conta… Entre pela tela de login"; nada vinculado; o ticket deixa de valer |
| Ticket usado, vencido, de outro navegador, ou provedor desligado | 410 "comece de novo", sem motivo |
| Teste desligado ou versão não liberada agora | 409 como na 074, nada criado |

**Código:** HMAC (chave derivada do `AUTH_SECRET`) sobre o id do ticket e o
código; só o hash no banco. Vale enquanto o ticket valer, só no navegador
que começou. Até 3 envios e 5 tentativas por ticket; a tentativa é contada
**antes** da comparação, com `updateMany` condicional (chutes simultâneos
não passam do teto). E-mail só com código, sem link.

**Criação (uma transação, `saasTransaction`):** consumo atômico do ticket
(finalidade, vínculo, livre, no prazo) → usuário (`password` NULL,
`hasPassword = false`, `emailVerifiedAt` agora, papel `colaborador`, sem
espaços, maioridade declarada) → rascunho de teste do produto do contexto
(sem plano) → aceite dos termos (versões, IP truncado, navegador) →
indicação → `UserIdentity`. É o mesmo `createSignupAccount` do cadastro com
senha (extraído de `registerPublicSignup`), mais a identidade e o ticket.
Depois, como no cadastro com senha: lista de espera, cliente no CRM da
agência, evento de conversão com a mesma regra de consentimento.

**Sessão:** a criação grava um ticket `login` da 076.4 para o mesmo
navegador; a tela faz `signIn("social-ticket")`, com todas as conferências
da §7.8 (identidade vinculada, provedor ligado, 2FA, revogação). A sessão
sai como conta de cadastro SaaS (sem tenant). Daí em diante é o caminho da
074: `/checkout?intencao=teste` → "preparando" → `provision_trial`, que
confere a política e o registro anti-repetição (e-mail **e** identidade)
na transação da concessão. **Nenhuma cobrança, plano ou assinatura nesta
etapa.**

**Corpo da requisição não escolhe nada:** `.strict()`; produto, intenção,
plano e senha no corpo são recusados (400). O e-mail do provedor não pode ser
trocado no corpo.

**Proteções:** JSON, `Origin` conhecida e nada cross-site (CSRF); Turnstile
e os limites do cadastro com senha (`signup-ip` 5/15 min, `signup-email`
3/h) na chamada que cria conta ou manda e-mail; `social-signup-code-ip`
20/15 min na do código. Log só com o motivo técnico.

**Campos novos no ticket** (CHECKs na migration): `signupContext` (objeto
JSON, obrigatório no `signup`, proibido nos outros), `signupEmail` (minúsculas),
`codeHash` (hex 64), `codeAttempts` (0 a 5), `codeSends` (0 a 3). Prazo: até
30 min no `signup`, 10 nos outros. Tickets `signup` anteriores (sem contexto;
só testes os criavam) são apagados pela migration.

### 7.10 Segurança da conta na prática (076.6)

**Onde:** `/flow/configuracoes` (a tela de segurança da conta SaaS), cartão
"Métodos de acesso" ao lado do 2FA. Ele só aparece quando há algo a fazer com
provedor externo (provedor ligado para vincular, provedor já vinculado ou
conta sem senha): com os provedores desligados e a conta só com senha, a
tela fica como antes. Só aparece botão de provedor **ligado**. A equipe da
agência (`/dashboard/conta`) não usa provedor externo e não ganha o cartão.

**Listar** (`GET /api/painel/conta/identidades`, sessão): senha (definida ou
não), cada provedor com o e-mail mostrado no vínculo e as datas, provedores
que dá para vincular, vínculo pendente neste navegador. Nunca `subject`,
emissor ou token.

**Reautenticação recente** (`verifyAccountProof`, `lib/auth/social/account.ts`),
exigida para vincular, desvincular e desligar o 2FA:

| Conta | Prova |
| --- | --- |
| Com senha | A senha atual (ou o novo login no provedor, abaixo) |
| Sem senha | Novo login no provedor **já vinculado**: `iniciar` com `reautenticar` → provedor → o callback confere que a identidade é desta conta e grava um ticket `reauth` (10 min, deste navegador, uso único). **A volta do provedor sozinha não basta** (abaixo): vale junto com o código do 2FA ou, sem 2FA, com o código de 6 dígitos que o callback manda ao e-mail da conta |
| Com 2FA ligado | Além disso, o código TOTP ou de backup (o provedor **não** é segundo fator) |

A tentativa é contada por usuário (8 em 15 min) e o ticket `reauth` só é
consumido depois de tudo conferir (código errado não o gasta; reusado, não
prova de novo). O código do e-mail fica só como HMAC no próprio ticket
(chave derivada do `AUTH_SECRET`, própria desta finalidade, amarrada ao id do
ticket), vale o prazo do ticket, conta a tentativa antes de comparar e morre
em 5 erros; o e-mail não tem link nem dado do provedor. Conta com 2FA não
recebe código por e-mail.

**Limite do Google** (verificado em 2026-12-19): o Google não aceita
`prompt=login`, a documentação não confirma `max_age`, e o `auth_time` só vem
se o projeto ligar "Session age claims" e o pedido exigir o claim. Logo, a
volta do Google **não comprova** que a pessoa acabou de digitar a senha (uma
sessão do Google aberta no navegador basta). Decisão da revisão (2026-12-19):
a volta do provedor nunca é prova suficiente sozinha; ela vale presa à
sessão, ao navegador, ao `nonce` e ao prazo, **mais** um código: o do 2FA
(esse é o segundo fator) ou, sem 2FA, o código no e-mail da conta. **O
código por e-mail não é segundo fator independente:** prova o acesso à caixa
de e-mail, e numa conta Gmail a caixa e o login pelo Google são a mesma conta
Google (quem tem uma tem a outra). Por isso a tela recomenda ligar o 2FA, e o
código guarda o nome `reauthCode` (076.8), não "segundo fator". Vale também para a Microsoft
(`prompt=login`), cujo `auth_time` a 076 não confere. Aceitar `auth_time`
recente e assinado como alternativa ao código fica como melhoria (§11).

**Vincular:**

1. `POST /api/painel/conta/identidades/iniciar` com `vincular` (sessão,
   CSRF, limite, conta apta, provedor ligado e ainda não vinculado, prova
   acima) grava o vínculo do navegador e a **intenção de conta**
   (`lf_social_account`): usuário da sessão, finalidade, provedor, tela de
   volta (lista fechada) e instante, assinados com HMAC (chave derivada do
   `AUTH_SECRET`, própria desta finalidade) sobre o vínculo + o conteúdo,
   válida por 5 min (`account-intent.ts`).
2. No callback, intenção presente (mesmo inválida ou vencida) **nunca** vira
   login nem cadastro. Válida: identidade de outra conta → `indisponivel`
   (sem dizer de quem); já desta conta → `ja-vinculado`; conta já com esse
   provedor → `provedor-ocupado`; senão grava um ticket `link` do usuário que
   pediu, deste navegador, e volta com `?social=vincular`. Nada é vinculado
   no callback.
3. A tela mostra "Vincular o acesso com Google (e-mail)?" e
   `POST …/identidades/confirmar` (sessão do **mesmo** usuário, CSRF) faz,
   numa transação com `SELECT … FOR UPDATE` no usuário: consumo atômico do
   ticket (finalidade, usuário, vínculo, livre, no prazo) → `UserIdentity`
   → registro do teste da identidade nova para cada concessão ainda válida
   das organizações de que a pessoa é titular, com a data e o vencimento da
   concessão **original** (`recordLateIdentityTrialClaims`). Conta com teste
   e sem segredo do registro: o vínculo é recusado (falha fechada, 503
   neutro). Conflito de unicidade: 409 neutro, ticket inutilizado.

**Desvincular** (`POST …/identidades/desvincular`, sessão, CSRF, prova): numa
transação com trava no usuário, recusa (409) se a conta ficaria sem jeito de
entrar (`canRemoveAccessMethod`: senha + identidades restantes ≥ 1). Só a
identidade da própria conta (404 para outra). O registro do teste da
identidade fica (finalidade antifraude, §7.4).

**Primeira senha:** "Definir senha" no cartão manda o link de redefinição
para o e-mail da conta (a rota pública de sempre); a redefinição liga
`hasPassword` (§7.3). **O e-mail sozinho não passa por cima do 2FA:** com 2FA
ligado, `POST /api/auth/redefinir` exige o código TOTP ou de backup (limite de
5 em 15 min por conta) e o confere ANTES de gastar o link e de gravar a senha
— vale para a primeira senha e para a redefinição comum. Sem o código, a
resposta pede o código (`needsCode`) e a tela de redefinição mostra o campo;
o link continua valendo. Backup gasto sai da lista na mesma escrita.

**2FA de conta sem senha:** "Confirmar com Google" no lugar da senha, depois o
código. A rota de desligar passou a exigir JSON da mesma origem (CSRF) e
grava a trilha também para conta sem tenant (abaixo).

**Avisos ao titular** (sem link, token ou identificador do provedor):
provedor vinculado, provedor desvinculado, senha definida, 2FA desativado.
**Trilha** (`recordActivity`, módulo `acesso`): `IDENTITY_LINKED`,
`IDENTITY_UNLINKED`, `PASSWORD_SET`, `PASSWORD_CHANGED`,
`TWO_FACTOR_DISABLED`, entidade `UserIdentity` ou `User`, sem e-mail. Tenant
da sessão; sem ele, o da conta pela regra do login. **Conta de cadastro SaaS
sem tenant não vai para o tenant da agência** (a equipe interna não vê a conta
de um cliente): grava em `AccountSecurityEvent`, tabela sem tenant, só com
tipo, entidade, id e data (CHECK dos tipos; sai junto com o usuário).

### 7.11 Botões e origem no funil (076.7)

**Onde aparecem.** `SocialSignInButtons` (`Front_End/src/components/ui/`)
recebe só a lista `publicSocialProviders(env)`: chave e nome dos provedores
ligados, nunca client id ou segredo. Lista vazia: nada aparece, nem o
divisor. Na primeira versão, só "Continuar com o Google".

| Tela                       | Pedido ao `iniciar`                                  | Volta                |
| -------------------------- | ---------------------------------------------------- | -------------------- |
| `/login`                   | `{ provider, next }` (login)                          | `/login/social`      |
| `/checkout?intencao=teste` | `{ provider, cadastro: { produto: "erp_juridico", intencao: "teste" } }` | `/cadastro/social`   |
| `/cadastro/painel`         | Cartão "Métodos de acesso" da 076.6 (vincular, desvincular, definir senha), `returnTo: "/cadastro/painel"` (lista fechada) | `/cadastro/painel?social=…` |

O `CadastroWizard` (compra e Flow) **não** tem botão: a 076.5 limitou o
cadastro social ao teste do LegisPro (§11). O cartão de métodos passa a
aparecer também quando há um vínculo pendente de confirmação.

**Estados.** Carregando: o botão clicado diz "Abrindo o Google…", com
`aria-busy`, e todos ficam desabilitados (um clique por vez). Erro do
`iniciar`: alerta (`role="alert"`) logo abaixo do botão; 429 mostra o texto
do servidor e qualquer outro erro mostra "Não foi possível abrir o Google
agora. Tente de novo ou use e-mail e senha." (nada interno aparece). Voltar
pelo histórico (`pageshow` com cache) destrava o botão.

**Desistir no Google.** O provedor volta com erro em vez do código e o
Auth.js leva a `/login?error=OAuthCallbackError`. O `/login` trata esse
caso como desistência: sem aviso de erro. Se o começo foi no teste grátis
(contexto de cadastro assinado e preso a este navegador, o mesmo que o
`iniciar` gravou), volta a `/checkout?intencao=teste`. Contexto de outro
navegador ou adulterado não muda nada. Qualquer outro erro do Auth.js
continua com o aviso genérico.

**Consentimento.** `/cadastro/social` faz parte do teste do LegisPro e usa o
aceite da landing (`lp_mkt_consent`), como o `/checkout`. Por isso o banner
de cookies do site não aparece mais ali (antes ele voltava a pedir e, no
celular, cobria o formulário).

**Origem no funil.** `SaasSignupDraft.signupVia` (`password`, `google`,
`microsoft`; NULL nos rascunhos anteriores), migration
`20270104100000_signup_via_076_7` + `down.sql`, com CHECK da lista. O
cadastro com senha grava `password`; o social, o provedor do ticket.
`loadTrialFunnelByOrigin` devolve as mesmas quatro contagens do funil da 074
por origem (`unknown` para NULL); `loadTrialFunnel` não mudou. Só o nome do
método: nenhum e-mail, `sub`, nome ou dado do provedor.

### 7.12 Login social no LegisPro (076.8)

Reaproveita a ponte "Entrar com LeadForge" (033.D2). Nada de OAuth no
LegisPro e nenhuma migration nos dois lados.

```
LegisPro /painel/login  ── "Continuar com o Google" ──▶ /painel/login/leadforge?via=google
  ──▶ LeadForge /api/saas/legispro/entrar?via=google
        ├─ com sessão: token `owner` direto (o `via` não muda nada)
        └─ sem sessão: /login?next=/api/saas/legispro/entrar&via=google
              → o Google começa sozinho (iniciar + signIn, como o botão)
              → Google → callback → /login/social (2FA se ligado)
              → /api/saas/legispro/entrar → só o TITULAR recebe o token `owner`
              → LegisPro /api/platform/owner/enter → escritório
```

| Peça | Regra |
| --- | --- |
| LegisPro: botão | Só com `SOCIAL_LOGIN_VIA_LEADFORGE_ENABLED=true` e `LEADFORGE_BRIDGE_URL` válida; lista fechada `["google"]`. Microsoft não aparece. Aviso "Só para o titular, pela conta LeadForge." |
| LegisPro: `/painel/login/leadforge` | Repassa `via` só se estiver na lista oferecida; o destino é sempre a ponte da LeadForge |
| LeadForge: `/api/saas/legispro/entrar` | Sem sessão, repassa `via` ao `/login` só para provedor **ligado aqui**; o resto é ignorado |
| LeadForge: `safeNextPath` | Passa a aceitar o caminho **exato** `/api/saas/legispro/entrar` (sem prefixo nem query). Antes ele era descartado e quem entrava pela ponte, com senha ou Google, parava no painel da LeadForge em vez de voltar ao LegisPro |
| LeadForge: `/login` | Abre o provedor sozinho só com `next` igual à ponte, `via` de provedor ligado e sem aviso na tela. Tira o `via` do endereço antes de sair, para o "Voltar" não reabrir o Google |
| LeadForge: depois do login | Destino `/api/…` vai por navegação completa (`goAfterLogin`), porque a rota redireciona para outro domínio |
| Desistir no Google | Com o destino da ponte gravado neste começo (`lf_social_next`), o `/login` manda de volta a `{LEGISPRO_PUBLIC_URL}/painel/login`. Sem o endereço do LegisPro, fica no login daqui, sem aviso |
| Titular | `resolveHolder` + provisão do produto (`buildLegisproOwnerEntry`), como antes. Não titular → página do plano; sem conta LeadForge → "sem conta"; Master, equipe da agência e IA → recusados no login social (076.4) |

**Monitor de acessos.** Falha de login de conta **conhecida** (senha errada,
conta desligada, e-mail não confirmado, 2FA errado) e recusa do login social
passam a ir para o tenant da própria conta (`accessTenantForUser`,
`lib/monitoramento/access-tenant.ts`): vínculo com escritório, ativo ou não →
o escritório; cadastro SaaS sem escritório → não grava (a regra do login com
sucesso); conta antiga sem vínculo e sem cadastro SaaS → tenant padrão, como
sempre. Antes, a senha errada de um cliente sem escritório ou com escritório
desativado aparecia, com o e-mail, no monitor da agência. E-mail inexistente
continua no tenant padrão (não há dono; é o sinal de força bruta).

## 8. Segurança

| Item                       | Como fica                                                                                                                                                                                                                                                    |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| state, nonce, PKCE         | `checks: ["pkce", "state", "nonce"]` nos dois provedores; cookies do Auth.js httpOnly, `__Secure-` em HTTPS                                                                                                                                                  |
| issuer e audience | Conferidos pelo oauth4webapi no callback (Google pelo discovery; Microsoft pelo discovery do `tid` real, §5.4) e de novo por `verifiedSocialIdentity` e `socialIdentityFromClaims` |
| Assinatura do id_token     | Conferida no `signIn` com as chaves públicas do provedor (`jose`, só RS256, URL fixa); falha recusa (§5.4) |
| Identidade do provedor     | `(issuer, subject)` único; nada de e-mail como chave                                                                                                                                                                                                         |
| Sequestro de conta         | Sem vínculo por e-mail; vincular exige sessão **e** reautenticação recente (senha, ou nova ida ao provedor já vinculado; mais o TOTP com 2FA); intenção de conta assinada e presa ao usuário, ao navegador e a 5 min; o callback só grava ticket, e a confirmação exige a sessão do mesmo usuário (§7.10). `auth_time` não é exigido (limite do Google, §7.10) |
| Duplicidade                | `User.email @unique`, `UserIdentity @@unique`, criação em transação; ticket de uso único amarrado ao navegador                                                                                                                                               |
| Privilégios                | Regra 3 e 4 da §6                                                                                                                                                                                                                                            |
| Teste repetido             | §7.4                                                                                                                                                                                                                                                         |
| Tokens externos            | Nenhum guardado: access, refresh e id_token são descartados após o callback e não entram no JWT de sessão                                                                                                                                                    |
| Cookies e callbacks        | Cookies próprios httpOnly, `SameSite=Lax`, `Path=/`; em HTTPS `Secure` e prefixo `__Host-` (sem `Domain`). Vínculo do navegador (15 min) criado antes de sair ao provedor; ticket (5 min) só com hash no banco; só URIs exatas cadastradas nos provedores; `next` por `safe-next.ts`; limites `social-start-ip`, `social-callback-ip`, `social-ticket-ip` e 5 tentativas por ticket (`consumeSharedRateLimit`); erro genérico (§7.8) |
| Logs                       | Sem payload do provedor, e-mail, `sub` ou digest em log; trilha com o tipo de evento e o provedor                                                                                                                                                            |
| Usuário suspenso           | `active`, tenant ativo e `sessionsValidFrom` conferidos no consumo do ticket e na revalidação do JWT, como hoje                                                                                                                                              |
| Exposição pública          | Rotas novas `api/auth/*` públicas por natureza, com rate limit; `api/painel/conta/identidades` com `requireSessionAuth`                                                                                                                                      |
| Idempotência e concorrência | Callback repetido → ticket já usado; dois callbacks da mesma identidade nova → um usuário (`@@unique`); duas concessões → uma (§7.4); desvincular em transação com `SELECT … FOR UPDATE` no usuário                                                          |
| Segredos                   | Só em variável de ambiente (§11); `env.example` com o nome, sem valor                                                                                                                                                                                        |
| Dados financeiros          | Não se aplica (preço e cobrança não mudam)                                                                                                                                                                                                                   |
| Espaço                     | Não se aplica: identidade é do usuário; organização e espaço vêm do provisionamento existente                                                                                                                                                               |

### 8.1 MFA preservado

- Conta com `twoFactorEnabled`: o login social pede TOTP ou código de backup
  com a mesma regra de hoje (dispositivo confiável e step-up por risco,
  `auth.ts:211`). O provedor **não** conta como segundo fator.
- Desligar o 2FA continua pedindo TOTP (SEC-001). Para conta sem senha, a
  senha é trocada por um novo login no provedor vinculado (076.6, §7.10).
- Vincular e desvincular com 2FA ativo pedem o TOTP.
- Master continua exigindo 2FA (`requireMasterAdmin`) e não usa login social.
- LegisPro: sem MFA hoje. A entrada pelo token `owner` não muda.

### 8.2 RBAC preservado

- O login social nunca grava `role`, `spaces`, `whatsappSpaces`,
  `isMasterAdmin` nem `kind`. Vincular e desvincular não mexem em papel.
- Os claims de sessão saem da mesma montagem do `authorize` atual e são
  revalidados por `revalidateSessionToken`.
- LegisPro: o RBAC por escritório (`TenantMembership`) e o
  `accessBlockForUser` seguem valendo na chegada pelo token `owner`.

### 8.3 Isolamento multi-tenant preservado

- Conta social nova vira organização SaaS pelo provisionamento existente;
  `signupSessionBlocksAgencyTenant` impede cair no tenant da agência.
- `UserIdentity` é do usuário: só o próprio titular lista, vincula e
  desvincula, sempre filtrando pelo `userId` da sessão. Admin de tenant não
  vê nem mexe em identidades de outros.
- No LegisPro, o escritório continua vindo do `tenantSlug` do token `owner`.
- Os testes de isolamento existentes (`saas-signup/isolation.*`) ganham casos
  com conta social.

### 8.4 Documento de segurança

As regras desta seção entram em `cybersecurity/padrao-de-seguranca.md`
(§1.1), como padrão para o código novo.

## 8.5 UX/UI e performance

- **Só aparece o botão de provedor ligado.** Na primeira versão, só
  "Continuar com o Google".
- **Botões oficiais** (diretrizes de marca do Google e da Microsoft):
  "Continuar com o Google" (logo "G" oficial, fundo claro) e "Entrar com a
  Microsoft" (logo de quatro quadrados). Ficam acima do formulário, com o
  divisor "ou com e-mail", em `/login` e no teste grátis do LegisPro
  (`/checkout?intencao=teste`, divisor "ou crie com e-mail e senha"); no
  login do LegisPro (076.8, link para a ponte, com o aviso "Só para o
  titular, pela conta LeadForge."). O `CadastroWizard` fica sem botão (§7.11).
- **Estados:** carregando (botão desabilitado, `aria-busy`, "Abrindo o
  Google…"); desistência no provedor (volta sem erro, ao teste se começou
  nele); erro genérico; conta
  existente; teste já usado; provedor indisponível; código por e-mail
  pendente. Mensagens em `role="status"` ou `role="alert"`.
- **Segurança da conta** (076.6): lista de métodos (senha e cada provedor,
  com e-mail e data), "Vincular", "Desvincular" com reautenticação num
  formulário em linha (não em modal), "Definir senha" para conta sem senha e
  aviso no lugar do botão quando sobra um método só.
- **Acessibilidade:** `button`/`a` com nome acessível, foco visível, área de
  toque de 44 px, teclado; responsivo a partir de 320 px.
- **Textos:** revisados com `design:ux-copy` na implementação.
- **Performance:** uma consulta por `@@unique` no callback; lista de
  identidades por índice de `userId`. Os ícones dos botões são SVG inline,
  sem script de terceiros.

## 9. Etapas de entrega

Cada etapa é um PR. `make check-rapido` por etapa, `make check` antes do push,
CI verde e `make merge PR=N`. A troca em produção segue pela fila da FORGE.

| Etapa                 | Objetivo                                                                                                                                                                                       | Arquivos prováveis                                                                                                                      | Risco                                               | Critério de aceite                                                                                          |
| --------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| 076.0                 | Este plano, índice, espelho no LegisPro e §1.1 do padrão de segurança                                                                                                                         | `docs/features/*`, `cybersecurity/padrao-de-seguranca.md`, `legispro/docs/legispro/FEATURE-076-*`                                       | Nenhum                                              | Documentos revisados pelo dono                                                                              |
| 076.1                 | Spike do issuer da Microsoft e núcleo puro: registro de provedores, `resolveSocialIdentity`, e-mail confiável, normalização do issuer, e-mail canônico                                         | `Back_end/src/lib/auth/social/*`                                                                                                        | Auth.js beta                                        | Testes unitários de cada ramo; nenhuma rota nem migration                                                   |
| 076.2                 | Migrations aditivas (`UserIdentity`, `SocialAuthTicket`, `User.hasPassword`, `SaasTrialClaim`) e backfill idempotente; `canLoginWithPassword` com `hasPassword`                                | `Back_end/database/schema.prisma`, `migrations/*`, `lib/usuarios/types.ts`, `lib/saas-signup/trial-claim.ts`, `scripts/backfill-trial-claims.ts` | Backfill                                            | Migração aplicada no `leadforge_test`; contagens do backfill conferem; suítes de login verdes               |
| 076.3                 | Registro contra teste repetido no cadastro com senha e na concessão; textos "teste já usado"; limpeza diária                                                                                   | `lib/saas-signup/trial-claim-store.ts`, `lib/saas-catalog/repository.ts`, `lib/saas-signup/provision.ts`, `add-product.ts`, `cron.controller.ts` | Mudança de regra da 074                             | Concessões simultâneas → uma; alias `+tag` recusado; sem segredo ou sem backfill → nenhum teste; rotação entre instâncias sem duplicidade; concessões antigas intactas                            |
| 076.4                 | Login social: provedores atrás das flags, `signIn` → ticket, `social-ticket` com 2FA, recusas, rate limit, trilha; `/login/social`                                                            | `Front_End/src/auth.ts`, `auth.social.ts`, `app/login/social/*`, `app/api/auth/social/iniciar`, `lib/auth/social/{ticket,flow,cookies}.ts` | Gravação de cookie no handler do Auth.js (resolvido, §7.8) | Integração com provedor OIDC simulado: entrar, recusar cada caso, 2FA exigido                               |
| 076.5                 | Cadastro social (contexto da 074) com termos, maioridade, Turnstile, código quando o e-mail não é comprovado, conversão e consentimento; conta sem senha (`password` NULL)                     | `app/cadastro/social/*`, `app/api/auth/cadastro/social/route.ts`, `app/api/auth/social/iniciar`, `lib/auth/social/{signup,signup-context,signup-email}.ts`, `lib/saas-signup/repository.ts`, migration `20270102100000` | Regressão do cadastro; tomada de conta antecipada | Conta sem senha criada só com posse provada; uma conta por ticket, identidade e e-mail; evento só com consentimento |
| 076.6                 | Segurança da conta: listar, vincular com reautenticação (e gravar o registro de teste da identidade nova com a retenção original, §7.7), desvincular com a regra do último método; "esqueci minha senha" para conta sem senha; avisos e trilha                                 | `(flow)/flow/configuracoes`, `components/panel/conta/{MetodosAcessoCard,SegurancaCard}.tsx`, `app/api/painel/conta/identidades/*`, `app/api/painel/conta/2fa/disable`, `app/api/auth/redefinir`, `lib/auth/social/{account,account-intent}.ts`, `lib/auth/account-notices.ts`, migration `20270103100000` | Perda de acesso                                     | Último método recusado; vínculo de outra conta recusado; aviso enviado                                      |
| 076.7                 | `SocialSignInButtons` em `/login` e no teste grátis; cartão de métodos em `/cadastro/painel`; estados, desistência e acessibilidade; origem no funil (§7.11)                                     | `components/ui/SocialSignInButtons.tsx`, `app/login/*`, `components/checkout/TesteLegispro.tsx`, `app/checkout/page.tsx`, `app/cadastro/painel/*`, `lib/saas-signup/trial-funnel.ts`, migration `20270104100000` | Marca dos provedores                                | Conferido no navegador (desktop, celular, teclado)                                                          |
| 076.8 (LegisPro)      | Botão do Google no login do LegisPro; `via` (lista fechada) em `/painel/login/leadforge` e em `/api/saas/legispro/entrar`; flag; destino da ponte aceito depois do login; monitor de acessos por conta (§7.12) | `legispro/src/app/painel/login/*`, `legispro/src/lib/platform/leadforge-entry.ts`, `Front_End/src/app/api/saas/legispro/entrar/route.ts`, `app/login/*`, `lib/monitoramento/access-tenant.ts`, `auth.ts` | `via` como redirecionamento aberto                  | Valor fora da lista ignorado; titular entra no escritório pelo Google no navegador                          |
| 076.9                 | Ativação: configuração externa, `env.example`, roteiro de ligar as flags (Google primeiro, Microsoft depois)                                                                                  | `env.example`, `docs/padroes-infraestrutura.md`                                                                                         | Homologação do Google                               | Login real com o Google homologado; `SOCIAL_LOGIN_GOOGLE_ENABLED` ligada pela FORGE só com autorização de publicação e aceite jurídico. **Microsoft fora da primeira liberação** (liberação própria depois) |

Dependências: 076.1 → 076.2 → (076.3, 076.4) → 076.5 → (076.6, 076.7) → 076.8
→ 076.9.

## 10. Validação

- **Unitários** (`lib/auth/social/*.test.ts`): e-mail confiável (Google com e
  sem `hd`, `email_verified` falso, Microsoft pessoal e corporativa); issuer
  (Google com e sem `https://`, `tid` trocado, `aud` errado, assinatura
  inválida, `{tenantid}` literal); e-mail canônico (tabela de casos);
  decisão de resolução em cada ramo; regra do último método.
- **Integração** (`leadforge_test`, sem rede, provedor OIDC simulado com JWKS
  próprio):
  - cadastro social com e-mail confiável e não confiável;
  - login (vinculado, suspenso, tenant inativo, IA, Master, agência, 2FA,
    dispositivo confiável, revogação);
  - conta existente sem vínculo;
  - vincular e desvincular;
  - concorrência (callbacks simultâneos, ticket duplo, concessões
    simultâneas);
  - troca de provedor com o mesmo e-mail (sem segundo teste);
  - isolamento entre tenants;
  - regressão de login, cadastro, recuperação, 2FA, Turnstile,
    `checkout-ticket`, maioridade, ponte e `test/architecture.test.ts`.
- **E2E** (Playwright, provedor simulado): botão → cadastro social → painel →
  "Abrir LegisPro"; login do LegisPro → LeadForge → escritório.
- **Navegador:** estados da §8.5 no desktop, no celular e pelo teclado. Login
  real com contas Google e Microsoft de desenvolvimento antes de ligar as
  flags em produção.

## 11. Riscos e pontos em aberto

| Risco ou pendência                                      | Tratamento                                                                                                                             |
| ------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| Issuer multi-tenant da Microsoft no Auth.js | **Resolvido no spike da 076.1**: o Auth.js 0.41.3 trata o caso (§5.4) |
| Auth.js 5 ainda beta                                    | Versão fixada; testes de contrato do callback; atualização só com changelog lido                                                       |
| Recuperação de senha em conta sem senha | **Resolvido na 076.6:** a redefinição liga `hasPassword` (§7.3) |
| Reversão depois da ativação | O `down.sql` recusa quando há conta sem senha, identidade ou registro por provedor (§7.6) |
| Gravar cookie a partir do callback `signIn` | **Resolvido na 076.4** (§7.8): contexto próprio em volta da rota do Auth.js, validado no `next dev` real |
| Login social real nunca testado | Tudo foi validado com provedor **simulado**. Antes de ligar o Google: homologação com o cliente OAuth já configurado pela FORGE. A Microsoft só será testada de verdade na liberação dela |
| Microsoft fora da primeira liberação | Código e testes simulados preservados; `SOCIAL_LOGIN_MICROSOFT_ENABLED=false`; sem botão; o callback recusa. Ligar exige registro no Entra, verificação do publicador e homologação própria |
| Auth.js muda o comportamento do `signIn` com texto | A sessão depende de o `signIn` devolver um caminho; o `jwt` recusa conta OAuth/OIDC como segunda trava; 21 testes caem se o callback devolver `true` |
| Contexto da requisição perdido (`AsyncLocalStorage`) | Sem contexto, o callback recusa (falha fechada) e registra `no_request_context` |
| Pessoa perde a conta Google ou Microsoft                | Regra do último método; convite para cadastrar senha ou segundo provedor                                                               |
| Recuperação por e-mail como porta lateral               | Já existe hoje; aviso de troca (SEC-013) e revogação de sessões                                                                         |
| Consentimento bloqueado em tenants corporativos         | Verificação do publicador na Microsoft (§12); mensagem orientando o administrador do diretório                                         |
| Prazo de 24 meses do registro de teste                  | **Pendente:** confirmação jurídica                                                                                                      |
| Segredo ausente ou inválido | Falha fechada: teste indisponível com texto neutro; compra, login e assinaturas seguem (§7.7). Configurar o segredo antes de publicar a 076.3 |
| Janela entre o deploy e o backfill | Teste indisponível até a marca do backfill completo. Rodar o backfill assim que todas as instâncias estiverem na 076.3 (§7.7) |
| Rotação do segredo entre instâncias | Dual-write e conferência das duas versões, lock por produto; só v2 sem marca da v2 fica indisponível (§7.7) |
| Vínculo de provedor depois do teste | **Decidido:** a 076.6 grava o registro por provedor da identidade nova com a data e o vencimento da concessão original (§7.7) |
| Política de Privacidade e novo aceite                   | **Pendente:** texto novo (dados do provedor, registro de teste) e decisão se a versão nova exige novo aceite (`terms.ts`)              |
| Cadastro social só no teste do LegisPro (076.5) | Compra ("assinar") e Flow continuam pelo cadastro com senha; ampliar exige os dados cadastrais (CPF/CNPJ, endereço) na tela social. Decisão do dono |
| Conta sem senha e 2FA | **Resolvido na 076.6:** desligar com novo login no provedor vinculado mais o código (§7.10) |
| Reautenticação pelo Google sem `auth_time` (076.6) | **Resolvido na revisão:** a volta do provedor não basta; exige também o código do 2FA ou o código no e-mail da conta. Resta: numa conta Gmail sem 2FA, a caixa de e-mail e o login social são a mesma conta Google; o código prova o acesso à caixa, não um fator independente. Recomendação na tela: ligar o 2FA. Melhoria: aceitar `auth_time` recente se a FORGE ligar "Session age claims" |
| Trilha de conta SaaS sem tenant (076.6) | **Resolvido na revisão:** vai para `AccountSecurityEvent` (sem tenant), não para o tenant da agência. Ainda sem tela de consulta (leitura pelo suporte no banco). **Monitor de acessos resolvido na 076.8** (§7.12): falha de conta conhecida vai para o tenant da conta; cadastro SaaS sem escritório não grava. Falha de e-mail inexistente continua no tenant padrão |
| Cartão de métodos só no Flow (076.6) | **Resolvido na 076.7:** o cartão também está em `/cadastro/painel` e volta para lá |
| Envio do código falhou (076.5) | A resposta é a mesma de sucesso (não revela se o e-mail tem conta); a pessoa pede outro código (até 3). Falha registrada no log, sem e-mail |
| Dados pessoais no ticket de cadastro (076.5) | E-mail, nome e contexto ficam no ticket até 30 min e saem na limpeza diária (até 24 h depois de vencer), como os demais tickets |
| Origem `google`/`microsoft` no funil | **Resolvido na 076.7:** `signupVia` no rascunho e contagem por origem (§7.11). Rascunhos anteriores contam como `unknown`. Ainda sem tela: a leitura é pela função |
| Tela `/cadastro/social` sem botões de entrada | **Resolvido na 076.7:** "Continuar com o Google" no teste grátis, com o contexto do cadastro |
| Desistência × erro do provedor (076.7) | O Auth.js devolve os dois como `OAuthCallbackError`, sem o motivo na URL. Os dois voltam sem aviso. No Google, erro de configuração (cliente ou URI errados) fica na própria tela do Google e não chega aqui; conferir na homologação |
| Ordem de ligar as flags (076.8) | `SOCIAL_LOGIN_VIA_LEADFORGE_ENABLED` (LegisPro) só depois de `SOCIAL_LOGIN_GOOGLE_ENABLED` (LeadForge). Ao contrário, o botão do LegisPro abre o login comum da LeadForge (sem erro, mas sem o Google) |
| Pessoa da equipe do LegisPro clica no Google (076.8) | Sem conta LeadForge: "Não encontramos uma conta ligada a este acesso" na LeadForge, sem token. O aviso abaixo do botão diz que é só para o titular |
| Banner de cookies da LeadForge na volta do Google (076.8) | Quem chega pela primeira vez ao domínio da LeadForge vê o banner em `/login/social`. Comportamento geral do site, fora da 076.8 |
| Entrada no LegisPro (076.9) | A ponte consumiu o token em banco descartável e abriu a sessão do titular no dashboard em desktop e celular. Homologação com Google real pendente. |
| `CadastroWizard` sem botão social (076.7) | Coerente com a 076.5 (cadastro social só no teste). Compra e Flow continuam com e-mail e senha; quem já tem conta Google vinculada entra pelo `/login` |

## 12. Configuração externa

**Google Cloud** (projeto próprio, separado do cliente da Agenda do LegisPro).
**Feito pela FORGE** (2026-12-19): cliente OAuth e variáveis de produção
configurados; callback autorizado
`https://leadforgedigital.com.br/api/auth/callback/google`. Os valores não
ficam no repositório.

- Tela de consentimento: tipo Externo, nome, logo, e-mail de suporte,
  domínios autorizados, URLs de privacidade e termos. Escopos `openid`,
  `email`, `profile`. Publicar "Em produção" (o logo exige verificação de
  marca).
- Cliente "Aplicativo da Web" com redirect exato
  `https://<painel>/api/auth/callback/google`, e um cliente separado para o
  desenvolvimento local.

**Microsoft Entra** (registro de aplicativo) — **fora da primeira liberação**;
não configurado. Quando for ligada:

- Tipos de conta: qualquer diretório organizacional e contas pessoais.
  Redirect Web `https://<painel>/api/auth/callback/microsoft-entra-id`, e um
  registro separado para desenvolvimento.
- Segredo de cliente com validade de até 24 meses, com rotação agendada junto
  da FORGE (ou certificado). Permissões delegadas `openid`, `profile`, `email`,
  sem Microsoft Graph. Claim opcional `email` no ID token, só para exibição.
- Verificação do publicador (Microsoft Partner Center).

**Variáveis de ambiente**

| Repositório | Variável                                                                          |
| ----------- | --------------------------------------------------------------------------------- |
| LeadForge   | `AUTH_GOOGLE_ID`, `AUTH_GOOGLE_SECRET`                                            |
| LeadForge   | `AUTH_MICROSOFT_ENTRA_ID_ID`, `AUTH_MICROSOFT_ENTRA_ID_SECRET`                    |
| LeadForge   | `SOCIAL_LOGIN_GOOGLE_ENABLED` (`false` até a homologação e a autorização), `SOCIAL_LOGIN_MICROSOFT_ENABLED` (`false`; fora da primeira liberação) |
| LeadForge   | `TRIAL_CLAIM_HMAC_SECRET` (mínimo 32 caracteres), `TRIAL_CLAIM_HMAC_KEY_VERSION` (padrão 1), `TRIAL_CLAIM_HMAC_SECRET_PREVIOUS` (só na rotação) |
| LegisPro    | `SOCIAL_LOGIN_VIA_LEADFORGE_ENABLED` (padrão desligado)                            |

`AUTH_URL` e `AUTH_SECRET` já existem.

**Cloudflare:** sem cache e sem desafio do WAF em `/api/auth/*`.

### Monitor de acessos na 076.9

A listagem exige administrador e usa o tenant da sessão tanto na consulta quanto na contagem. O evento pode conter e-mail tentado, IP e descrição do dispositivo. Um vínculo removido deixa de encaminhar eventos ao escritório anterior. Se faltar vínculo ativo, a falha de uma conta com cadastro SaaS fica sem evento. Para contas legadas sem cadastro SaaS e para e-mail desconhecido, permanece a regra de atribuição ao tenant padrão. As evidências de homologação devem trazer apenas contagens e resultados por cenário.

**Validação local da ponte.** A LeadForge sinaliza no provisionamento autenticado quando o titular não tem senha. Na criação dessa conta o LegisPro grava `passwordHash = NULL`, abre a sessão pela ponte e encaminha ao dashboard. A mensagem de boas-vindas desse titular aponta para o login. A ressincronização preserva as credenciais e a política de senha de contas existentes.

O layout exclui os scripts de analytics das telas de login, cadastro, conta, recuperação, convite, verificação e entrada no teste gratuito. Páginas públicas comerciais e o checkout de planos mantêm a medição autorizada. O Turnstile continua disponível para verificação humana.

**Resultado local.** As 25 verificações de navegador passaram com Google simulado e dois bancos descartáveis. O primeiro acesso abriu `/painel/dashboard` sem criação de senha. Com consentimento prévio, o navegador tentou carregar Umami e Google Analytics na landing pública do LegisPro; nas telas de autenticação verificadas nenhuma dessas tags foi solicitada. Os domínios externos foram interceptados durante a conferência.

### Checklist da 076.9 para a FORGE

- [ ] Ordem dos PRs e das imagens: LegisPro primeiro, com a migration `20270105100000_owner_passwordless_076_9` e o consumidor compatível com os payloads antigos; LeadForge depois, com migrations pendentes da série 076 e o novo campo opcional da ponte. Conferir CI, SHA e digest no forge-deploy para cada sistema. A etapa de preparação mantém as flags desligadas.
- [ ] Antes da publicação da LeadForge, conferir chave e versão do registro do teste grátis em todas as instâncias. Com as migrations aplicadas e a mesma versão em toda a frota, rodar o backfill integral conforme §7.7: relatório, aplicação com confirmação do banco, novo relatório; exigir marca da versão atual, conclusão e zero pendências.
- [ ] Registrar os dois SHAs candidatos, os resultados de cada gate e a chegada ao painel com sessão de titular no escritório correto. Validar em dois bancos descartáveis e conferir os eventos pelo tenant. Falha de provisionamento ou ausência de sessão bloqueia a publicação.
- [ ] Em homologação isolada, usar cliente OAuth próprio, URI de retorno exata do painel, contas de teste nominadas, dados fictícios e ponte apontando para o LegisPro de homologação. Confirmar migrations e conclusão do backfill (§7.7). Obter autorização da FORGE antes de ligar qualquer flag.
- [ ] Com autorização específica para homologação, habilitar Google na LeadForge e depois a entrada pela ponte no LegisPro. Exercitar consentimento e desistência com Google real, cadastro novo, titular existente em desktop e celular, equipe com senha e conta sem vínculo. Conferir que cada sessão abre o escritório esperado e que o escritório anterior não recebe eventos de uma pessoa removida.
- [ ] Registrar data, versões, cenário, resultado e responsável. Omitir e-mail, IP, identificadores de contas, cookies, tokens e URLs de callback com parâmetros das evidências compartilhadas.
- [ ] Solicitar aceite jurídico e autorização de publicação após os testes. Confirmar novamente o destino da ponte, o cliente e a URI de produção. A FORGE autoriza separadamente a ativação em produção na mesma ordem e o envio do comunicado.
- [ ] Em caso de sessão no escritório errado, dados de outro tenant ou falha de entrada, interromper a liberação. Desligar primeiro a entrada social no LegisPro e depois o Google na LeadForge, recarregar a configuração e conferir os dois logins por senha e a ausência dos botões. Se houver sessão indevida, encaminhar à FORGE para revogação e apuração. Para titulares que criaram a conta só pelo Google, verificar a recuperação de senha pelo e-mail da conta na LeadForge (§7.3). Manter o LegisPro compatível com hashes nulos durante o rollback. Uma reversão da coluna para obrigatória exige plano de dados próprio; nunca preencher uma senha artificial para reverter o schema. Preservar identidades, aceites e registros do teste gratuito. Microsoft permanece desligada em todos os ambientes desta liberação.

**Comunicado para envio após a liberação**

Quem é titular de um escritório no LegisPro poderá selecionar **Continuar com o Google** na tela de login. Use a conta Google vinculada ao seu acesso na LeadForge. Depois de confirmar a conta, você voltará ao seu escritório no LegisPro. Quem usa e-mail e senha poderá continuar entrando como antes, inclusive os integrantes da equipe.

## 13. Andamento

| Data       | Etapa | Entregue                                                                                     | PR | Observação                                                   |
| ---------- | ----- | -------------------------------------------------------------------------------------------- | -- | ------------------------------------------------------------ |
| 2026-12-18 | 076.0 | Auditoria, plano aprovado, índice, espelho no LegisPro e §1.1 do padrão de segurança         | #725 | Mesclada (merge `09f09f3a`); espelho no LegisPro no PR #150 (merge `35a117a`). Worktrees a partir de `origin/main` (`fa64f3c8` aqui, `373caed` no LegisPro) |
| 2026-12-18 | 076.1 | Spike de compatibilidade (§5.4) e núcleo puro em `Back_end/src/lib/auth/social/` (`providers`, `claims`, `canonical-email`, `resolve`); `Front_End/src/auth.social.ts` (ainda fora do `auth.ts`); 59 testes unitários e 27 de contrato **simulados** | #725 | Mesclada. Sem dependência nova nem atualizada. Login real com Google e Microsoft **não** feito: exige credenciais de desenvolvimento (076.9) |
| 2026-12-18 | 076.1 (revisão) | Correções pedidas pelo dono: **só Gmail** (`@gmail.com`/`@googlemail.com`, `email_verified` e sem `hd`) dispensa a verificação; e-mail externo do Google, Workspace e Microsoft exigem código (`googleEmailOwnershipProven`). **Assinatura do id_token conferida** com o `jose` 6.2.7 já instalado (`lib/auth/social/id-token.ts`, `socialIdentityFromAccount` em `auth.social.ts`), §5.4 | #725 | Mesclada. `jose` declarado no `package.json` na versão já instalada (lockfile: 1 linha). Testes: 82 unitários do núcleo + 30 da assinatura + 31 de contrato **simulados**; mutações (regra antiga do e-mail; sem conferir assinatura) derrubam 7 e 23 testes |
| 2026-12-18 | 076.2 | Migration `20270101100000_social_login_076` + `down.sql` (§7.1 a §7.3, §7.6); `trial-claim.ts` (HMAC, versões, validade); `scripts/backfill-trial-claims.ts`; `canLoginWithPassword` exige `hasPassword` | #725 | Mesclada. Validado num Postgres 16 descartável (container próprio, em memória): dados antes e depois idênticos (hash por tabela), `migrate diff` vazio, `down.sql` recusa nos 3 casos e reverte limpo, reaplicação ok. 46 testes de integração das travas (concorrência de vínculo, ticket e registro), 5 do backfill, 24 unitários do HMAC. Backfill de produção **não** rodado: depende do segredo e da 076.3 |
| 2026-12-18 | 076.3 | Conferência e gravação do registro na transação da concessão (`trial-claim-store.ts`, `grantInitialPromotion` com `trialClaims` obrigatório); **falha fechada** sem segredo válido ou sem marca do backfill (migration `20270101110000`, tabela `SaasTrialClaimBackfill`); 409 neutro no teste, compra sem teste, "Adicionar LegisPro" recusado com aviso; dual-write na rotação; lock por produto; validade; cron `saas-registro-teste-retencao`; backfill reconhece e grava as duas versões, grava a marca e as identidades vinculadas (§7.7) | #725 | Mesclada. Validado no Postgres descartável: 26 testes de integração da 076.3 (falha fechada nos 3 casos, senha/Google/Microsoft, 6 cadastros simultâneos, rotação entre instâncias com v1 × v2+v1 em paralelo, ordem de publicação e backfill), 9 do backfill, 3 da rota de adicionar, 4 da rota de concluir, 4 da tela, trava estrutural do modo de teste. 107 arquivos e 1641 testes das áreas vizinhas (074, catálogo, cobrança, cron) passam. `make check-rapido` no banco descartável: saída 0 (unitários 7314, integração 4839, Prisma, Prettier, TypeScript e ESLint ok). O teste intermitente do CRM passou nesta execução e segue aberto como Bug-046. `make check` completo não rodado |
| 2026-12-18 | 076.4 | Login social atrás das flags (commit local; ajuste de UX do código exigido no meio da tentativa): `iniciar` (vínculo do navegador), callback `signIn` → ticket `login` (nunca sessão), `social-ticket` com 2FA, recusas, limites, trilha, `/login/social`, aviso em `/login`, `pages.error`, limpeza diária `auth-social-tickets-limpeza` (§7.8) | — | Commit local `920ab342`, sem push. **Tudo com provedor simulado; nenhum login real.** Integração (handler real do Auth.js, banco descartável): 37 testes; tickets: 8; cookies: 5; tela de login: 1 novo. Mutações: 12 distintas, todas derrubam algum teste (callback devolvendo `true` derruba 21; as 4 que o fluxo completo não pegava, por ser defesa em dobro, caem nos testes diretos do ticket). No `next dev` real com provedor falso por preload: 23/23 com flags ligadas (cookie do ticket gravado na resposta, corrida 5 → 1 sessão, replay, `state` adulterado, cancelamento, 2FA, login com senha) e 4/4 com flags desligadas |
| 2026-12-18 | 076.5 | Cadastro social (§7.9): `iniciar` com contexto assinado e preso ao vínculo; callback grava o ticket `signup` (30 min) só com contexto; `/cadastro/social` e `POST /api/auth/cadastro/social`; conta criada só com a posse do e-mail provada (Gmail na hora; senão código no e-mail, sem criar usuário antes); **sem senha** (`password` NULL, CHECK de coerência); uma transação para ticket + usuário + identidade + rascunho + aceite + indicação; sessão pelo `social-ticket`; teste pelo caminho da 074 com o registro da 076.3 incluindo a identidade | — | Commit local, sem push. **Tudo com provedor simulado; nenhum login ou cadastro real.** Banco descartável: integração de ponta a ponta pelo handler real do Auth.js 25 testes (Gmail, código, conta existente sem revelar, sem e-mail do provedor, replay, 3 envios simultâneos → 1 conta, 2 navegadores com a mesma identidade → 1 conta, outro navegador, contexto adulterado ou de outro começo, CSRF, corpo sem produto/senha, Turnstile, teste desligado, consentimento, provedor desligado, registro anti-repetição reconhecendo a identidade); travas da migration 5 (+ ajuste da suíte da 076.2 à regra nova); contexto 6 e e-mail 3 unitários; tela 4. Mutações: 12 distintas, todas derrubam algum teste. Regressões direcionadas (cadastro 074, concessão, 076.3, 076.4, 2FA, usuários, arquitetura): 86 arquivos, 948 testes. `make check-rapido` no banco descartável: passou (853 unitários, 4185 de integração). `make check-build`: passou. **`next dev` real** com IdP e Turnstile simulados: 20/20 (página sem campo de senha, CSRF 403, Turnstile inválido 403, conta Gmail criada sem senha e com identidade, replay 410, sessão sem tenant, checkout e `provision_trial` com `charged:false`, mesma identidade → login, Microsoft pede código e não cria conta antes dele, código errado 400, início de login → sem conta); na organização do teste: 0 cobranças, 0 assinaturas, 0 tentativas de pagamento, 1 concessão. `make check` completo não rodado |
| 2026-12-19 | 076 (planejamento) | Primeira versão só com Google (decisões de 2026-12-19); Google independente da Microsoft; documento alinhado ao código validado (§5.3, §5.4, §5.6, §6, §7.2) | — | Teste novo: Google ligado sem nenhuma variável da Microsoft entra; a Microsoft não começa e o callback dela recusa sem gravar nada (mutação "um provedor ausente desliga todos" derrubada) |
| 2026-12-19 | 076.6 | Segurança da conta (§7.10): listar, vincular (intenção assinada de 5 min + confirmação na sessão) e desvincular com reautenticação recente e regra do último método sob `FOR UPDATE`; ticket `reauth` (migration `20270103100000` + `down.sql`); primeira senha com `hasPassword` e aviso próprio; 2FA de conta só social; registro do teste para identidade vinculada depois, com as datas da concessão original; CSRF, limites, trilha e avisos. **Revisão do dono (2026-12-19):** a volta do provedor sozinha não prova login recente — exige também o código do 2FA ou um código no e-mail da conta (preso ao ticket, 5 tentativas); a redefinição de senha (inclusive a primeira) exige o 2FA antes de gastar o link; conta sem escritório grava em `AccountSecurityEvent`, não no tenant da agência; limpeza de tickets de cadastro nos testes | — | Commit local, sem push. Banco descartável, provedores **simulados**: 21 testes de integração da 076.6, 7 da redefinição, 4 da migration, 4 da intenção, 9 de componente; nenhuma sobra de ticket, identidade ou trilha depois de cada suíte social; `make check-rapido` passou (898 unitários e 4.449 de integração afetados); `next dev` real 34/34 (antes da revisão). Mutações: 18 de 19 mortas; a M15 sobrevive por ser defesa redundante. O gerador do código foi trazido para o módulo para a rota liberada a tenant SaaS não alcançar o CRM da agência (`tenant-scope.arch`). Nenhum login real em Google ou Microsoft |
| 2026-12-19 | 076.6 (commit) | Revisão aprovada pelo dono; `make check-rapido` e Gitleaks limpos | — | Commit local `aaf2d088`, sem push |
| 2026-12-19 | 076.7 (commit) | Aprovada pelo dono; Gitleaks limpo | — | Commit local `d0e93d89`, sem push |
| 2026-12-19 | 076.7 | Botões em `/login` e no teste grátis; Microsoft oculta enquanto desligada; cartão de métodos em `/cadastro/painel`; estados de carregando e erro; desistência sem aviso (e de volta ao teste quando começou nele); banner de cookies fora do `/cadastro/social`; botão de uma linha em 320 px; `signupVia` e funil por origem (§7.11) | — | Sem commit (aguarda autorização). **Provedor simulado; nenhum login real.** Testes: 7 do componente, 2 do teste grátis, 3 do `/cadastro/painel`, 3 da tela de login, 2 do funil por origem, 2 do banner; integração: origem `google`/`password` gravada, funil por origem e CHECK no banco, volta a `/cadastro/painel`. Navegador (Chrome do sistema, `next dev` real, banco descartável, ida ao Google interceptada e devolvida ao callback local): 60/60 em 1280, 375 e 320 px (teclado com foco visível, Enter, 44 px, sem rolagem lateral, erros 500/429, desistência, login com senha e senha errada, teste até `/cadastro/social`, vínculo pelo `/cadastro/painel`); nenhum pedido ao Google ou à Microsoft reais |
| 2026-12-19 | 076.8 | Botão do Google no login do LegisPro pela ponte (flag e lista fechada); `via` na ponte e no `/login` da LeadForge, com início automático só a caminho da ponte; destino da ponte aceito depois do login (com senha também); desistência de volta ao LegisPro; monitor de acessos por conta; código por e-mail sem o nome de segundo fator; espelho do LegisPro atualizado; tela do LegisPro rola em vez de cortar em 320×568 (§7.12) | — | Commit local da 076.8 concluído. **Google simulado; nenhum login real.** LeadForge: 5 testes de integração do monitor (a mutação "cadastro SaaS no tenant padrão" derruba 2), 5 da rota da ponte, 2 do destino, 2 do `/login`, 2 do botão. LegisPro: 9 novos; 5.932 testes unitários passam. Navegador (Chrome, `next dev` dos dois sistemas, banco descartável): 47/47 em 1280×800, 375×667 e 320×568 (teclado, 44 px, nada cortado; titular até o token `owner` conferido em desktop e celular; "Voltar" sem reabrir o Google; não titular, sem conta e Master sem token; desistência de volta ao LegisPro; `via` e `next` adulterados ignorados; senha pela ponte chega ao LegisPro) |
