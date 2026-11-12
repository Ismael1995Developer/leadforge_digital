# Feature-026 — Legispro: recuperação de acesso por código e cadastro do cliente

| Campo        | Valor                                                              |
| ------------ | ------------------------------------------------------------------ |
| Status       | 026.1 e 026.2 implementadas (2026-11-12); falta conferir no navegador e aplicar a migration no `leadforge_dev` |
| Área         | `saas/legispro` / Back_end / Front_End / WebSite                   |
| Branch       | `feat/feature-026-legispro-acesso` (Legispro) e a atual (LeadForge) |
| Criado em    | 2026-11-12                                                         |
| Responsável  | proprietário / Claude                                              |
| Relacionados | Feature-024 (ponte), Feature-015 (assinaturas), `auth/email-verification.ts` |

## 1. Objetivo

(1) Quem ficar sem a senha do Legispro (e-mail de boas-vindas que falhou, senha
esquecida) recupera o acesso sozinho, validando a posse do e-mail com um **código
recebido por e-mail**. (2) Quem assina passa a informar nome completo, CPF/CNPJ,
endereço e telefone, que viram cliente na lista da LeadForge.

## 2. Escopo

- **Entra:** recuperação de senha do Legispro por código (026.1); coleta de dados
  cadastrais na assinatura, validação do e-mail por código e criação do cliente no
  CRM da agência (026.2).
- **Fica de fora:** mudar o webhook de cobrança; login social; 2FA do Legispro.

## 3. Fluxo atual (auditado)

- LeadForge já confirma a posse do e-mail por **link** de 24 h
  (`Back_end/src/lib/auth/email-verification.ts`); sem isso o titular não contrata
  (`holder.ts`, `EMAIL_NOT_VERIFIED`). O cadastro (`saas-signup/validation.ts`) só
  pede nome da organização, e-mail e senha.
- O titular chega ao Legispro por `saas-legispro-bridge` com senha temporária por
  e-mail; se o e-mail falha, não há como recuperar (Legispro sem "esqueci a senha").

## 4. O que já existe e será reutilizado

| Necessidade | Existente | Decisão |
| ----------- | --------- | ------- |
| Hash e troca de senha, revogação de sessões | `hashPassword`, `sessionsInvalidatedAt` (`users/repository.ts`) | usar |
| Limite de tentativas | `rate-limit.ts` | usar |
| E-mail templated | `sendTemplatedEmail` + `BaseLayout` | usar |
| Validação de CPF/CNPJ | `Back_end/src/lib/shared` (documento) e `clientes/cpf-cnpj.ts` do Legispro | usar na 026.2 |
| Cliente no CRM da agência | `saas-crm/sync.ts` (negócio por organização) | estender na 026.2 |

## 5. Arquitetura escolhida

026.1 (Legispro): tabela `PasswordResetCode` (hash do código, validade 15 min,
tentativas), rotas `POST /api/auth/password-reset/request|confirm`, página
`/painel/recuperar-senha` e link no login. Resposta do `request` é sempre a mesma
(não revela se o e-mail existe). Código de 6 dígitos, só o HMAC fica no banco.
026.2 (LeadForge): ver etapas. Alternativa descartada para 026.1: reenviar a
senha temporária (repete o problema e expõe senha por e-mail).

## 6. Regras de negócio

Código vale 15 min, uso único; 5 erros invalidam; no máximo 3 pedidos por hora por
conta; um pedido novo invalida os anteriores. Conta inativa/suspensa não recebe
código. Trocar a senha encerra as sessões antigas e limpa `mustChangePassword`.

## 7. Dados e migrations

026.1: migration nova `PasswordResetCode` no Legispro (tabela nova, sem tocar
dados). 026.2: a definir (campos de contato no cadastro da organização).

## 8. Segurança

Código aleatório (`crypto.randomInt`), HMAC com o segredo da sessão + id do
usuário, comparação em tempo constante; limite por IP e por conta; sem log do
código nem do e-mail; resposta uniforme; auditoria da troca (`PASSWORD_RESET_CODE`).

## 8.1 UX/UI e performance

Página em duas etapas (pedir código → informar código e nova senha), estados de
carregando/erro/sucesso, campos com rótulo e foco, mensagem genérica no passo 1.

## 9. Etapas de entrega

| Etapa | Objetivo | Critério de aceite |
| ----- | -------- | ------------------ |
| 026.1 | Recuperação de senha por código no Legispro | testes de unidade e integração; fluxo no navegador |
| 026.2 | Cadastro com nome completo, CPF/CNPJ, endereço e telefone + código por e-mail + cliente na lista da LeadForge | testes de validação, integração e rotas; conferência no navegador |

## 10. Validação

Unitários da regra, integração no banco paralelo, conferência no navegador (login →
esqueci → código → nova senha → entrar).

## 11. Riscos e pontos em aberto

026.2: onde exatamente coletar (formulário de cadastro ou antes do checkout), se o
código substitui o link atual de confirmação, e quais campos são obrigatórios para
pessoa física × jurídica — decisões do dono antes de implementar.

## 12. Andamento

| Data | Etapa | Entregue | PR | Observação |
| ---- | ----- | -------- | -- | ---------- |
| 2026-11-12 | 026.0 | Plano escrito | — | 026.1 em execução por pedido do dono |
| 2026-11-12 | 026.1 | Recuperação de senha por código: `PasswordResetCode` (migration), `lib/auth/password-reset.ts`, rotas `POST /api/auth/password-reset/request|confirm`, página `/painel/recuperar-senha`, link no login, e-mail do código | — | 7 testes de integração (banco paralelo): HMAC no banco, 5 tentativas, 15 min, uso único, limite de 3 pedidos/h, sessões encerradas |
| 2026-11-12 | 026.2 | **Decisões assumidas** (o dono pediu para seguir sem responder às 3 perguntas; ajustáveis): coleta no **formulário de cadastro** (nova etapa "Dados"); o e-mail leva **link E código** de 6 dígitos (o link atual continua valendo); **todos os campos obrigatórios** exceto complemento, para PF e PJ (CPF/CNPJ validado pelo tipo). Implementado: migration `20261122120000_signup_data_and_email_code` (colunas em `SaasSignupDraft` + `EmailVerificationCode`), `signupBodySchema.contact`, `email-verification-code.ts` (HMAC, 15 min, 5 tentativas, 3/h, uso único), `saas-signup/verification-email.ts` (envio único no cadastro e no reenvio), rota `POST /api/auth/verificar-email/codigo`, `agency-client.ts` (**cliente do CRM da agência** — `leadforge`/`marketing`, status LEAD, com nome, e-mail, CPF/CNPJ, endereço e telefone — criado ao **confirmar o e-mail**, por link ou código; idempotente, só completa campo vazio) e o wizard em 4 etapas com campo do código | — | 8 testes de integração novos + validação (8) + 4 rotas atualizadas: todos verdes no `leadforge_test`. **Pendências:** (1) tela **não vista no navegador**; (2) migration aplicada só no `leadforge_test` (registrada no histórico) — no `leadforge_dev` aplicar com backup + `migrate deploy`; (3) cadastros antigos (sem dados) seguem válidos e não geram cliente |
