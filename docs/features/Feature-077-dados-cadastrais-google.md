# Feature-077 — Dados cadastrais do teste grátis pelo Google

| Campo        | Valor                                                                                     |
| ------------ | ----------------------------------------------------------------------------------------- |
| Status       | Em revisão (PR aberto aqui e no repositório legispro; sem deploy nem migration)            |
| Área         | Back_end + Front_End + legispro                                                            |
| Branch       | `feat/feature-077-dados-cadastrais-google` (aqui e no repo legispro)                       |
| Criado em    | 2026-12-21                                                                                 |
| Responsável  | dono (pedido com a especificação completa) / Claude (execução)                              |
| Relacionados | Feature-026.2 (cliente do CRM pelo cadastro), 036 (checkout), 049 (maioridade), 074 (teste), 076 (Google) |

## 1. Objetivo

O cadastro do teste pelo Google (076.5) cria a conta só com nome e e-mail do
provedor. Sem CPF/CNPJ, telefone, data de nascimento e endereço, o titular não
vira cliente no CRM da agência e não há dados para cobrar. A feature coleta
esses dados aos poucos: no LegisPro, por um popup nas últimas 48 h do teste;
no checkout, como etapa obrigatória antes de pagar. Quem já preencheu no
popup não digita de novo.

## 2. Escopo

- **Entra:** rota de máquina `GET/PUT /api/platform/legispro/dados-cadastrais`;
  rota autenticada `PUT /api/saas/assinaturas/dados-cadastrais`; etapa
  "Complete seus dados para concluir a assinatura" no `/checkout`; trava 409
  `DADOS_CADASTRAIS_PENDENTES` em `POST /api/saas/assinaturas` e
  `POST /api/saas/assinaturas/pagamento`; popup no LegisPro (PR próprio).
- **Fica de fora:** cadastro com e-mail e senha (inalterado: já pede tudo);
  Microsoft (desligada na 1ª versão da 076; a regra olha só `google`);
  migration (nenhum campo novo).

## 3. Fluxo atual

- Cadastro social: `createSocialSignupAccount` → `createSignupAccount`
  (`Back_end/src/lib/saas-signup/repository.ts:163`) grava `User.name` do
  Google e um `SaasSignupDraft` sem contato, com `signupVia = "google"`.
  `ensureAgencyClientFromSignup` devolve `no_signup_data` (falta nome e
  documento), então o cliente do CRM não nasce.
- Checkout: `loadCheckoutState` (`Back_end/src/lib/saas-checkout/state.ts`)
  → `CheckoutLegispro` fase `pagamento` → `POST /api/saas/assinaturas`
  (`subscribe`) → `POST /api/saas/assinaturas/pagamento` (`startCheckout`).
  Nenhum passo exige os dados do titular.

## 4. O que já existe e será reutilizado

| Necessidade | Existente encontrado | Decisão |
| ----------- | -------------------- | ------- |
| Regras de nome, CPF/CNPJ, telefone e endereço | `signupContactSchema` (`saas-signup/validation.ts`) | Usar: exportado e aplicado ao conjunto final (corpo + gravado) |
| Maioridade | `checkBirthDate` / `birthDateToDbValue` (`saas-signup/age.ts`) | Usar |
| Titular da organização | `organizationOwnerUserId` (`saas-legispro-bridge/support-bridge.ts`) | Usar |
| Casca da rota de máquina | `legisproReadRoute` / `withLegisproOrganization` (`platform/legispro/read-route.ts`) | Usar; `withLegisproOrganization` exportada para o PUT devolver 400 com os campos |
| Cliente do CRM | `ensureAgencyClientFromSignup` | Usar, como efeito secundário |
| Máscara do documento | `maskDocument` (`saas-checkout/state.ts`) | Usar |
| CSRF, sessão e erros do checkout | `guardMutation`, `requireSessionAuth`, `billingResponse` | Usar; `billingResponse` ganhou o 409 da trava |
| Busca por CEP | efeito da `ContaFase` (`/api/public/cep`) | Extraído para o hook `useCepAutofill`, usado pela `ContaFase` e pelo formulário novo |
| Campos e cartões do checkout | `Section`, `Field`, `Alerta`, `inputClass`, `Button` | Usar |

## 5. Arquitetura escolhida

- `Back_end/src/lib/saas-signup/registration-data.ts` (puro): campos
  obrigatórios, `registrationMissingFields`, `registrationDataRequired`
  (`signupVia === "google"`), schema do corpo e `RegistrationDataPendingError`.
- `Back_end/src/lib/saas-signup/registration-data-repository.ts`:
  `loadRegistrationData`, `saveRegistrationData` e
  `assertRegistrationDataComplete`, usados pelas duas rotas e pela trava.
- Rotas Next (os prefixos `/api/platform` e `/api/saas` não estão no Nest).
- `CheckoutState` ganhou `registration` (exigido, campos faltando, data já
  gravada, nome sugerido do Google).
- **Alternativas descartadas:** campo novo "perfil completo" no banco
  (derivável do rascunho, exigiria migration); validação só no front (o
  servidor é a autoridade, daí a trava 409).

## 6. Regras de negócio

- Obrigatórios: nome completo, PF/PJ, CPF/CNPJ, telefone, data de nascimento,
  CEP, rua, número, bairro, cidade e UF. Complemento é opcional.
