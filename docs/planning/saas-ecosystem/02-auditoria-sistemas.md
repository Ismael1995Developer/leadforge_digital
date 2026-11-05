# 02 — Auditoria dos sistemas

Investigação dirigida em 2026-11-04. Fonte da verdade quando documento e código divergem: o código deste repositório. Pastas vizinhas foram lidas só no nível de identidade, README e documentos de arquitetura. Não houve auditoria de implementação do LegisPro.

## LeadForge Digital — o que está de pé

Monólito modular TypeScript, PostgreSQL via Prisma, borda NestJS, painel Next.js, site Astro e gateway WhatsApp separado (`docs/architecture.md`). Regra de negócio em `Back_end/src/lib`. Todo dado operacional filtra `tenantId` e `space`.

### Identidade e acesso — EXISTENTE

- `Tenant` e `TenantMembership` (`Back_end/database/schema.prisma`).
- Papel de usuário em string: `admin` ou `colaborador`, mais Master fora do CRUD (`User.role`).
- Espaços fixos em `Back_end/src/lib/spaces/config.ts`, com flags de visibilidade (`showCrm`, `showFinance`, `showTickets`, e outras). Flag não autoriza.
- NextAuth, 2FA TOTP, chave de API só para agente de IA.
- Guards: `requireAuth`, `requireAdmin`, `requireMachineAuth`.

Limitação: o tenant efetivo da operação, e o dono dos Tickets, continuam `leadforge`. Espaço não é cliente SaaS.

### Comercial e CRM — EXISTENTE

| Peça | Onde | Limite observado |
| --- | --- | --- |
| Cliente, contato, negócio | `Client`, `CrmContact`, `Deal` | Cliente da agência, não tenant comprador do software |
| Pipeline configurável | `Pipeline`, `PipelineStage` | O plano antigo ainda fala em etapa hardcoded; o schema já tem pipeline |
| Proposta versionada e link público | `Proposal`, `ProposalVersion` | Aceite auditado; valor sai da versão aceita |
| Contrato, renovação, serviço contratado | `Contract`, `ContractedService` | Serviço da agência, não plano de software |
| Catálogo | `Service`, `Combo`, `SitePackage` | Pacote de site e combo; não há `Plan` de ecossistema |
| Cupom | `Coupon` | Percentual, por espaço; uso confirmado no orçamento público solar |
| Entitlement de add-on | `ClientFeatureEntitlement`, `ExternalAddon` | Liga contrato ou pacote de site a recurso externo; não é plano Free/Plus/Premium |
| Trilha | `CommercialFlowEvent` | Evento comercial, não trilha de assinatura de software |

### Atendimento e automação — EXISTENTE, com teto

- WhatsApp: gateway Baileys (`Back_end/gateway`) e canal Cloud API em `Back_end/src/lib/whatsapp`.
- Telegram: bot e conta por QR na Feature-010, em execução nesta branch. Sessão cifrada; produção do gateway da conta ainda depende de segredo, conforme o padrão de segurança.
- Automação: `Automation` dispara webhook (em geral n8n). Não há construtor visual gatilho → condição → ação. O `docs/PLANO-EVOLUCAO-SAAS.md` deixa isso na Fase 3, pendente.
- Templates: `MessageTemplate`.

### Dinheiro — EXISTENTE para fatura, ausente para assinatura de plano

- `Invoice` (receber/pagar, recorrência, linha comercial, token público `/cobranca/[token]`).
- `Payment` com `provider` default `mercadopago`, `externalId` único, status incluindo `refunded`.
- Gateway com interface própria em `Back_end/src/lib/pagamentos` (`idempotencyKey` na criação).
- Webhook do Mercado Pago com verificação de assinatura; reconciliação em `pagamentos/reconciliacao.ts` e cron `pagamentos-reconciliacao`.
- `BillingRun` / `BillingLine` fecham horas trabalhadas. Não são assinatura SaaS.
- Ciclo de vida em `Back_end/src/lib/ciclo-vida/types.ts`: teste padrão de 7 dias (`defaultTrialDays`), primeira cobrança em 3 dias, depois carência, somente leitura, suspenso e cancelado. O estado é derivado de fatos, não de arrastar o card no CRM.
- Provider Framework (`docs/architecture/provedores.md`): ligar ou suspender software de terceiro é efeito colateral. Erro do provider não altera fatura nem entitlement.

Não há models `Plan`, `Subscription`, `PlanLimit`, `UsageRecord` nem `TenantSettings` neste schema. O plano SaaS antigo lista esses models como preparação futura, não como tabelas criadas.

### Portal do cliente — EXISTENTE só por token

Páginas e APIs públicas por token: proposta, contrato, cobrança, chamados. Onboarding e documentos do cliente existem para a operação interna (`ClientDocument`, `OnboardingDocument`). Não há área logada "meus projetos / minhas aprovações" para o cliente externo.

