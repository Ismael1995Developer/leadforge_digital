# Padrão de segurança — LeadForge

**Leitura obrigatória para qualquer IA ou pessoa** antes de alterar
autenticação, 2FA, sessão, senha, permissão, rota pública, webhook, segredo,
dado pessoal ou dinheiro. Também é o roteiro da revisão de segurança de toda
mudança relevante (`docs/engineering-workflow.md`, etapa 5).

Cada regra tem um estado: **Vigente** (o código já cumpre, com o lugar onde
está) ou **Lacuna** (o padrão exige e o código ainda não cumpre). As lacunas
têm ID `SEC-NNN` na seção final. Código novo cumpre o padrão inteiro, inclusive
as regras que ainda são lacuna no código antigo.

Estado conferido no código em 2026-10-27; as linhas de WhatsApp, LGPD, SQL,
migrations, deploy, OWASP e a SEC-007 foram conferidas em 2026-10-29
(Feature-004). Em 2026-11-05 entrou o requisito de conta pública do Ciclo 3
(`contas-saas.md`), com as lacunas SEC-012 e SEC-013. As linhas anteriores
não foram reauditadas nessa data. O mapa "controle → arquivo" fica no
`cybersecurity/README.md`; este documento diz **como** cada controle tem de se
comportar.

## 1. Autenticação

| Regra                                                                                                                                                             | Estado                                                                                                |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| Toda rota tem guard explícito: `requireAuth`, `requireAdmin`, `requireSessionAuth`, `requireMachineAuth` ou `@Public()` consciente no Nest                        | Vigente (`Back_end/src/lib/auth-guard.ts`, `platform/auth.guard.ts` nega por padrão)                  |
| Login com senha só para conta humana; conta de IA entra só por chave de API                                                                                       | Vigente (`canLoginWithPassword`, `Front_End/src/auth.ts`)                                             |
| Falha de login responde igual em todos os casos (usuário inexistente, inativo, senha errada, 2FA errado) e é registrada como `LOGIN_FAILED`, sem senha nem código | Vigente (`recusar()` em `Front_End/src/auth.ts`)                                                      |
| Anti força-bruta: 8 tentativas por e-mail a cada 15 min; Turnstile no formulário                                                                                  | Vigente (`consumeSharedRateLimit` + `verifyTurnstile`)                                                |
| Cadastro público confirma a posse do e-mail antes de criar organização ou conceder promoção                                                                       | Mecanismo vigente desde 2026-11-05 (`email-verification.ts`). O cadastro público não foi aberto       |
| Rate limit de conta sobrevive a mais de um processo                                                                                                               | Vigente em cadastro, login, recuperação e reenvio (`RateLimitBucket`). Demais rotas: SEC-004 residual |

## 2. Verificação em duas etapas (2FA)

O padrão do sistema é **TOTP** (app autenticador), com códigos de backup.

| Regra                                                                                                                                 | Estado                                                                                                       |
| ------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| Segredo TOTP gravado **criptografado** (AES do cofre), nunca em texto puro nem em log                                                 | Vigente (`Back_end/src/lib/2fa/service.ts`)                                                                  |
| Tolerância de relógio de ±1 janela (30 s)                                                                                             | Vigente (`authenticator.options = { window: 1 }`)                                                            |
| Ativação só depois de validar um código gerado pelo app (prova de posse)                                                              | Vigente (`api/painel/conta/2fa/enable`)                                                                      |
| 8 códigos de backup, com hash bcrypt e **uso único** (consumido ao usar)                                                              | Vigente (`generateBackupCodes`, `matchBackupCode`)                                                           |
| Step-up: com 2FA ativo, o código é exigido quando o dispositivo não é confiável **ou** há risco (3 ou mais falhas recentes do e-mail) | Vigente (`Front_End/src/auth.ts`)                                                                            |
| Dispositivo confiável: selo HMAC-SHA256 com `AUTH_SECRET`, cookie `lf_td`, 20 dias; trocar o `AUTH_SECRET` revoga todos               | Vigente (`Back_end/src/lib/2fa/trusted-device.ts`)                                                           |
| 2FA só é gerido pela própria pessoa, com sessão de login (chave de API nunca)                                                         | Vigente (`requireSessionAuth` nas rotas `conta/2fa/*`)                                                       |
| **Desativar o 2FA exige senha e código TOTP ou de backup**, com rate limit e registro na trilha                                       | Vigente desde 2026-11-05 (`conta/2fa/disable`); o aviso por e-mail não leva o código                         |
| **2FA obrigatório** para admin, dono da conta e quem tem acesso delegado ao Financeiro                                                | Lacuna SEC-002. Master já é exigido em `requireMasterAdmin` (2026-11-05). Contas antigas não foram obrigadas |
| Regerar códigos de backup invalida os anteriores e exige código atual                                                                 | A verificar quando a funcionalidade for tocada                                                               |

