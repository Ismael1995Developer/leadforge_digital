# Feature-076 — Login social (Google e Microsoft) e cadastro simplificado

| Campo        | Valor                                                                                                                         |
| ------------ | ----------------------------------------------------------------------------------------------------------------------------- |
| Status | Em execução (076.0 a 076.3 na branch publicada, sem PR; 076.4 em commit local) |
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
      ├─ intenção LINK válida             → vincula       → /dashboard/conta#seguranca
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

Quando o e-mail não comprova a titularidade, o cadastro social segue, mas o
painel só abre depois do código (`EmailVerificationCode`, o mesmo do cadastro
com senha), e a mensagem de "conta existente" é a genérica de hoje.

### 5.4 Compatibilidade do Auth.js (resultado do spike da 076.1)

Conferido no código instalado (`next-auth` 5.0.0-beta.32, `@auth/core`
0.41.3, `oauth4webapi` 3.8.6) e num fluxo completo simulado
(`Front_End/src/auth.social.contract.test.ts`). **Nenhuma dependência
precisa ser atualizada nem acrescentada.** O `jose` deixou de ser necessário.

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
| Rotas                                                                             | `Front_End/src/app/api/auth/cadastro/social`, `app/api/painel/conta/identidades` (Next, como as irmãs `api/auth/*` e `api/painel/conta/*`) |
| Botões                                                                            | `SocialSignInButtons` em `Front_End/src/components/ui` e no LegisPro em `src/components` |

### 5.6 Provedores por configuração

`lib/auth/social/providers.ts` lista os provedores com `enabled` lido de
`SOCIAL_LOGIN_GOOGLE_ENABLED` e `SOCIAL_LOGIN_MICROSOFT_ENABLED` (padrão
desligado). Sem client id ou secret, o provedor fica desligado. Um provedor
desligado não entra em `providers`, não aparece em tela, e o callback dele
responde "indisponível". Provedor novo = uma entrada no registro, regra de
e-mail confiável própria e configuração.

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
2. **Sem senha para conta só social.** A conta recebe um hash aleatório
   inutilizável e `hasPassword = false`. "Esqueci minha senha" **define** a
   primeira senha (prova posse do e-mail) e liga `hasPassword`.
3. **Recusa social:** `isMasterAdmin`, vínculo ativo com o tenant da agência,
   `kind !== HUMAN`, `active = false`, tenant inativo e provedor desligado.
   Mesma resposta genérica, `LOGIN_FAILED` na trilha. Essas contas também não
   conseguem vincular provedor.
4. **Sem escalada:** a conta social nasce pelo mesmo `registerPublicSignup` e
   provisionamento do cadastro com senha (mesmo papel, espaços e tenant).
   Nenhum claim do provedor (`hd`, `tid`, grupos, papéis) vira permissão.
5. **Cadastro social** (`/cadastro/social`): nome e e-mail do provedor
   aparecem só para leitura. A tela pede o nome do escritório (opcional,
   padrão do teste), a declaração de maioridade (data opcional, como na 074),
   o aceite de termos e privacidade e o Turnstile. Não pede senha. Produto e
   intenção (`teste`/`assinar`), indicação e `lp_meta_attr` atravessam o
   redirect num cookie de intenção assinado, gravado antes de sair para o
   provedor.
6. **Teste gratuito:** a mesma política de `getPublicOffer`; teste desligado
   ou desconhecido responde como na 074. Com registro já existente (§7.4), a
   conta nasce como compra: "Este e-mail já usou o teste grátis. Você pode
   assinar."
7. **Conversão e consentimento:** `sendLegisproCompleteRegistration` só na
   criação, com a mesma regra de consentimento (`hasMarketingConsentFromRequest`
   ou `lp_mkt_consent`). O funil `trial-funnel` conta o cadastro social como os
   outros, com a origem `google`/`microsoft` em lista fechada.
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

`tokenHash @unique`, `purpose` (`login | signup | link`), `userId?`,
`provider`, `issuer`, `subject`, `email?`, `emailOwnershipProven`, `name?`,
`browserBindingHash`, `expiresAt` (5 min no uso), `usedAt`. A 076.2 trocou o
JSON `identity` previsto por colunas, para o banco conferir cada campo.
Consumo atômico (`updateMany where usedAt is null and expiresAt > now`).
Tickets usados ou vencidos há mais de 24 h são apagados pela limpeza diária
(cron `auth-social-tickets-limpeza`, 03:55, 076.4; os dados da identidade são
pessoais e não ficam além disso).

