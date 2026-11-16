# Feature-036 — Checkout único do LegisPro (da landing ao pagamento)

| Campo        | Valor                                                                    |
| ------------ | ------------------------------------------------------------------------ |
| Status       | Em execução                                                              |
| Área         | Front_End + Back_end + database                                          |
| Branch       | `feat/feature-036-checkout-legispro` (empilhada sobre a Feature-035)     |
| Criado em    | 2026-11-16                                                               |
| Responsável  | dono (pedido) / Claude (execução)                                        |
| Relacionados | Bug-030 (poll/429), Feature-035 (`ownerEmailSent`), Feature-033, plano aprovado em 2026-11-16 |

## 1. Objetivo

Quem escolhe Basic/Plus/Premium na landing do LegisPro não escolhe de novo:
cai numa tela só, com o plano e o ciclo marcados e o resumo do pedido ao lado,
onde cria a conta (se ainda não tem), confirma o e-mail e paga (cartão no
Mercado Pago ou Pix na própria tela). Hoje são 7 passos, com login manual, 2FA
obrigatório no meio e a grade de planos repetida.

## 2. Escopo

- **Entra:** rota `/checkout`, plano/ciclo no rascunho (migration aditiva),
  sessão automática ao confirmar o código (mesmo navegador), 2FA fora só da
  PRIMEIRA compra, CEP pelo servidor (ViaCEP → BrasilAPI), Turnstile com
  códigos de erro, mensagens objetivas (Master, CPF/CNPJ, 409, 429), tela de
  sucesso com o acesso ao LegisPro e convite ao 2FA.
- **Fica de fora:** `/conta/plano` continua a área do assinante (extras,
  serviços, troca de forma de pagamento, estorno); `/cadastro` continua para o
  Flow e para "Criar conta" sem plano; débito segue atrás da flag; sem boleto.

## 3. Fluxo atual

`/assinar` → `/cadastro` (wizard de 5 passos + código) → login manual →
`/cadastro/painel` (2FA ou adiar, "Criar organização") → `/conta/plano` (grade,
ciclo, cotação, termos, forma de pagamento). Toda API de cotação/assinatura/
pagamento exige sessão e organização (`resolveHolder`, `holder.ts:46`);
`SaasSignupDraft` não guarda plano nem ciclo (só o cookie `lf_signup_plan`,
2 h); `fetchAddressByCep` chama a ViaCEP do navegador, sem timeout;
`verifyTurnstile` só olha `success`.

## 4. O que já existe e será reutilizado

| Necessidade | Existente | Decisão |
| --- | --- | --- |
| Plano/ciclo da URL | `parseSignupPlanChoice` (`saas-signup/destination.ts`) | usar (lista fechada, `basic`→`free`) |
| Cadastro | `registerPublicSignup`, `signupBodySchema`, `POST /api/auth/cadastro` | estender (plano/ciclo) |
| Código do e-mail | `consumeEmailVerificationCodeForUser` + `lf_pending_verify` | estender (emite o ticket) |
| Organização | `completeFreeSignup` (`provision.ts`) | estender (provisão do checkout sem 2FA) |
| Cotação/pagamento | `getQuote`, `subscribe`, `startCheckout`, `refreshCheckout` | usar; 2FA condicionado à primeira compra |
| Pix | `PixPagamento.tsx`, poll do Bug-030 (`poll.ts`) | usar |
| Resumo | `ResumoContratacao`, oferta pública | usar |
| CEP | `lib/cep.ts` | estender (`lookupCep`) |
| Login | `Credentials` do NextAuth (`Front_End/src/auth.ts`) | provider novo só para o ticket |

## 5. Arquitetura escolhida

- **Tela:** `Front_End/src/app/checkout/page.tsx` + componentes em
  `Front_End/src/components/checkout/`. Duas colunas no desktop (formulário +
  resumo fixo), uma no celular.
- **Sessão automática:** código válido com o cookie `lf_pending_verify` do
  mesmo usuário → ticket aleatório de uso único (hash no banco, 5 min) num
  cookie httpOnly → `signIn("checkout-ticket")` troca por sessão. Conta com 2FA,
  inativa ou sem e-mail confirmado não entra por ticket.
- **2FA:** `isFirstPurchase(orgId, productKey)` = nenhuma assinatura paga,
  estornada ou cobrança paga. Só nesse caso `subscribe`/`startCheckout` e a
  provisão do checkout dispensam o 2FA. Estorno, mudança de plano/extras, troca
  de forma de pagamento depois de pago, IA, serviços e Master continuam exigindo.
- **Alternativas descartadas:** checkout anônimo sem conta (as APIs dependem de
  organização e titular); pedir a senha de novo (decisão do dono: login
  automático).

## 6. Regras de negócio

Preço e cotação só do servidor; a URL e o rascunho só pré-selecionam. Titular
nunca é Master. Débito oculto sem a flag; sem boleto. Isolamento do Bug-021.

## 7. Dados e migrations

Migration aditiva `20261130120000_checkout_legispro`:
`SaasSignupDraft.packageCode SaasPackageCode?`, `billingCycle SaasBillingCycle?`
e a tabela `CheckoutLoginTicket` (`tokenHash` único, `expiresAt`, `usedAt`).
Nada existente muda.

## 8. Segurança