Ao tocar em 2FA: nunca enfraqueça a regra do step-up, nunca devolva o segredo
TOTP depois da ativação e nunca registre código digitado.

## 3. Operações sensíveis da conta

São sensíveis: trocar senha ou e-mail, desativar 2FA, mudar papel, gerar ou
revogar chave de API, conceder acesso ao Financeiro, revelar segredo do cofre,
exportar dados e excluir em definitivo.

| Regra                                                                                                 | Estado                                                                                                   |
| ----------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| Titularidade não comprovada nunca ganha operação sensível; nega-se (`CLAUDE.md`, "Tenant e espaço")   | Vigente como regra; conferir em cada rota nova                                                           |
| Reautenticação: a operação pede a senha e, com 2FA ativo, o código                                    | Lacuna parcial (SEC-001; demais rotas a conferir quando tocadas)                                         |
| Rate limit próprio por usuário                                                                        | Vigente no cofre (`vault-reveal`: 40 a cada 10 min; `vault-export`: 5 por hora); lacuna no 2FA (SEC-001) |
| Registro na trilha (`recordActivity` / `lib/auditoria`) com quem, quando e o quê, nunca com o segredo | Vigente no cofre, nas chaves de API e no acesso ao Financeiro; lacuna no 2FA (SEC-001)                   |
| Chave de API não atravessa `requireAdmin`, rotas da própria conta nem exclusão financeira             | Vigente (`docs/architecture.md`, "Autenticação e guards")                                                |

## 4. Senha

| Regra                                                        | Estado                                                                              |
| ------------------------------------------------------------ | ----------------------------------------------------------------------------------- |
| Hash bcrypt; a senha nunca volta em resposta nem em log      | Vigente                                                                             |
| Mínimo de **8 caracteres** em todo lugar que define senha    | Vigente desde 2026-11-05 (`password-policy.ts`, cadastro de usuários e redefinição) |
| Token de reset de uso único, consumido de forma atômica      | Vigente (`Back_end/src/lib/auth/reset.ts`, `updateMany` condicional)                |
| Depois da troca, o titular recebe aviso sem link e sem token | Vigente desde 2026-11-05 (`account-notices.ts`). Falha do envio não desfaz a senha  |

## 5. Sessão

| Regra                                                                                                         | Estado                                                    |
| ------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------- |
| JWT do Auth.js revalidado no banco a cada 60 s: sessão revogada, usuário inativo, papel e espaços atualizados | Vigente (`REVOCATION_CACHE_MS`, `revalidateSessionToken`) |
| O NestJS lê o mesmo cookie com as mesmas regras; o domínio nunca consulta o NextAuth                          | Vigente (`lib/auth/session-from-cookie.ts`)               |
| "Permanecer conectado" é escolha explícita no login                                                           | Vigente (`stayConnected`)                                 |

A ordem do cadastro Free, a verificação de e-mail, a política de 2FA do master
e do cliente e o instante em que os 90 dias começam estão em
`cybersecurity/contas-saas.md`. Esse arquivo não substitui as regras desta
página.

O acesso assistido ao Client Hub está em `cybersecurity/acesso-assistido-hub.md`.
É proposta: o Hub não existe e isto não é lacuna `SEC-NNN` do código atual.
Quando a feature for aprovada, ela cumpre aquele arquivo e as regras desta
página.

## 6. Autorização, tenant e espaço