CHECKs: `login` e `link` sempre com `userId`, `signup` nunca; os dois hashes
em hexadecimal de 64; validade de no máximo **10 minutos** a partir da
criação e `usedAt` nunca antes dela; emissor e `subject` como na
`UserIdentity`; e-mail em minúsculas e nome até 200.

### 7.3 `User.hasPassword`

`Boolean @default(true)` (as contas atuais ficam `true`: no Postgres 11+ a
coluna com default constante não reescreve a tabela, e o default é o
backfill). `password` continua `NOT NULL`. `canLoginWithPassword` exige
`hasPassword` (076.2). A rota de desligar o 2FA confere a senha: numa conta
sem senha ela falha fechada (o hash é inutilizável); a tela própria para esse
caso é da 076.6. **Antes de ligar as flags**, a recuperação de senha precisa
gravar `hasPassword = true` ao definir a senha (076.6).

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
| Identidade nova, e-mail livre              | `/login?social=sem-conta`         | nada (cadastro social é da 076.5)       |
| E-mail de conta existente, não comprovado  | `/login?social=sem-conta`         | nada (mesma mensagem: não revela conta) |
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

## 8. Segurança

| Item                       | Como fica                                                                                                                                                                                                                                                    |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| state, nonce, PKCE         | `checks: ["pkce", "state", "nonce"]` nos dois provedores; cookies do Auth.js httpOnly, `__Secure-` em HTTPS                                                                                                                                                  |
| issuer e audience | Conferidos pelo oauth4webapi no callback (Google pelo discovery; Microsoft pelo discovery do `tid` real, §5.4) e de novo por `verifiedSocialIdentity` e `socialIdentityFromClaims` |
| Assinatura do id_token     | Conferida no `signIn` com as chaves públicas do provedor (`jose`, só RS256, URL fixa); falha recusa (§5.4) |
| Identidade do provedor     | `(issuer, subject)` único; nada de e-mail como chave                                                                                                                                                                                                         |
| Sequestro de conta         | Sem vínculo por e-mail; vincular exige sessão **e** reautenticação recente (senha + TOTP, ou novo login no provedor com `prompt=login`, `max_age` e `auth_time` conferidos); intenção LINK num cookie assinado amarrado ao `userId` e ao ticket |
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
  senha é trocada por um novo login no provedor.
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

- **Botões oficiais** (diretrizes de marca do Google e da Microsoft):
  "Continuar com Google" (logo "G" oficial, fundo claro) e "Entrar com a
  Microsoft" (logo de quatro quadrados). Ficam acima do formulário, com o
  divisor "ou com e-mail", em `/login`, no `CadastroWizard` e no login do
  LegisPro.