- Exigidos só de quem tem `signupVia = "google"`; cadastro com senha não muda.
- PUT: campo ausente = mantém o gravado. CPF/CNPJ em branco mantém o gravado
  (que volta mascarado); trocar PF/PJ exige o documento novo.
- `User.birthDate` só é gravado se vazio (18+); nunca é trocado.
- Depois de gravar, `ensureAgencyClientFromSignup` cria ou completa o cliente
  do CRM da agência (só preenche o que estiver vazio; falha vira aviso sem
  dado pessoal).
- Pagamento: `POST /api/saas/assinaturas` e `/pagamento` respondem 409
  `DADOS_CADASTRAIS_PENDENTES` com `missingFields` enquanto faltar algo.

## 7. Dados e migrations

Sem migration. Usa colunas já existentes de `SaasSignupDraft` (026.2, 076.7)
e `User.birthDate` (049). Rascunho ausente (conta antiga) é criado no PUT com
o nome padrão do escritório do teste.

## 8. Segurança

- Rota de máquina: `x-platform-secret`, organização só pelo slug, teto de 60
  chamadas/min por organização, titular resolvido no servidor, erro genérico.
- Rota do checkout: `guardMutation` (CSRF), sessão de painel (nunca chave de
  API), só a própria conta, Master recusado (403), teto de 20/min.
- Zod estrito nas bordas (campo a mais = 400); conteúdo validado no servidor.
- Dados pessoais: CPF/CNPJ sai sempre mascarado; nenhum log com documento,
  telefone, endereço ou data (só o nome do erro do CRM); nada em JWT.
- Gravação do rascunho e da data numa transação; repetição do PUT é segura.
- Não se aplica: dinheiro (a trava não calcula preço), tenant/espaço do
  titular (o CRM usa o tenant e o espaço fixos da agência, como na 026.2).

## 8.1 UX/UI e performance

- Checkout: etapa com os campos pré-preenchidos (o que já foi salvo, o nome do
  Google, CEP → rua/bairro/cidade/UF), erros por campo vindos do servidor e
  botão "Salvar e continuar para o pagamento". Depois de salvo, aparece o
  resumo do titular e o pagamento. Um 409 inesperado volta para o formulário.
- Consultas: duas leituras por chamada (usuário com rascunho; concessão do
  teste), sem N+1.

## 9. Etapas de entrega

| Etapa | Objetivo | Arquivos | Risco | Critério de aceite |
| ----- | -------- | -------- | ----- | ------------------ |
| 077.1 | Serviço + rotas da LeadForge + trava | `saas-signup/registration-data*`, rotas | Médio | Testes de integração no `leadforge_test` |
| 077.2 | Etapa no checkout | `CheckoutLegispro.tsx`, `state.ts`, `checkout/page.tsx` | Médio | Pré-preenchido; pagamento só depois |
| 077.3 | Popup no LegisPro (repo legispro) | layout protegido, rota do painel, cliente da ponte | Médio | ≤ 48 h abre; 3 dias, suporte e membro não |

## 10. Validação

- Unitário: `registration-data.test.ts`; rota de assinaturas (`route.test.ts`)
  com o 409.
- Integração (`leadforge_test`): `platform/legispro/dados-cadastrais/route.integration.test.ts`
  — GET do que falta, PUT inválido sem gravar, PUT válido com cliente do CRM e
  CPF mascarado, CPF mantido em branco, data nunca trocada, sem titular 409,
  cadastro com senha sem trava, rota do checkout.
- LegisPro: testes da janela de 48 h, da elegibilidade e da rota.
- Navegador (Chrome + Playwright, LeadForge e LegisPro locais, contas
  fictícias, CEP simulado): popup não abre por cima da configuração inicial e
  abre depois dela; um popup só; nome do Google pré-preenchido; "Preencher
  depois" some e não reabre; erros por campo; CEP preenche o endereço; salvar
  fecha, cria o cliente do CRM e não reabre. Checkout: quem preencheu no
  popup vai direto ao pagamento; sem os dados, a etapa aparece e o `POST`
  direto volta 409; depois de salvar, o pagamento aparece com o CPF mascarado;
  conta com senha não vê a etapa.
- Achado no LegisPro: a CSP bloqueava o ViaCEP (também no cadastro de
  cliente). `https://viacep.com.br` entrou no `connect-src` no PR do LegisPro.

## 11. Riscos e pontos em aberto

- O popup só pergunta à LeadForge dentro da janela de 48 h; o fim do teste
  usado é o `Tenant.trialEndsAt` local (gravado na provisão).
- Conta do Google que já pagou antes desta feature e ainda tem dados
  faltando: a trava vale também para `/pagamento` (trocar Pix ↔ cartão ou
  pagar de novo), e a pessoa vê o formulário antes. Decisão do dono se quiser
  limitar a trava à primeira compra.

## 12. Andamento

| Data       | Etapa         | Entregue                                       | PR        | Observação |
| ---------- | ------------- | ---------------------------------------------- | --------- | ---------- |
| 2026-12-21 | 077.1 a 077.3 | Serviço, rotas, trava, checkout e popup (LegisPro) | abertos para revisão | Sem deploy e sem migration |
