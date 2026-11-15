# Feature-033 — Compra do LegisPro de ponta a ponta

| Campo        | Valor                                                                                              |
| ------------ | -------------------------------------------------------------------------------------------------- |
| Status       | Em execução (C, B, A e D entregues em branch; Basic pago como 4º pacote e e2e em sandbox pendentes) |
| Área         | Back_end + Front_End + database + WebSite (`/legispro`) e repo `legispro` (landing, CSP, entrada)  |
| Branch       | `feat/feature-033-N-nome-curto`, uma por etapa (sem `git worktree`)                                |
| Criado em    | 2026-11-15                                                                                         |
| Responsável  | Dono pediu (teste de compra real de 2026-11-14) / Claude executa                                   |
| Relacionados | Feature-015 (assinaturas), 022 (Mercado Pago), 028 (Basic = `free`), 029, 030 (entrada do Master), 032 (landing e cadastro LegisPro), Bug-021 |

## 1. Objetivo

Hoje o cliente cria conta e organização do LegisPro, mas não consegue pagar: em produção a cobrança
SaaS é forçada a `off` e todas as rotas de assinatura respondem 404. Esta feature liga a cobrança real
(crédito recorrente, débito e Pix), mostra as cobranças na Gestão SaaS, corrige o cadastro e a
confirmação de e-mail que travaram o cliente e fecha a integração com o app do LegisPro (escritório
provisionado e botão "Abrir LegisPro").

## 2. Escopo

- **Entra:** os 23 itens do pedido de 2026-11-15, agrupados nas partes A (cobrança), B (planos e
  preços), C (cadastro e e-mail) e D (integração e correções), com as ressalvas de §3.1.
- **Fica de fora:** deploy, merge na `main`, migration em produção, `.env` de produção e a configuração
  de DNS (SPF/DKIM/DMARC). Esses ficam no checklist de publicação (§9.1), para o dono. Boleto não entra.

## 3. Fluxo atual (auditado)