- **Estados:** carregando (botão desabilitado, `aria-busy`, "Abrindo
  Google…"); cancelado no provedor (volta sem erro); erro genérico; conta
  existente; teste já usado; provedor indisponível; código por e-mail
  pendente. Mensagens em `role="status"` ou `role="alert"`.
- **Segurança da conta:** lista de métodos (senha e cada provedor, com e-mail
  e data), "Vincular", "Desvincular" com confirmação (ação destrutiva em
  `panel/Modal`), aviso quando sobra um método só.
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
| 076.5                 | Cadastro social com termos, maioridade, Turnstile, conversão, consentimento, funil e ponte                                                                                                     | `app/cadastro/social/*`, `app/api/auth/cadastro/social/route.ts`, `lib/saas-signup/repository.ts`                                       | Regressão do cadastro                               | Conta sem senha criada; teste concedido uma vez; evento só com consentimento; titular abre o LegisPro       |
| 076.6                 | Segurança da conta: listar, vincular com reautenticação (e gravar o registro de teste da identidade nova com a retenção original, §7.7), desvincular com a regra do último método; "esqueci minha senha" para conta sem senha; avisos e trilha                                 | `(panel)/dashboard/conta/*`, `app/api/painel/conta/identidades/*`, `lib/auth/account-notices.ts`                                        | Perda de acesso                                     | Último método recusado; vínculo de outra conta recusado; aviso enviado                                      |
| 076.7                 | `SocialSignInButtons` em `/login` e `CadastroWizard`, estados e acessibilidade                                                                                                                 | `components/ui/SocialSignInButtons.tsx`, `app/login/LoginForm.tsx`, `app/cadastro/CadastroWizard.tsx`                                   | Marca dos provedores                                | Conferido no navegador (desktop, celular, teclado)                                                          |
| 076.8 (LegisPro)      | Botões no login do LegisPro; `via` (lista fechada) em `/painel/login/leadforge` e em `/api/saas/legispro/entrar`; flag                                                                         | `legispro/src/app/painel/login/*`, `legispro/src/lib/platform/leadforge-entry.ts`, `Front_End/src/app/api/saas/legispro/entrar/route.ts` | `via` como redirecionamento aberto                  | Valor fora da lista ignorado; titular entra no escritório pelo Google no navegador                          |
| 076.9                 | Ativação: configuração externa, `env.example`, roteiro de ligar as flags (Google primeiro, Microsoft depois)                                                                                  | `env.example`, `docs/padroes-infraestrutura.md`                                                                                         | Consentimento corporativo bloqueado                 | Login real com contas de desenvolvimento; flags ligadas pela FORGE após o aceite jurídico                   |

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
| Recuperação de senha em conta sem senha | A 076.2 não mexe na recuperação. Antes de ligar as flags (076.6), definir a senha precisa gravar `hasPassword = true`; senão a pessoa troca a senha e continua sem entrar por ela |
| Reversão depois da ativação | O `down.sql` recusa quando há conta sem senha, identidade ou registro por provedor (§7.6) |
| Gravar cookie a partir do callback `signIn` | **Resolvido na 076.4** (§7.8): contexto próprio em volta da rota do Auth.js, validado no `next dev` real |
| Login social real nunca testado | Tudo foi validado com provedor **simulado**. Antes da 076.9: login real com contas de desenvolvimento do Google e da Microsoft num cliente OAuth de dev |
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

## 12. Configuração externa

**Google Cloud** (projeto próprio, separado do cliente da Agenda do LegisPro)

- Tela de consentimento: tipo Externo, nome, logo, e-mail de suporte,
  domínios autorizados, URLs de privacidade e termos. Escopos `openid`,
  `email`, `profile`. Publicar "Em produção" (o logo exige verificação de
  marca).
- Cliente "Aplicativo da Web" com redirect exato
  `https://<painel>/api/auth/callback/google`, e um cliente separado para o
  desenvolvimento local.

**Microsoft Entra** (registro de aplicativo)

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
| LeadForge   | `SOCIAL_LOGIN_GOOGLE_ENABLED`, `SOCIAL_LOGIN_MICROSOFT_ENABLED` (padrão desligado) |
| LeadForge   | `TRIAL_CLAIM_HMAC_SECRET` (mínimo 32 caracteres), `TRIAL_CLAIM_HMAC_KEY_VERSION` (padrão 1), `TRIAL_CLAIM_HMAC_SECRET_PREVIOUS` (só na rotação) |
| LegisPro    | `SOCIAL_LOGIN_VIA_LEADFORGE_ENABLED` (padrão desligado)                            |

`AUTH_URL` e `AUTH_SECRET` já existem.

**Cloudflare:** sem cache e sem desafio do WAF em `/api/auth/*`.

## 13. Andamento

| Data       | Etapa | Entregue                                                                                     | PR | Observação                                                   |
| ---------- | ----- | -------------------------------------------------------------------------------------------- | -- | ------------------------------------------------------------ |
| 2026-12-18 | 076.0 | Auditoria, plano aprovado, índice, espelho no LegisPro e §1.1 do padrão de segurança         | —  | Commit local, sem push. Worktrees a partir de `origin/main` (`fa64f3c8` aqui, `373caed` no LegisPro) |
| 2026-12-18 | 076.1 | Spike de compatibilidade (§5.4) e núcleo puro em `Back_end/src/lib/auth/social/` (`providers`, `claims`, `canonical-email`, `resolve`); `Front_End/src/auth.social.ts` (ainda fora do `auth.ts`); 59 testes unitários e 27 de contrato **simulados** | — | Commit local, sem push. Sem dependência nova nem atualizada. Login real com Google e Microsoft **não** feito: exige credenciais de desenvolvimento (076.9) |
| 2026-12-18 | 076.1 (revisão) | Correções pedidas pelo dono: **só Gmail** (`@gmail.com`/`@googlemail.com`, `email_verified` e sem `hd`) dispensa a verificação; e-mail externo do Google, Workspace e Microsoft exigem código (`googleEmailOwnershipProven`). **Assinatura do id_token conferida** com o `jose` 6.2.7 já instalado (`lib/auth/social/id-token.ts`, `socialIdentityFromAccount` em `auth.social.ts`), §5.4 | — | Commit local, sem push. `jose` declarado no `package.json` na versão já instalada (lockfile: 1 linha). Testes: 82 unitários do núcleo + 30 da assinatura + 31 de contrato **simulados**; mutações (regra antiga do e-mail; sem conferir assinatura) derrubam 7 e 23 testes |
| 2026-12-18 | 076.2 | Migration `20270101100000_social_login_076` + `down.sql` (§7.1 a §7.3, §7.6); `trial-claim.ts` (HMAC, versões, validade); `scripts/backfill-trial-claims.ts`; `canLoginWithPassword` exige `hasPassword` | — | Commit local, sem push. Validado num Postgres 16 descartável (container próprio, em memória): dados antes e depois idênticos (hash por tabela), `migrate diff` vazio, `down.sql` recusa nos 3 casos e reverte limpo, reaplicação ok. 46 testes de integração das travas (concorrência de vínculo, ticket e registro), 5 do backfill, 24 unitários do HMAC. Backfill de produção **não** rodado: depende do segredo e da 076.3 |
| 2026-12-18 | 076.3 | Conferência e gravação do registro na transação da concessão (`trial-claim-store.ts`, `grantInitialPromotion` com `trialClaims` obrigatório); **falha fechada** sem segredo válido ou sem marca do backfill (migration `20270101110000`, tabela `SaasTrialClaimBackfill`); 409 neutro no teste, compra sem teste, "Adicionar LegisPro" recusado com aviso; dual-write na rotação; lock por produto; validade; cron `saas-registro-teste-retencao`; backfill reconhece e grava as duas versões, grava a marca e as identidades vinculadas (§7.7) | — | Validado no Postgres descartável: 26 testes de integração da 076.3 (falha fechada nos 3 casos, senha/Google/Microsoft, 6 cadastros simultâneos, rotação entre instâncias com v1 × v2+v1 em paralelo, ordem de publicação e backfill), 9 do backfill, 3 da rota de adicionar, 4 da rota de concluir, 4 da tela, trava estrutural do modo de teste. 107 arquivos e 1641 testes das áreas vizinhas (074, catálogo, cobrança, cron) passam. `make check-rapido` no banco descartável: saída 0 (unitários 7314, integração 4839, Prisma, Prettier, TypeScript e ESLint ok). O teste intermitente do CRM passou nesta execução e segue aberto como Bug-046. `make check` completo não rodado |
| 2026-12-18 | 076.4 | Login social atrás das flags (commit local; ajuste de UX do código exigido no meio da tentativa): `iniciar` (vínculo do navegador), callback `signIn` → ticket `login` (nunca sessão), `social-ticket` com 2FA, recusas, limites, trilha, `/login/social`, aviso em `/login`, `pages.error`, limpeza diária `auth-social-tickets-limpeza` (§7.8) | — | Commit local. **Tudo com provedor simulado; nenhum login real.** Integração (handler real do Auth.js, banco descartável): 37 testes; tickets: 8; cookies: 5; tela de login: 1 novo. Mutações: 12 distintas, todas derrubam algum teste (callback devolvendo `true` derruba 21; as 4 que o fluxo completo não pegava, por ser defesa em dobro, caem nos testes diretos do ticket). No `next dev` real com provedor falso por preload: 23/23 com flags ligadas (cookie do ticket gravado na resposta, corrida 5 → 1 sessão, replay, `state` adulterado, cancelamento, 2FA, login com senha) e 4/4 com flags desligadas |