| Regra                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | Estado                                                                                                                                                      |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Toda leitura e escrita filtra `tenantId` **e** `space`                                                                                                                                                                                                                                                                                                                                                                                                                                   | Vigente como regra (`CLAUDE.md`); conferir em toda consulta nova                                                                                            |
| Fluxo sem sessão (público, webhook, cron, máquina) passa `spaceOverride`; nunca cai no espaço padrão                                                                                                                                                                                                                                                                                                                                                                                     | Vigente como regra                                                                                                                                          |
| Chave de API: tenant da chave, espaço pelo header `X-LeadForge-Space` dentre os do agente, nunca o padrão                                                                                                                                                                                                                                                                                                                                                                                | Vigente (`lib/auth/request-principal.ts`)                                                                                                                   |
| Sessão: espaço da aba pelo mesmo header, só dentre os permitidos ao usuário; senão o cookie `lf_space` (Bug-009)                                                                                                                                                                                                                                                                                                                                                                         | Vigente (`lib/spaces/server.ts`, `lib/spaces/tab-space.ts`)                                                                                                 |
| Preço, total, desconto, permissão e status são recalculados no servidor                                                                                                                                                                                                                                                                                                                                                                                                                  | Vigente como regra                                                                                                                                          |
| Conta de tenant SaaS só passa em rota **marcada** (`@TenantScoped()` no método Nest, `withTenantScope` no Next); tenant do classificador (banco) e espaço `SAAS_SPACE`, nunca de JWT, cookie, header ou corpo; chave de API de tenant SaaS e guards da agência (`requireAuth`/`requireAdmin`/`requireMasterAdmin`) continuam negando. Desde a 017.2 o classificador só reconhece tenant que pertence a uma organização (`SaasOrganization.tenantId`); tenant solto é `tenant_not_linked` | Vigente no código (Bug-021 I.3); **nenhuma rota liberada**: `Back_end/infra/rotas-tenant-scoped.txt` vazio e conferido por `test/tenant-scope.arch.test.ts` |

## 7. Rotas públicas, webhooks e integrações

| Regra                                                                                                  | Estado                                                                                                                     |
| ------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------- |
| Link público por token imprevisível; o token não dá acesso a outro registro                            | Vigente (`api/public/*`)                                                                                                   |
| Webhook valida assinatura ou segredo do provedor com comparação em tempo constante (`timingSafeEqual`) | Vigente (Mercado Pago, Telegram, n8n, worker de prospecção)                                                                |
| Webhook é idempotente: replay não duplica cobrança, contrato nem serviço                               | Vigente como regra; suspeita de corrida com dois webhooks simultâneos no checkout, a confirmar e registrar em `docs/bugs/` |
| Busca de URL informada por usuário passa pelo guard de SSRF                                            | Vigente (`lib/security/safe-public-fetch.ts`, `workers/.../ssrf_guard.py`)                                                 |
| Formulário público tem Turnstile e rate limit                                                          | Vigente (`lib/turnstile.ts`)                                                                                               |
| Webhooks do gateway WhatsApp (`flow-message`, `wa-sync`) comparam o segredo em tempo constante         | Lacuna SEC-007 (comparam com `!==`)                                                                                        |
| O app fala com o gateway WhatsApp só pela rede interna e com `WPP_GATEWAY_TOKEN` (`x-gateway-token`)   | Vigente (`lib/whatsapp/gateway.ts`; gateway sem porta publicada no compose)                                                |
| Desconectar ou resetar sessão do WhatsApp exige admin                                                  | Vigente (`contaAutenticada(account, { admin: true })`, `whatsapp/whatsapp-account.controller.ts` logout e reset)           |

## 8. Segredos e dados pessoais