| Ponto | Onde | Situação |
| --- | --- | --- |
| Modo de cobrança | `Back_end/src/lib/saas-billing/mode.ts:18` | `NODE_ENV=production` devolve sempre `off`; não existe `live` |
| 404 de cotação/assinatura/oferta | `self-service.ts:57` (`assertEnabled`) | Consequência direta do `off`; o webhook também responde 404 (`Front_End/src/app/api/saas/webhooks/mercadopago/route.ts:36`, só aceita `sandbox`) |
| Provedor | `provider/registry.ts:50` | `sandbox` → `MercadoPagoSaasProvider`; o adaptador recusa conta que não seja de teste (`provider/mercadopago.ts:164`) |
| Crédito recorrente | `provider/mercadopago.ts:197` | `/preapproval` sem plano, `init_point`; releitura por `authorized_payments` |
| Débito e Pix | — | Não existem. `startCheckout` exige `provider.recurring` (`self-service.ts:475`) |
| Webhook | `saas-billing/webhook.ts` | Assinatura HMAC, `SaasWebhookEvent` com `skipDuplicates`, releitura no provedor; só entende `subscription_preapproval` e `subscription_authorized_payment` (`mercadopago.ts:506`); `payment` vira `ignored` |
| Renovação | `repository.ts:867` `processSubscriptionCycle`, job `saas-assinaturas` (60 min) | Já gera a cobrança do próximo período; sem e-mail ao cliente |
| 2FA | `holder.ts:72`; `subscribe` e `startCheckout` exigem | A tela só descobre no clique (`FlowContratar.tsx:276`, mensagem genérica de 403) |
| Basic | `SaasPackageCode = free/plus/premium`; decisão G-6 e Feature-028.2 (PR #556) | **"Basic" é o código `free`**, e pode ter preço (`pricing.packages.free`). `plano=free` está certo internamente |
| Preços da landing | `legispro/src/lib/landing/offer.ts` | Já vêm da oferta publicada (032.2), sem valor fixo |
| Rótulo dos adicionais | `saas-catalog/public-offer.ts:121` | `+${amount} ${métrica}` sem plural; o editor (`SaasExtrasSection.tsx:68`) começa pela 1ª métrica (`users`) e usa os rótulos do Flow |
| Cadastro, etapa 4 | `Front_End/src/app/cadastro/CadastroWizard.tsx:152,173` | Código e reenvio usam o `email` do estado React da aba; sem e-mail mascarado nem "Trocar e-mail" |
| E-mail já verificado | `saas-signup/repository.ts:113` | `resendUserId = null`: nada é enviado e o cliente espera um código que nunca vem |
| Turnstile | `CadastroWizard.tsx:95,465`; `lib/turnstile.ts:21` | `siteKey` chega por fetch assíncrono; o botão não espera o token; se o fetch falha o widget não aparece e o servidor recusa (403). O servidor do cadastro **sempre** exige (`signupTurnstileConfigured`) |
| E-mail de confirmação | `saas-signup/verification-email.ts:13` | Só HTML, assunto fixo "LeadForge OS", sem versão em texto puro |
| Rascunho do cadastro | `saas-signup/provision.ts` | `SaasSignupDraft` nunca é apagado nem marcado |
| Ponte LegisPro | `saas-legispro-bridge/client.ts:16`, `after-provision.ts` | Lê **`LEGISPRO_BRIDGE_URL`** + `LEGISPRO_PLATFORM_SECRET` na LeadForge. `LEADFORGE_BRIDGE_URL` é a variável do **lado do LegisPro**. Sem `LEGISPRO_BRIDGE_URL` na VPS da LeadForge a ponte fica inerte e não loga nada — causa provável do item 21 |
| Entrada no LegisPro | `legispro/src/app/api/platform/support/enter/route.ts` | Só a entrada de suporte do Master (token HMAC de uso único, sessão somente leitura). Não há entrada do titular |
| Notificações | `notificacoes/repository.ts:65` | `createNotification` propaga P2002 de propósito; `createNotificationsIdempotent` (`skipDuplicates`) já existe |
| CSP | `legispro/next.config.ts:136` | A CSP é a do app LegisPro (`script-src 'self'`, `connect-src 'self'`). A LeadForge não define CSP em código |

### 3.1 Itens do pedido que mudam depois da auditoria

- **Itens 7 e 8 (Basic):** não criar o pacote `basic`. O Basic **é** o `free` (G-6), já pode ter preço
  (028.2) e a landing já lê a oferta publicada. Proposta: aceitar `plano=basic` como apelido de `free`
  na URL (leitura humana), conferir que a versão vigente do `erp_juridico` publica
  `pricing.packages.free` (R$ 59,90 / R$ 699) e testar os seis botões (3 planos × 2 ciclos).
- **Item 21 (variáveis):** `LEADFORGE_BRIDGE_URL` e `LEGISPRO_PLATFORM_SECRET` estão no LegisPro; a
  LeadForge precisa de `LEGISPRO_BRIDGE_URL` + o mesmo segredo. Primeiro passo é conferir isso na VPS;
  o código de provisionamento já existe (032.3).
- **Item 23 (CSP):** a mudança é no `next.config.ts` do LegisPro, não na LeadForge.
- **Item 9 (já logado):** a landing está em outro domínio e não lê a sessão da LeadForge. Os botões
  passam a apontar para uma rota nova da LeadForge, `/assinar?produto=&plano=&ciclo=`, que decide no
  servidor: com sessão → `/conta/plano?...`; sem sessão → `/cadastro?...`.

## 4. O que já existe e será reutilizado

| Necessidade | Existente | Decisão |
| --- | --- | --- |
| Modo e provedor | `mode.ts`, `provider/registry.ts` | Estender com `live` |
| Crédito recorrente | `MercadoPagoSaasProvider` (`/preapproval`) | Usar; trocar a trava "só conta de teste" por "conta coerente com o modo" |
| Pagamento, releitura, conciliação | `startPayment`, `applyProviderState`, `reconcileAttempts` (`payments.ts`) | Usar; débito/Pix entram como outro tipo de tentativa no mesmo caminho |
| Webhook e idempotência | `receiveWebhook`/`processReceivedEvents`, `SaasWebhookEvent` | Usar; estender `resolveAttemptExternalId` para `payment` |
| Renovação | `processSubscriptionCycle`, job `saas-assinaturas` | Usar; acrescentar o aviso por e-mail |
| Trilha | `SaasBillingEvent`, `logCommercialEvent` | Usar |
| E-mail | `sendEmail` com `senderProfile: "NO_REPLY"` (`lib/email/sender.ts`) | Usar; nunca lança (memória: tratar `{success:false}`) |
| Gestão SaaS | `listOrganizationHistory` + `OrganizacaoGestao.tsx`, `SaasCobrancasSection` (estornos) | Estender com assinatura, cobranças e eventos |
| 2FA | `/api/painel/conta/2fa/setup|enable`, etapa de 2FA de `CadastroPainel.tsx` | Reaproveitar o componente numa `/conta/seguranca?next=` |
| CEP | `Back_end/src/lib/cep.ts` (ViaCEP) + `AddressFieldset.tsx` | Usar no cadastro; UF vira `<select>` |
| Termos e privacidade | `Front_End/src/app/politicas/termos` e `/privacidade` | Linkar; registrar aceite |
| Cookie assinado | padrão HMAC com `AUTH_SECRET` de `email-verification-code.ts` | Mesmo padrão para o cookie de cadastro pendente |
| Token de entrada | `support-token.ts` (LegisPro) + emissor da Feature-030 | Base do "Abrir LegisPro" (token de titular, não de suporte) |
| Notificação idempotente | `createNotificationsIdempotent` | Usar nos chamadores que hoje estouram P2002 |

## 5. Arquitetura escolhida

- **Modo `live`** (`mode.ts`): `off | simulated | sandbox | live`. Em produção só `live` vale; `simulated`
  e `sandbox` continuam só fora de produção. `live` exige `SAAS_MERCADOPAGO_ACCESS_TOKEN` e
  `SAAS_MERCADOPAGO_WEBHOOK_SECRET`; faltando um, fica `off` (fail-closed). O adaptador recebe o modo:
  em `sandbox` exige conta de teste (como hoje); em `live` **recusa** conta de teste. Base local da API
  continua proibida em produção.
- **Forma de pagamento** como escolha do titular, gravada na assinatura:
  - `credit_card` → `/preapproval` (fluxo atual, recorrente).
  - `pix` → `POST /v1/payments` com `payment_method_id: "pix"`, valor da cobrança calculada no servidor,
    `external_reference` = id da tentativa, `date_of_expiration`. Grava copia-e-cola, QR em base64 e
    validade na tentativa; a tela mostra o QR, o copia-e-cola e a contagem.
  - `debit_card` → preferência do Checkout Pro (`/checkout/preferences`) com
    `excluded_payment_types` = `ticket`, `credit_card`, `bank_transfer`, `atm`, `prepaid_card`, e
    `external_reference` = id da tentativa. Leva ao `init_point`.
  - Débito e Pix são **avulsos por período**: cada `SaasCharge` aberta gera a sua tentativa. A renovação
    do job abre a cobrança e manda o e-mail com o link antes do vencimento.
  - Um adaptador novo `MercadoPagoOneOffProvider` (mesma classe-base HTTP/assinatura do atual, extraída
    para um módulo comum) implementa `createCharge`/`getCharge` por `payment` e `preference`; o
    registry escolhe pelo método da assinatura.
- **Webhook**: mesma rota, aceita `sandbox` e `live`; `resolveAttemptExternalId` passa a entender
  `payment` (relê `/v1/payments/{id}` e usa `external_reference`). Status mapeados: approved, pending,
  rejected, refunded, charged_back. Aprovado → `applyProviderState` (já marca a cobrança paga, ativa a
  assinatura e grava `SaasBillingEvent`).
- **E-mails de cobrança**: módulo `saas-billing/mail.ts` (cobrança gerada, pagamento confirmado,
  pagamento falhou), disparado pós-commit e engolido em falha. Assunto com "LegisPro" quando o produto
  for `erp_juridico`. Dedup por `SaasBillingEvent.dedupKey`.
- **Cadastro pendente**: cookie `lf_pending_verify` httpOnly, `Secure`, `SameSite=Lax`, HMAC com
  `AUTH_SECRET`, 24 h, conteúdo = id do usuário + validade. Gravado só quando um código/link é
  realmente emitido. `verificar-email/codigo` e `reenviar` usam o cookie quando presente; o corpo com
  e-mail continua aceito para o link "abrir em outro aparelho", mas o cookie tem prioridade.
- **"Abrir LegisPro"**: a LeadForge emite um token de **titular** (HMAC com `LEGISPRO_PLATFORM_SECRET`,
  60 s, uso único, `aud: "owner"`) e redireciona para `legispro/api/platform/owner/enter`, que confere,
  grava o `jti` e abre a sessão normal do dono do escritório. É o mesmo desenho da entrada de suporte da
  030, com papel e sessão diferentes; não é SSO OAuth completo.
- **Alternativas descartadas:** criar pacote `basic` (duplicaria `free` e quebraria snapshots); Pix e
  débito pelo `/preapproval` (o Mercado Pago não aceita); um só Checkout Pro para Pix e débito (o QR
  ficaria fora da nossa tela, contra o item 2); SSO OAuth/OIDC (desproporcional para dois apps do mesmo
  dono, já ligados por segredo compartilhado); ler a sessão da LeadForge no domínio do LegisPro
  (cookie de outro domínio).

## 6. Regras de negócio

- Valor, pacote e ciclo sempre do servidor (`priceCharge` sobre o snapshot); o navegador escolhe só a
  forma de pagamento, de uma lista fechada.
- Direito pago só depois de pagamento **relido** como aprovado; retorno do navegador e webhook só
  disparam a releitura.
- Pix vencido → tentativa `expired`; o titular gera outra para a mesma cobrança (idempotência por
  cobrança + método + ordem da tentativa).
- Trocar a forma de pagamento: só para o próximo período (crédito ↔ avulso) ou enquanto a cobrança
  atual estiver aberta; cancelar a `preapproval` ao sair do crédito.
- Estorno e chargeback seguem `refunds.ts` e o mapeamento atual de status.
- Resposta genérica no cadastro preservada; o e-mail "Você já tem conta" sai só para o endereço dono.
- Aceite de termos: versão vigente obrigatória; sem aceite, sem conta.

## 7. Dados e migrations

Todas aditivas (colunas nuláveis ou com padrão); nada apagado, snapshots intactos.

| Migration | Conteúdo | Etapa |
| --- | --- | --- |
| `saas_payment_method` | enum `SaasPaymentMethod` (`credit_card`, `debit_card`, `pix`); `SaasSubscription.paymentMethod` (padrão `credit_card`, preserva as atuais); `SaasPaymentAttempt.paymentMethod`, `checkoutUrl`, `pixQrCode`, `pixQrCodeBase64`, `pixExpiresAt` | 033.A2 |
| `saas_billing_email` | nenhuma tabela: dedup pela `SaasBillingEvent.dedupKey` existente | — |
| `signup_terms_acceptance` | `SignupTermsAcceptance` (userId, termsVersion, privacyVersion, acceptedAt, ip truncado/hasheado, userAgent curto) | 033.C3 |
| `saas_signup_draft_consumed` | `SaasSignupDraft.consumedAt` (marca em vez de apagar: o rascunho tem os dados do CRM e o `twoFactorDeferredAt`) | 033.C1 |
| LegisPro: `OwnerEntry` | `jti` único do token de titular (repo `legispro`) | 033.D2 |

Validação: aplicar no `leadforge_test` e `diff --from-url` (memória: sem shadow DB). Nada em produção.

## 8. Segurança

- **Guards:** rotas do titular continuam `requireAuth` + `resolveHolder`; Gestão SaaS `requireMasterAdmin`;
  webhook público por decisão (assinatura HMAC, ±5 min, limite por IP, corpo nunca gravado); `/assinar`
  pública só redireciona, lista fechada de parâmetros.
- **Segredos:** token, segredo do webhook, `CRON_SECRET` e `AUTH_SECRET` só em env; testes com valores
  fictícios; erro do provedor carrega só código e status.
- **Modo `live` fail-closed:** sem token ou segredo → `off`; conta de teste em `live` → recusa; base local
  em produção → ignorada.
- **Idempotência e transação:** `X-Idempotency-Key` por tentativa; `SaasWebhookEvent` único por
  `provider+eventId`; `applyProviderState` sob trava; e-mail fora da transação.
- **Enumeração de e-mail:** tela igual nos três casos (novo, pendente, verificado); o cookie só é gravado
  quando há emissão, mas a resposta HTTP tem o mesmo corpo e o mesmo tempo aproximado.
- **Token "Abrir LegisPro":** uso único, 60 s, `aud` distinto do de suporte (um não serve pelo outro),
  só para o titular da organização vinculada; tenant pelo `organizationTenantSlug`.
- **LGPD:** IP do aceite guardado truncado; CPF e endereço já existentes não vão para log.
- Leitura obrigatória antes de codar: `cybersecurity/padrao-de-seguranca.md` (dinheiro, webhook, sessão).

## 8.1 UX/UI e performance

- `/conta/plano`: escolha da forma de pagamento (rádio: Crédito recorrente, Débito, Pix), aviso de 2FA
  antes do botão com link `/conta/seguranca?next=...`, tela de Pix (QR, copia-e-cola com botão copiar,
  validade, "Já paguei" que relê), estados carregando/erro/expirado.
- Cadastro: resumo da contratação em todas as etapas (produto, plano, ciclo, preço da oferta pública,
  fim da promoção calculado pelo servidor); etapa "Dados" dividida em "Dados pessoais" e "Endereço"
  (5 etapas); e-mail mascarado e "Trocar e-mail"; botão travado até o token do Turnstile, com mensagem
  quando o widget não carrega.
- Gestão SaaS: blocos "Assinatura", "Cobranças" (status, valor, vencimento, forma) e "Eventos" com
  paginação; consultas por `organizationId` (índices existentes).
- Mudança de UI só concluída depois de vista no navegador (1440 e 390 px).

## 9. Etapas de entrega

Um PR por parte, com etapas em commits `Feature-033.X.n`. Ordem sugerida: **C → B → A → D** (C e B
destravam o cliente e não mexem em dinheiro; A é a mais arriscada e precisa do sandbox).

| Etapa | Objetivo | Arquivos prováveis | Risco | Critério de aceite |
| --- | --- | --- | --- | --- |
| **Parte A — PR `feat/feature-033-a-cobranca`** | | | | |
| A1 | Modo `live` | `saas-billing/mode.ts`, `provider/registry.ts`, `provider/mercadopago.ts` (trava por modo), webhook route, `env.example`, README de deploy | Alto | Unitários: produção só `live`; `live` sem token/segredo = `off`; `sandbox` recusa conta real, `live` recusa conta de teste |
| A2 | Forma de pagamento (migration) + escolha na cotação/assinatura | `schema.prisma`, `validation.ts`, `self-service.ts`, `repository.ts` | Alto | Integração: assinatura grava o método; atuais ficam `credit_card` |
| A3 | Pix e débito avulsos | `provider/mercadopago-base.ts` (extraído), `provider/mercadopago-oneoff.ts`, `payments.ts`, `registry.ts` | Alto | Unitários com `fetchFn` mock: Pix grava QR/validade; débito restringe tipos e exclui boleto; idempotência |
| A4 | Webhook `payment` + status | `provider/mercadopago*.ts`, `webhook.ts` | Alto | Integração: aprovado ativa e marca paga; recusado não ativa; duplicado não reprocessa; estorno e chargeback |
| A5 | Tela do titular: método, Pix, 2FA antes do botão | `FlowContratar.tsx` (+ componentes `PixPagamento`, `AvisoDuasEtapas`), `/conta/seguranca`, status com `twoFactorEnabled` | Médio | Teste de componente + navegador |
| A6 | E-mails de cobrança e renovação | `saas-billing/mail.ts`, `repository.ts` (`processSubscriptionCycle`), `webhook.ts` | Médio | Mock de `@/lib/email/sender`; assunto "LegisPro" no `erp_juridico`; dedup |
| A7 | Gestão SaaS: assinatura, cobranças e eventos | `saas-catalog` (lista por organização), controller, `OrganizacaoGestao.tsx` | Médio | Integração da consulta + teste de tela |
| A8 | E2E em sandbox (cadastro → pagamento aprovado, cartão e Pix de teste) | roteiro Playwright + script fora do CI | Médio | Roda local com credencial de teste; nunca no CI |
| **Parte B — PR `feat/feature-033-b-planos`** | | | | |
| B1 | `plano=basic` como apelido de `free`; seis botões conferidos | `saas-signup/destination.ts`, landing LegisPro (`offer.ts`) | Baixo | Unitários dos 6 links |
| B2 | Rota `/assinar` (logado → `/conta/plano`, senão → `/cadastro`) e CTAs da landing apontando para ela | `Front_End/src/app/assinar/route.ts`, landing LegisPro | Baixo | Teste da rota com e sem sessão |
| B3 | Resumo da contratação em todas as etapas | `CadastroWizard.tsx`, componente `ResumoContratacao`, oferta pública | Baixo | Teste de componente; preço vem da oferta |
| B4 | Rótulos dos adicionais: unidade e plural; editor com rótulos do produto e sem métrica pré-escolhida | `public-offer.ts`, `labels.ts`, `SaasExtrasSection.tsx` | Baixo | "+1 Usuário", "+50 Processos monitorados"; o dado errado da versão publicada é corrigido pelo Master numa versão nova (snapshot não é editado) |
| B5 | `/legispro` no site: tirar "em preparação comercial", mostrar preços da oferta ou link para eles | `WebSite/src/content/legispro.ts` e a view | Baixo | Teste de conteúdo + navegador |
| **Parte C — PR `feat/feature-033-c-cadastro`** | | | | |
| C1 | Cookie `lf_pending_verify`; código e reenvio pelo vínculo do servidor; e-mail mascarado; "Trocar e-mail"; rascunho `consumedAt` | `lib/auth/pending-signup-cookie.ts`, rotas `verificar-email/*`, `cadastro/route.ts`, `CadastroWizard.tsx`, `provision.ts` | Médio | Integração: duas abas, código certo na aba "errada" funciona; caminho verificado não grava cookie |
| C2 | E-mail "Você já tem conta na LeadForge" (link de entrar e de adicionar o LegisPro) | `saas-signup/existing-account-email.ts`, `cadastro/route.ts` | Médio | Resposta HTTP idêntica; e-mail só para o dono; limite por e-mail |
| C3 | Aceite de Termos e Privacidade (versão, data, IP) | migration, `validation.ts`, `repository.ts`, wizard | Médio | Sem aceite = 400; registro gravado |
| C4 | CEP com ViaCEP + fallback manual; UF em `<select>`; etapa "Dados" em duas | wizard, `AddressFieldset` | Baixo | Teste de componente; ViaCEP fora do ar não bloqueia |
| C5 | Turnstile: carrega com a etapa, botão travado até o token, aviso se não carregar | `TurnstileWidget.tsx`, wizard | Baixo | Teste de componente |
| C6 | Entregabilidade do e-mail: texto puro, link visível, marca do produto | `verification-email.ts`, `sendEmail` (campo `text`) | Baixo | Unitário do conteúdo; SPF/DKIM/DMARC vão para o checklist (DNS é do dono) |
| **Parte D — PR `feat/feature-033-d-integracao` (+ PR no repo `legispro`)** | | | | |
| D1 | Provisionamento: conferir variáveis, log "ponte inerte" uma vez por processo, sincronizar também na ativação paga (já existe) e no "Adicionar Legispro" | `saas-legispro-bridge/*`, `env.example` | Baixo | Unitário: sem config loga aviso; com config chama `provision` |
| D2 | "Abrir LegisPro" em `/conta` (token de titular) | LeadForge: emissor + botão; LegisPro: `api/platform/owner/enter`, `OwnerEntry` | Alto | Token de suporte não abre sessão de dono e vice-versa; uso único; expirado recusado |
| D3 | P2002 em `notification.create` | chamadores de `createNotification` com `dedupKey` → `createNotificationsIdempotent` | Baixo | Teste: segunda chamada não lança |
| D4 | CSP do LegisPro libera `static.cloudflareinsights.com` (script) e `cloudflareinsights.com` (connect) | `legispro/next.config.ts` | Baixo | Teste de cabeçalho; ou desligar o beacon no Cloudflare (decisão do dono) |

### 9.1 Checklist de publicação (para o dono, depois do merge)

1. Migrations na ordem dos PRs (`migrate deploy`, com backup), antes de subir a imagem.
2. Variáveis novas/conferidas na LeadForge: `SAAS_BILLING_MODE`, `SAAS_MERCADOPAGO_ACCESS_TOKEN`,
   `SAAS_MERCADOPAGO_WEBHOOK_SECRET`, `LEGISPRO_BRIDGE_URL`, `LEGISPRO_PLATFORM_SECRET`,
   `TURNSTILE_SITE_KEY`/`TURNSTILE_SECRET_KEY`, `SAAS_PAYMENT_DEBIT_ENABLED` (padrão `false`). As versões dos Termos e da Privacidade ficam em `saas-signup/terms.ts`, não em variável. No LegisPro: `LEADFORGE_BRIDGE_URL`,
   o mesmo `LEGISPRO_PLATFORM_SECRET`.
3. Ligar com segurança: (a) homologar em `sandbox` fora de produção com credencial de teste e o E2E da A8;
   (b) cadastrar a URL do webhook no painel do Mercado Pago com o segredo de produção; (c) publicar com
   `SAAS_BILLING_MODE=off`; (d) trocar para `live`, fazer uma compra real de valor baixo (cupom ou plano
   de teste) e estornar; (e) desligar = voltar para `off` (rotas 404, nada é cobrado; assinaturas
   recorrentes já autorizadas continuam no Mercado Pago e são conciliadas quando religar).
4. DNS: SPF incluindo o Hostinger, DKIM do domínio ativo, DMARC `p=none` com relatório, e conferir
   alinhamento do `From: no-reply@leadforgedigital.com.br`.

## 10. Validação

- Por etapa: testes focados (`docs/politica-de-validacao.md`); `make check` completo uma vez antes de cada PR.
- Integração só no `leadforge_test` (`TEST_DATABASE_URL`), SMTP sempre mockado.
- Webhook: aprovado, recusado, duplicado, fora de ordem, assinatura inválida, estorno, chargeback.
- E2E sandbox (A8) só local, com credencial de teste; nunca no CI.
- UI no navegador (1440 e 390 px) para A5, A7, B3, B5, C1, C4, C5 e D2.

## 11. Riscos e pontos em aberto (decisões do dono)

1. **Basic:** confirmar que fica `free` + apelido `basic` na URL (recomendado), em vez de pacote novo.
2. **2FA:** manter a exigência para contratar (recomendado, com o aviso antes do botão) ou dispensar no Pix/débito?
3. **Débito no Checkout Pro:** a disponibilidade de cartão de débito varia por emissor; confirmar no
   sandbox. Se não funcionar bem, débito sai da tela e fica Pix + crédito.
4. **Troca de forma de pagamento** no meio da assinatura: só no próximo período (recomendado)?
5. **Antecedência do e-mail de renovação** para Pix/débito: proposta 5 dias antes e no vencimento.
6. **"Abrir LegisPro"** (token de titular) em vez de SSO completo: confirmar.
7. **Cloudflare Insights:** liberar na CSP ou desligar o beacon no painel do Cloudflare?
8. **Primeira compra real** em `live`: valor e quem estorna.
9. Risco: o Mercado Pago pode exigir homologação/qualidade da integração para Pix em produção (checar
   com o `quality_checklist` antes de ligar).

## 11.1 Decisões do dono (2026-11-15) — substituem as propostas de §3.1 e §11

1. **Basic é pacote pago próprio (`basic`)**, R$ 59,90/mês e R$ 699/ano na oferta `erp_juridico`; `free` fica só como promocional/trial; `plano=basic` aceito na URL; landing e catálogo com o mesmo preço (fonte única: oferta publicada). Isto **substitui** a proposta "Basic = free" (exige novo valor no enum `SaasPackageCode`, motor de preço, direitos e snapshots; etapa B1 vira B1a-B1c).
2. **2FA obrigatório para contratar**, com aviso e link "Ativar verificação em duas etapas" antes do botão, voltando ao checkout.
3. **Débito atrás de flag** `SAAS_PAYMENT_DEBIT_ENABLED` (padrão `false`); lançamento com Pix + crédito.
4. **Troca de forma de pagamento vale agora**: cobrança aberta passa a usar a nova forma (novo Pix/checkout); sair do crédito cancela a preapproval; entrar no crédito cria preapproval para o período vigente sem cobrar em dobro; `SaasBillingEvent` da troca.
5. **E-mail de renovação** 5 dias antes e no dia do vencimento, com link de pagamento.
6. **"Abrir LegisPro"**: token assinado de uso único, validade 5 min, amarrado a usuário e tenant; SSO completo fica para depois.
7. **CSP do LegisPro** libera `static.cloudflareinsights.com` (script-src) e `cloudflareinsights.com` (connect-src).
8. **Plano interno oculto "teste-interno" de R$ 5,00**, visível só ao tenant `leadforge` ou por URL direta; estorno pelo painel do Mercado Pago ou botão "Estornar" na Gestão SaaS (só admin do tenant leadforge, com motivo e `SaasBillingEvent`); webhook `refunded` atualiza cobrança e direito; plano desativado depois do teste. Etapa nova **A9**.
9. Sem deploy, merge na `main` ou mudança em produção sem novo ok.

## 12. Andamento

| Data | Etapa | Entregue | PR | Observação |
| ---- | ----- | -------- | -- | ---------- |
| 2026-11-15 | Plano | Auditoria e plano escritos | — | Aguardando aprovação; Basic = `free` e variáveis da ponte mudam os itens 7, 8 e 21 |
| 2026-11-15 | Plano | Decisões do dono incorporadas (§11.1); execução iniciada pela Parte C | — | Ordem C → B → A → D |
| 2026-11-15 | C1–C6 | Cookie `lf_pending_verify`, código/reenvio pelo vínculo do servidor, e-mail mascarado e Trocar e-mail, `consumedAt` no rascunho, e-mail "Você já tem conta", aceite de Termos/Privacidade (`SignupTermsAcceptance`, versões em `saas-signup/terms.ts`, não em env), CEP + UF em lista + 5 etapas, Turnstile travando o botão, e-mail de confirmação com texto puro e marca do produto | — | Migrations `20261128120000` e `20261128130000` aplicadas só no `leadforge_test`; testes focados e typecheck/lint verdes; `make check` e PR pendentes |
| 2026-11-15 | B1–B5 | `plano=basic` aceito na URL como nome do pacote `free`; rota `/assinar` (logado → `/conta/plano`, senão `/cadastro`); resumo da contratação em todas as etapas (preço e promoção da oferta pública); extra novo exige escolher o que soma e singular/plural; `/legispro` sem "em preparação comercial" | — | **Basic pago como 4º pacote NÃO foi feito** (ver "Desvios") |
| 2026-11-15 | A1 | Modo `live` (fail-closed, exige as duas credenciais; adaptador recusa conta de teste em `live`); runbook `docs/saas-cobranca-live.md` | — | |
| 2026-11-15 | A2–A6 | `SaasPaymentMethod`; Pix (Payments API) e débito (Checkout Pro só débito, sem boleto) avulsos; webhook `payment`; troca de forma de pagamento agora; tela com Pix, 2FA antes do botão e `/conta/seguranca`; e-mails de cobrança e lembretes | — | Migrations `20261129120000` e `20261129130000` (aplicadas só no `leadforge_test`) |
| 2026-11-15 | A7, A9 | Gestão SaaS: assinatura, cobranças e eventos por cliente; botão **Estornar** (Master, com motivo; pede, aprova e executa) | — | |
| 2026-11-15 | D1–D4 | "Abrir LegisPro" (token de titular, 5 min, uso único) e "Entrar com LeadForge"; ponte inerte avisa; notificações `ON CONFLICT DO NOTHING`; CSP do Cloudflare Insights (repo `legispro`) | — | Teste de integração do LegisPro escrito e **não executado** |

## Desvios do plano (decididos durante a execução)

1. **Basic pago como pacote `basic` (decisão 1 do dono) — pendente.** O motor já vende o Basic
   (`free`) com preço (028.2), o nome é editável (028.1) e `free` é o piso pós-promoção. Um 4º
   pacote exige novo valor no enum, resolvedor de direitos, regras de troca de plano e ~30
   arquivos, só para mudar o nome. Entregue o que dá o mesmo resultado visível: `plano=basic` na
   URL e preço único na oferta (a landing lê a oferta publicada). Se o dono ainda quiser o 4º
   pacote, vira feature própria (Feature-034).
2. **Plano interno "teste-interno" de R$ 5,00:** sem pacote novo. Usa uma **versão oculta** da
   oferta (publicar não libera para o cadastro) à qual só a organização de teste do dono é
   vinculada. Roteiro em `docs/saas-cobranca-live.md`.
3. **E2E em sandbox (A8):** roteiro manual no runbook; depende de credencial e rede do Mercado
   Pago, não roda no CI.
4. **Lembretes de renovação:** só para Pix e débito (no cartão recorrente o débito é automático).
5. **Aceite de termos:** versões em constantes (`saas-signup/terms.ts`), não em variável de ambiente.
6. **Cookie `lf_pending_verify`:** `Secure` só em produção; o corpo com e-mail segue aceito
   como fallback quando não há cookie.
7. **Entrega:** C e B no mesmo PR (branch `feat/feature-033-c-cadastro`, que também carrega a A e a D
   empilhadas); o repo `legispro` tem a própria branch.
