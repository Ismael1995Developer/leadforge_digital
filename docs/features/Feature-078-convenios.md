# Feature-078 — Convênios do LegisPro

| Campo        | Valor                                                                   |
| ------------ | ----------------------------------------------------------------------- |
| Status       | Em revisão                                                              |
| Área         | Front_End / Back_end / database                                         |
| Branch       | `feat/feature-078-convenios`                                            |
| Criado em    | 2026-12-26                                                              |
| Responsável  | Dono do produto                                                         |
| Relacionados | Feature-038.3 (cupom na cobrança), 074.3 (teste), 076.3 (trava), Bug-048 |

## 1. Objetivo

Cadastrar convênios (caixas de assistência, associações) com regras próprias:
dias grátis, desconto e o que o cliente precisa informar. O cliente usa o código
no link do teste ou no campo de cupom ao assinar. Convênio novo ou combinação
nova de regras é só cadastro no painel.

## 2. Escopo

- **Entra:** cadastro e regras, adesão no teste e no checkout, conferência e
  aprovação, desconto por meses ou vitalício, ligar e desligar por cliente.
- **Fica de fora:** consulta automática à OAB (não há API pública; scraping é
  proibido), outros produtos além do LegisPro e mudanças no app do LegisPro.

## 3. Fluxo atual (antes)

Teste com política única (`SaasTrialPolicy`) e cupom que só dá desconto
(`saas-billing/adjustments.ts`). Nenhum dos dois conhecia convênio.

## 4. O que já existe e foi reutilizado

| Necessidade              | Existente                                         | Decisão                                         |
| ------------------------ | ------------------------------------------------- | ----------------------------------------------- |
| Desconto na cobrança     | `applyChargeAdjustments` e a linha `discount.<id>` | estendido; o gatilho da cobrança não muda       |
| Valor no Mercado Pago    | `provider/mercadopago.ts`                         | usado como está (já alinha o valor por período) |
| HMAC com rotação         | `saas-signup/trial-claim.ts`                      | extraído `keyedDigests`, prefixo próprio        |
| Teste e trava antiabuso  | `provisionFreeOrganization`, `SaasTrialClaim`     | trava intacta; só os dias mudam                 |
| Trilha por cliente       | `SaasGrantEvent`                                  | usado (`SaasAdminAction` exige assinatura)      |
| Interface                | `Card`, `Modal`, `Badge`, `CurrencyInput`         | usados                                          |

## 5. Arquitetura escolhida

- `Back_end/src/lib/saas-agreements/`: `rules.ts` (regras tipadas, puro),
  `identity.ts` (HMAC), `join.ts` (adesão), `discount.ts` (uma leitura para a
  prévia e para a cobrança), `admin.ts` (agência), `mail.ts`.
- `Back_end/src/saas-agreements/`: controller Nest, `requireMasterAdmin`.
- `Front_End/src/components/panel/saas/convenios/` e
  `Front_End/src/components/checkout/Convenio.tsx`.
- **Regras como lista em JSON** validada por Zod, em vez de colunas `requiredUf`
  e `trialDays`: colunas prenderiam todo convênio ao formato da OAB. Tipo
  inédito de regra exige código em um esquema, na leitura e no formulário.

## 6. Regras de negócio

- Os dias do convênio entram no lugar dos dias da política. Política desligada
  desliga também o convênio. Acima do teto da versão publicada: recusa, sem
  criar nada (a concessão é imutável).
- Sem convênio, o teste é o de sempre.
- Dado recusado não cria nada: a pessoa corrige ou segue com o teste padrão.
- Código digitado em "Assinar" dá só o desconto. Sem adesão aprovada, nunca há
  desconto.
- Duração em meses (24 = 24 mensais ou 2 anuais) ou vitalícia, enquanto o
  convênio durar. Período desligado não conta.
- Um desconto por cobrança: o cupom digitado vale primeiro; quando acaba, entra
  o convênio. Nunca somam.
- As condições ficam congeladas na adesão. Editar o convênio vale só para novas
  adesões. Pausar mantém quem já aderiu; encerrar é definitivo e corta o
  desconto na próxima cobrança.
- Rejeitar libera a OAB ou o CPF para outra adesão.

## 7. Dados e migrations

Duas migrations aditivas: `…_transition_guard_adjustments_bug_048` (função do
gatilho) e `…_partner_agreements_078` (`SaasPartnerAgreement`,
`SaasPartnerAgreementRedemption`, `SaasSignupDraft.agreementCode`). Índices
únicos parciais: convênio + OAB, convênio + CPF e organização + produto,
ignorando rejeitadas. `saas_promotion_immutable` não muda.

## 8. Segurança

- Painel: Master com 2FA. Adesão: sessão, titular da organização e origem
  conferida.
- OAB e CPF viram HMAC no servidor; não vão para log, trilha, URL nem resposta.
  O nome da pessoa é guardado para a conferência.
- Aprovar exige que o número digitado pelo Master confira com o HMAC.
- Tentativas: 10 por usuário e 30 por IP a cada 15 minutos. OAB repetida
  responde sem dizer de quem é.
- Concorrência: a adesão trava a linha do convênio; os índices são a segunda
  trava.
- Rotação: a conferência reconhece a chave atual e a anterior. Adesão mais
  antiga que isso deixa de ser reconhecida como repetida.

## 8.1 UX/UI e performance

Telas com carregando, vazio, erro e sucesso. Encerrar pede confirmação com o
número de clientes afetados. Listas limitadas a 200 linhas.

## 9. Etapas de entrega

| Etapa | Objetivo                                           |
| ----- | -------------------------------------------------- |
| 078.0 | Bug-048                                            |
| 078.1 | Tabelas, regras e HMAC                             |
| 078.2 | Dias do convênio no teste                          |
| 078.3 | Desconto na cotação, na cobrança e nas renovações  |
| 078.4 | API do painel e aba Convênios                      |
| 078.5 | Telas do cliente                                   |

## 10. Validação

Unitários das regras, da identidade, do formulário e das telas; integração em
`saas-agreements/agreements.integration.test.ts` (só no banco de teste).

## 11. Riscos e pontos em aberto

- Antes de divulgar um convênio: conferir se a versão publicada permite os dias
  dele. A aba avisa quando não permite.
- As migrations precisam ser aplicadas antes de publicar a imagem.

## 12. Andamento

| Data       | Etapa       | Entregue                    | PR | Observação                  |
| ---------- | ----------- | --------------------------- | -- | --------------------------- |
| 2026-12-26 | 078.0–078.5 | Código, testes e documentos | —  | Sem merge e sem publicação  |