| Regra                                                                                                                                                                                                                                                                        | Estado                                                                                                    |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| Segredo só em variável de ambiente (`env.example` é o modelo, sem valores)                                                                                                                                                                                                   | Vigente                                                                                                   |
| Nada de segredo, token, CPF, e-mail ou telefone de cliente em log, teste, commit, documentação ou prompt para modelo local                                                                                                                                                   | Vigente como regra                                                                                        |
| Payload cru de webhook nunca é logado                                                                                                                                                                                                                                        | Vigente como regra                                                                                        |
| Segredos do cofre criptografados em repouso; revelar é limitado e auditado                                                                                                                                                                                                   | Vigente (`lib/acessos/crypto.ts`, controller de acessos)                                                  |
| Credenciais das sessões WhatsApp (Baileys) ficam só no volume `wpp_sessions` do gateway; nunca em log, commit, backup compartilhado ou outro container                                                                                                                       | Vigente como regra (`docker-compose.yml`, serviço `wpp-gateway`)                                          |
| Sessão do Telegram (MTProto, acesso total à conta) cifrada em repouso com AES-256-GCM, chave `TG_SESSION_KEY` fora do volume e AAD de tenant + espaço; arquivo 600; desconectar revoga (`auth.LogOut`) e apaga; senha de duas etapas usada uma vez, nunca gravada nem logada | Vigente no código (`Back_end/gateway/src/telegram/`, Feature-010.1); desligado em produção até a ativação |
| Webhook da conta Telegram (`x-tg-sync-secret` / `TG_SYNC_WEBHOOK_SECRET`) comparado em tempo constante; corpo e texto não entram em log; tenant conferido na `ChannelAccount`. Pendência cifrada em `outbox.enc` (AAD próprio), com retry e confirmação `peerId:id`          | Vigente no código (Feature-010.2); desligado até o segredo existir no gateway e na API                    |
| LGPD: dado pessoal coletado no site tem finalidade declarada na política de privacidade; cookie não essencial só com consentimento                                                                                                                                           | Vigente (`WebSite/src/pages/politicas/privacidade.astro`, `WebSite/src/features/cookies`)                 |

## 9. Cabeçalhos e navegador

| Regra                                                                                            | Estado                                                             |
| ------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------ |
| `nosniff`, `X-Frame-Options: SAMEORIGIN`, `Referrer-Policy`, HSTS de 1 ano, `Permissions-Policy` | Vigente (`Front_End/next.config.ts`)                               |
| Content-Security-Policy                                                                          | Lacuna SEC-005 (deixada de fora para não quebrar o inline do Next) |
| O site em Astro (`WebSite/`) entrega os mesmos cabeçalhos do Next                                | A garantir antes do merge da Fase W                                |

## 10. Dependências e infraestrutura

| Regra                                                                                                                              | Estado                                                                                                                                 |
| ---------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| Dependência nova justificada no plano da feature e com versão fixada no lock                                                       | Vigente como regra                                                                                                                     |
| Container do app roda com usuário sem privilégio                                                                                   | Lacuna SEC-006 (sem `USER` no Dockerfile nem `user:` no compose)                                                                       |
| Testes nunca alcançam e-mail, banco de produção ou serviço externo reais                                                           | Vigente (`test/guard-*.ts`)                                                                                                            |
| SQL cru só com template parametrizado (`$queryRaw`/`$executeRaw` com tag); nunca `$queryRawUnsafe`/`$executeRawUnsafe` com entrada | Vigente (nenhum uso de `*Unsafe` em `Back_end/src`, 2026-10-29)                                                                        |
| Migration em produção só por `prisma migrate deploy` fail-closed; aplicada nunca é editada; destrutiva em etapas (`CLAUDE.md`)     | Vigente (`Back_end/infra/docker/entrypoint.sh`)                                                                                        |
| Migration ou reparo com dado real: backup antes, script revisado e aprovação do dono; backfill não expõe dado pessoal em log       | Vigente como regra (`docs/bugs/README.md`, regra 5; `docs/padroes-infraestrutura.md`)                                                  |
| Deploy só com CI verde do mesmo commit                                                                                             | Implementado na Feature-004 (job `ci-verde` do `main.yml`, regras em `scripts/ci-verde.mjs`); falta a primeira execução real no GitHub |

## Como a IA analisa uma mudança

Para mudança que toca rota, banco, dinheiro, conta ou dado de cliente:

1. Liste as seções deste padrão que a mudança atinge.
2. Para cada regra atingida, responda **cumpre / não cumpre / não se aplica**,
   com `arquivo:linha`.