Ticket: 32 bytes aleatórios, só o hash no banco, uso único por `updateMany`
condicional, 5 min, preso ao usuário, cookie httpOnly/SameSite=Lax/Secure em
produção. Rota de CEP pública com rate limit por IP, só dígitos, sem logar o
CEP. Turnstile: lê `error-codes`, confere hostname, timeout, nunca loga o token.
Revisão por `cybersecurity/padrao-de-seguranca.md`.

## 8.1 UX/UI e performance

Estados: carregando oferta, conta, código, criando organização, cotação,
pagamento (cartão/Pix), sucesso, Pix vencido, erro com mensagem específica.
Poll do Pix pelo `nextPollDelay` (Bug-030).

## 9. Etapas de entrega

| Etapa | Objetivo |
| --- | --- |
| 036.1 | Migration + plano/ciclo no rascunho |
| 036.2 | Ticket de uso único e provider `checkout-ticket` |
| 036.3 | 2FA fora da primeira compra + provisão do checkout |
| 036.4 | Tela `/checkout` e redirecionamentos |
| 036.5 | CEP pelo servidor |
| 036.6 | Turnstile |
| 036.7 | Mensagens (Master, documento, 409, 429) |
| 036.8 | Acesso ao LegisPro no sucesso e no e-mail de pagamento |

## 10. Validação

Testes do pedido (ver PR), integração no `leadforge_test`, tela vista em
`next start` :3101 contra o `leadforge_test` (modo `simulated`), `make check`.

## 11. Riscos e pontos em aberto

Sessão automática é mudança de autenticação: revisão de segurança antes do PR.

## 12. Andamento

| Data | Etapa | Entregue | PR | Observação |
| ---- | ----- | -------- | -- | ---------- |
| 2026-11-16 | — | Plano aprovado (plano conjunto Bug-030/035/036) | — | Decisão do dono: login automático ao confirmar o código |
| 2026-11-16 | 036.1 | Migration `20261130120000_checkout_legispro` (aplicada só no `leadforge_test`; `migrate diff` sem diferença); `plano`/`ciclo` no cadastro → `SaasSignupDraft` | — | — |
| 2026-11-16 | 036.2 | `lib/auth/checkout-ticket.ts` (32 bytes, só hash, 5 min, uso único por `updateMany`); `verificar-email/codigo` com `sessao: true` emite o cookie httpOnly; provider `checkout-ticket` no NextAuth recusa 2FA, Master, inativo e sem e-mail confirmado | — | Revisão de segurança abaixo |
| 2026-11-16 | 036.3 | `first-purchase.ts`: `subscribe`/`startCheckout` dispensam 2FA só sem pagamento anterior; ação `provision_checkout` (só LegisPro) registra o adiamento | — | Teste antigo "sem 2FA não contrata" atualizado para a decisão |
| 2026-11-16 | 036.4 | `/checkout` + `components/checkout/CheckoutLegispro.tsx`; `/assinar` do LegisPro e `/conta/plano` com plano (sem assinatura) levam ao checkout; tipos e `post` de cobrança extraídos para `flow/billing-client.ts` | — | Visto em `next dev` :3101 (celular e desktop) |
| 2026-11-16 | 036.5 | `lookupCep` (ViaCEP → BrasilAPI, 3 s) + `GET /api/public/cep/[cep]` (30/min por IP); assistente `/cadastro` passa a usar a rota | — | — |
| 2026-11-16 | 036.6 | `checkTurnstile` (error-codes, hostname com/sem www, timeout); cadastro responde `TURNSTILE_EXPIRED/INVALID/UNAVAILABLE`; widget com tema; reset só depois de recusa que gastou o token | — | — |
| 2026-11-16 | 036.7 | Mensagens por código (`checkout-messages.ts`); Master com mensagem própria também em `/conta/plano` | — | — |
| 2026-11-16 | 036.8 | `payment_confirmed` do LegisPro lembra como entrar (sem senha); tela de sucesso com `AbrirLegispro` e convite ao 2FA | — | — |
| 2026-11-16 | 036.9 | Pedido do dono: promoção de 90 dias fora do resumo (sem aba de promoções na Gestão SaaS); Bug-031 (estorno mostra o motivo e leva ao 2FA) e Bug-032 (LegisPro nunca abre endereço local em produção) | #579 | — |

### Revisão de segurança (padrao-de-seguranca.md)

- **Sessão por ticket:** só nasce com o código de 6 dígitos válido E o cookie
  assinado `lf_pending_verify` do mesmo usuário (mesmo navegador do cadastro);
  rotas já limitadas (20/IP e 10/usuário por 15 min). Token de 256 bits, só o
  hash no banco, 5 min, uso único atômico; cookie httpOnly, SameSite=Lax,
  Secure em produção; nunca no corpo nem em log. Conta com 2FA, Master,
  inativa, de IA ou sem e-mail confirmado não entra por ticket.
- **2FA:** dispensado só enquanto a organização nunca pagou; estorno, mudança
  de plano/extras, IA, serviços e Master continuam exigindo (testado).
- **CEP público:** só 8 dígitos, limite por IP, sem log do CEP.
- **Turnstile:** motivo da recusa sem o token; hostname conferido.
- **Isolamento:** nenhuma consulta nova cruza tenant; o checkout só lê o
  rascunho e a organização do próprio usuário.