### Segurança registrada — EXISTENTE como padrão e como lacuna

`cybersecurity/padrao-de-seguranca.md` (conferido no código em 2026-10-27 e complementos até 2026-10-30). Lacunas abertas que este ecossistema herda se nada for feito antes: SEC-001 a SEC-007 e SEC-009. SEC-008 resolvida. SEC-010 risco aceito em desenvolvimento. SEC-011: o dono confirmou backup na VPS; o repositório não documenta a rotina e, por decisão dele, o projeto não cria outra.

Webhook do gateway WhatsApp ainda compara segredo com `!==` (SEC-007). Rate limit de login é em memória (SEC-004).

## Repositórios jurídicos — identidade, não auditoria de código

Pastas irmãs em `Desktop/Skills/Projetos`, acessíveis nesta máquina:

| Pasta local | Remote observado | O que a documentação diz |
| --- | --- | --- |
| `erp-juridico` | `Ismael1995Developer/legispro-legacy` | Legado. README ainda descreve NestJS + Next separados (`apps/erp-backend`, `apps/erp-frontend`) e Postgres próprio. Branch local vista: `ci/deploy-pull-based-watchtower` |
| `legispro` | `Ismael1995Developer/legispro` | Produto SaaS jurídico em desenvolvimento. Next.js, Prisma, Postgres, tenant próprio. Estratégia em `legispro/docs/legispro/REPOSITORY_STRATEGY.md` |
| `website-juridico-karine` | `Ismael1995Developer/website-jur-dico-karine` | Site e painel em produção da operação piloto. Não é o SaaS |

`REPOSITORY_STRATEGY.md` (LegisPro) afirma: trabalho de produto novo acontece em `legispro`; `legispro-legacy` não recebe commit de produto; o site da Karine continua separado. Também aponta o billing de referência para uma pasta `personal-portfolio`. **DEPENDE DE AUDITORIA:** neste workspace o billing real está em `leadforge_digital/Back_end/src/lib/pagamentos`, não foi reaberto um terceiro repositório para confirmar essa frase.

`ARQUITETURA_LEGISPRO.md` descreve camadas Next.js → Zod → `src/lib` → Prisma, tenant resolvido à parte, e domínios nomeados (clientes, processos, CRM, agenda, financeiro, acordos, documentos). Status de cada domínio implementado: **DEPENDE DE AUDITORIA**.

`BILLING_MERCADO_PAGO.md` do LegisPro trata Mercado Pago como decisão daquele produto e propõe `TenantSubscription` com preapproval. Isso é decisão documentada lá, não decisão deste ecossistema. Este plano não a copia como escolha fechada: o pedido atual é comparar opções e custos antes de escolher o provedor da assinatura.

`FUNCIONALIDADES_FUTURAS.md` na pasta do legado lista IA de petição, resumo e risco como planejado. Não foi verificado se isso existe no `legispro` atual.

## Dependências reutilizáveis (sem assinatura nova)

| Necessidade do ecossistema | Reuso |
| --- | --- |
| Cobrança avulsa, Pix, boleto, cartão, webhook, reconciliação | `Back_end/src/lib/pagamentos` e `Payment` |
| Recorrência de fatura e bloqueio por inadimplência | `Invoice` + `ciclo-vida` + `billingBlocked` |
| Versão comercial que não muda depois do aceite | Padrão de `ProposalVersion` e snapshots |
| Cupom percentual com validade e limite de uso | `Coupon`, generalizado depois por produto |
| Efeito externo sem virar autoridade financeira | Provider Framework |
| Chamada entre sistemas | `requireMachineAuth` e segredo por rota |
| Link para o cliente sem conta | Tokens públicos já usados em proposta, contrato e cobrança |
| Catálogo exibido no site | `SitePackage` |

Nenhuma dessas peças é o catálogo multi-produto. Estendê-las exige plano de feature próprio. Criar um segundo gateway ao lado delas não se justifica.

## Limitações que mudam o desenho

1. Espaço interno não isola um cliente SaaS do outro.
2. Não existe plano versionado nem assinatura de software.
3. O teste vigente do pacote digital é de 7 dias e gera cobrança. O Free permanente e a promoção de 90 dias são outra política e não podem reescrever a antiga.
4. O ERP jurídico já tem história, banco e decisão de repositório próprios. Unir schema seria migração destrutiva de dois produtos.
5. A VPS e o backup não foram medidos nesta etapa. SEC-011 registra que backup existe por confirmação do dono, sem runbook neste repositório.

## Atualização da regra comercial

Na segunda passagem o proprietário definiu Free permanente mais 90 dias de benefícios adicionais, com volta automática ao Free, sem cobrança e sem exclusão. Isso substitui o desenho anterior em que os 90 dias terminavam em conta suspensa. O código continua sem `Plan` e sem esse estado. A mudança é só de documentação.