3. Regra que a mudança não cumpre bloqueia a entrega, salvo se o dono
   aceitar o risco por escrito no plano da feature.
4. Lacuna `SEC-NNN` encontrada no caminho **não é corrigida em silêncio**:
   ela é citada no relatório, e a correção vira feature ou microfase própria.
5. Achado novo que não está na tabela abaixo ganha o próximo `SEC-NNN`.
6. O resultado entra no campo **SEGURANÇA** do relatório final e na seção 8
   do plano da feature.

Conferência cruzada com o OWASP Top 10 (2021), para não deixar categoria de
fora. Cada categoria aponta para as seções deste padrão que a cobrem:

| OWASP                                      | Seções                                                    |
| ------------------------------------------ | --------------------------------------------------------- |
| A01 Controle de acesso quebrado            | 3, 6 (guard, papel, tenant, espaço, titularidade)         |
| A02 Falhas criptográficas                  | 2, 8 (TOTP e cofre criptografados, segredo em variável)   |
| A03 Injeção                                | 10 (SQL parametrizado) e Zod na borda (`CLAUDE.md`)       |
| A04 Design inseguro                        | plano da feature, seção 8; idempotência e transação       |
| A05 Configuração insegura                  | 9, 10 (cabeçalhos, CSP, container)                        |
| A06 Componentes vulneráveis                | 10 (dependência justificada e fixada no lock)             |
| A07 Falhas de identificação e autenticação | 1, 4, 5                                                   |
| A08 Integridade de software e dados        | 7 (assinatura de webhook), 10 (migrations, deploy com CI) |
| A09 Falhas de log e monitoramento          | 3 (trilha), 8 (nada sensível em log)                      |
| A10 SSRF                                   | 7 (`safe-public-fetch`)                                   |

## Lacunas conhecidas

| ID      | Lacuna                                                                                                               | Onde                                                                                                                                                                                                  | Risco                                                                                                                                                | Correção esperada                                                                                                                                                                                              |
| ------- | -------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| SEC-001 | Desativar o 2FA pede só a senha, sem rate limit e sem trilha                                                         | `Front_End/src/app/api/painel/conta/2fa/disable/route.ts`                                                                                                                                             | Quem tiver a sessão e a senha (sessão roubada, senha vazada) remove o 2FA sem deixar rastro                                                          | **Corrigida no código em 2026-11-05, sem commit.** Senha e TOTP ou backup, limite por usuário, trilha e aviso sem o código                                                                                     |
| SEC-002 | 2FA opcional para admin, dono e acesso ao Financeiro                                                                 | `Front_End/src/auth.ts`, cadastro de usuários                                                                                                                                                         | Conta de maior privilégio protegida só por senha                                                                                                     | Parcial em 2026-11-05: `requireMasterAdmin` exige 2FA ativo. Admin, dono e Financeiro antigos continuam opcionais até D23. Recuperação de Master não tem rota                                                  |
| SEC-003 | Senha mínima diferente: 6 em Usuários, 8 no reset                                                                    | `Back_end/src/lib/auth/password-policy.ts`                                                                                                                                                            | Senha fraca criada pelo admin                                                                                                                        | **Corrigida no código em 2026-11-05, sem commit.** Os dois fluxos usam 8 caracteres                                                                                                                            |
| SEC-004 | Rate limit em memória nas rotas que não são de conta                                                                 | `Back_end/src/lib/rate-limit.ts` (demais chamadores). Conta em `rate-limit-store.ts` e `RateLimitBucket`                                                                                              | Intake, chamados e rotas internas ainda multiplicam o limite se houver mais de um processo. Cadastro, login, recuperação e reenvio não               | **Parcial em 2026-11-05, sem commit.** Os quatro fluxos de conta usam upsert atômico no Postgres. Sem Redis. O restante permanece em memória de propósito, para não transformar cada página pública em escrita |
| SEC-005 | Sem Content-Security-Policy                                                                                          | `Front_End/next.config.ts`                                                                                                                                                                            | XSS tem menos barreira no navegador                                                                                                                  | CSP com nonce, começando em modo `Report-Only`                                                                                                                                                                 |
| SEC-006 | Container do app roda como root                                                                                      | `Back_end/infra/docker/Dockerfile` (estágio `runner`); também `Dockerfile.api` (conferido em 2026-10-29)                                                                                              | Falha explorada no app ganha root dentro do container                                                                                                | `USER node` no `runner`, conferindo permissão de `uploads/` e do entrypoint                                                                                                                                    |
| SEC-007 | Webhooks do gateway WhatsApp comparam o segredo com `!==`                                                            | `Back_end/src/webhooks/whatsapp-webhooks.controller.ts:96` (`flow-message`) e `:153` (`wa-sync`)                                                                                                      | O prefixo `/api/whatsapp-webhooks` é público pelo rewrite do Next: comparação não constante permite medir o tempo de resposta para inferir o segredo | Comparação em tempo constante, como `timingSafeEqualUtf8` de `Back_end/src/lib/security/n8n-auth.ts:41` (extrair para helper compartilhado na 2ª ocorrência), com teste                                        |
| SEC-008 | Documentos de Projetos e Onboarding servidos `inline` com o MIME declarado no upload                                 | `Back_end/src/projetos/projetos.controller.ts` (`baixarAnexo`), `Back_end/src/onboarding/onboarding.controller.ts` (`baixarDocumento`); entrada pública em `Back_end/src/lib/intake/solar-project.ts` | Arquivo enviado pode ser interpretado como página na origem do painel, com a sessão de quem o abre                                                   | **Resolvida em 2026-10-30 (PR #500, #501).** Tipo derivado da extensão; `inline` só para PDF e imagem com assinatura confirmada; allowlist por assinatura no intake (Feature-006)                              |
| SEC-009 | IP do cliente lido de cabeçalho de proxy, com a porta do app publicada no host                                       | `Back_end/src/lib/api.ts` (`getClientIp`), `Back_end/infra/docker/docker-compose.yml` (`ports`)                                                                                                       | Se a origem responder fora do Cloudflare, rate limit por IP e IP gravado na trilha de aceite e assinatura deixam de ser confiáveis                   | Dono confere de fora se a origem responde; se responder, tirar a porta publicada e aceitar 80/443 só do Cloudflare                                                                                             |
| SEC-010 | Postgres de desenvolvimento (com dado real) e gateway publicados em todas as interfaces, senha no arquivo versionado | `docker-compose.dev.yml`                                                                                                                                                                              | Acesso ao `leadforge_dev` por qualquer máquina da mesma rede                                                                                         | **Risco aceito pelo dono em 2026-10-30** (ambiente local). Correção pronta e não aplicada: `127.0.0.1` e senha vinda do `.env` (Feature-006, etapa 006.3)                                                      |
| SEC-011 | Sem rotina de backup documentada do Postgres e dos uploads de produção                                               | `docs/padroes-infraestrutura.md` (seção de backup); deploy automático com `migrate deploy` na subida                                                                                                  | Perda irreversível de histórico financeiro, cobranças, horas e contratos                                                                             | **Dono confirmou em 2026-10-30 que há backup na VPS.** Por decisão dele, nenhuma rotina de backup nova é ativada pelo projeto                                                                                  |
| SEC-012 | Não há verificação de posse do e-mail                                                                                | `EmailVerificationToken` e `User.emailVerifiedAt`                                                                                                                                                     | Cadastro público concederia organização e 90 dias a um e-mail que a pessoa não controla                                                              | **Mecanismo no código em 2026-11-05, sem commit.** Link com hash, 24 h, reenvio limitado. Contas antigas foram marcadas com `createdAt`. O cadastro público não foi aberto                                     |
| SEC-013 | A redefinição grava a senha nova e revoga a sessão, sem avisar o titular                                             | `Front_End/src/app/api/auth/redefinir/route.ts`                                                                                                                                                       | Quem não pediu a troca só percebe ao ser derrado da sessão                                                                                           | **Corrigida no código em 2026-11-05, sem commit.** Aviso sem link e sem senha; falha do envio não desfaz a troca                                                                                               |

Lacuna corrigida não sai da tabela: muda para "Resolvida em AAAA-MM-DD (PR #…)".
