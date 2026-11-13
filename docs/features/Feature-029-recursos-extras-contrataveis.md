# Feature-029 — Recursos extras contratáveis, com valores editáveis

| Campo        | Valor                                                                                         |
| ------------ | --------------------------------------------------------------------------------------------- |
| Status       | Implementada (029.1–029.5)                                                                    |
| Área         | Back_end / Front_End / database                                                               |
| Branch       | `feat/feature-029-recursos-extras`                                                            |
| Criado em    | 2026-11-12                                                                                    |
| Responsável  | dono (pedido) / Claude (execução)                                                             |
| Relacionados | Feature-022 (oferta comercial), Feature-028 (planos), Feature-027 (IA por tokens, sem plano) |

## 1. Objetivo

Além dos três planos, o Master define **recursos extras** (usuário adicional,
pacote de processos monitorados, armazenamento, assistente de IA, implantação
assistida) com **preço editável**, e o cliente assinante **contrata e cancela**
esses extras sozinho. Os valores deixam de ser fixos no código.

## 2. Escopo

- **Entra:** editor de extras na aba Planos (criar, editar preço/cota,
  desativar); contratação e cancelamento pelo cliente; cobrança junto da
  mensalidade; liberação da cota extra no módulo; testes de dinheiro
  (idempotência, valor do servidor).
- **Fica de fora:** assistente de IA (decisão do dono: **saldo de tokens**,
  é a Feature-027, não mensalidade fixa); cupom/desconto sobre extras.
- **Catálogo inicial (valores parametrizados pelo Master, nenhum fixo no
  código):** recorrentes — usuário extra, processos monitorados extra, GB
  extra de dados; cobrança única — implantação assistida e treinamento
  individual de 1 hora. Cobrança única não existe no motor recorrente: é a
  etapa 029.4, agora obrigatória.

## 3. Fluxo atual

- Já existe o conceito de **complemento** (`AddonOffer`:
  `Back_end/src/lib/saas-catalog/types.ts`, `stack: "grant" | "add"`,
  `moduleKey`, `metric`, `amount`, `packages`, `monthlyCents`,
  `yearlyCents`), validado em `publication.ts` (`parseAddons`).
- O cliente já pode agendar `addon_add` pelo motor de mudanças
  (`saas-billing/change-service.ts`, tabela `SaasSubscriptionAddon`) e o
  resolvedor soma a cota (`resolve.ts`, `applyAddons`).
- O que **falta**: o `offer-patch` só repassa `addons` intactos (nunca edita);
  a tela Planos não tem editor; o checkout do cliente (`FlowContratar`) não
  lista extras; o catálogo atual não tem os extras da tabela sugerida.

## 4. O que já existe e será reutilizado

| Necessidade            | Existente                                        | Decisão                                    |
| ---------------------- | ------------------------------------------------ | ------------------------------------------ |
| Modelo do extra        | `AddonOffer` + `parseAddons`                     | Usar (sem tabela nova)                     |
| Contratar/cancelar     | `addon_add` em `change-service`/`changes.ts`     | Usar; ampliar para cancelamento se faltar  |
| Cota extra             | `applyAddons` em `resolve.ts`                    | Usar                                       |
| Edição versionada      | `offer-patch.ts`, `offer-editing.ts`, rascunho   | Estender (`addons` no patch)               |
| Tela de edição         | `SaasPlanosView`, `patch.ts`                     | Estender com seção "Recursos extras"       |
| Vitrine/checkout       | `public-offer.ts`, `FlowContratar`               | Estender para listar extras                |

Nenhuma tabela, dependência ou helper novo é previsto.

## 5. Arquitetura escolhida

Extras ficam no **snapshot da oferta** (`pricing.addons`), como já é: editar
= nova versão da oferta (preço congelado por versão, quem já contratou não
muda). Backend calcula tudo; a tela só envia intenção. Alternativa descartada:
tabela própria de extras (duplicaria versionamento e snapshot).

## 6. Regras de negócio

- Preço vem do snapshot da versão do cliente, nunca da tela.
- Extra só se contrata sobre pacote pago listado em `packages` do extra.
- Extra de cota (`add`) soma na métrica; extra de módulo (`grant`) liga o
  módulo avulso.
- Contratar e cancelar são idempotentes (chave de requisição) e valem a
  partir do próximo período, como `addon_add` hoje.

## 7. Dados e migrations

Sem migration prevista (snapshot JSON + `SaasSubscriptionAddon` existentes).
Se o cancelamento exigir estado novo, migration aditiva em etapa própria.

## 8. Segurança

Guard Master para editar; titular da organização para contratar (escopo da
organização como em `addon_add`); valor sempre do servidor; transação e
idempotência no aceite; nada de dado pessoal em log.

## 8.1 UX/UI e performance

Seção "Recursos extras" no cartão de planos (lista, preço mensal/anual,
quais planos aceitam, ligar/desligar); no checkout, lista de extras com
resumo de valor e confirmação. Estados: carregando, vazio, erro, sucesso.
Validar no navegador.

## 9. Etapas de entrega

| Etapa | Objetivo                                                           | Risco |
| ----- | ------------------------------------------------------------------ | ----- |
| 029.1 | Patch/rascunho aceitam criar e editar extras (backend + testes)    | Baixo |
| 029.2 | Editor "Recursos extras" na aba Planos                             | Baixo |
| 029.3 | Cliente contrata/cancela extras (checkout + motor de mudanças)     | Alto (dinheiro) |
| 029.4 | Cobrança única (implantação assistida, treinamento de 1 h)         | Médio |

## 10. Validação

Unitários do patch e do resolvedor; integração de contratar/cancelar com
repetição e corrida; `make check` antes do PR; conferência no navegador.

## 11. Riscos e pontos em aberto

Decididos pelo dono em 2026-11-12:

1. Catálogo: usuário extra, processos monitorados extra, GB extra,
   treinamento individual de 1 h e implantação assistida; valores
   parametrizados (a tabela enviada é só sugestão).
2. Assistente de IA = saldo de tokens (Feature-027), fora desta feature.
3. Implantação assistida entra (029.4, cobrança única).
4. O cliente cancela o extra **a qualquer momento**, mas a tela abre um
   pop-up de aviso antes: o que se perde (ex.: usuários excedentes perdem o
   acesso; dados acima da cota ficam só para leitura/exportação, nunca
   apagados em silêncio). Texto do aviso depende do tipo de extra.

Em aberto: efeito financeiro do cancelamento no meio do período (sem
estorno proporcional por padrão; a confirmar).

## 12. Andamento

| Data       | Etapa | Entregue      | PR | Observação                 |
| ---------- | ----- | ------------- | -- | -------------------------- |
| 2026-11-12 | —     | Plano escrito | —  | Aguardando aprovação do dono |
| 2026-11-12 | —     | Decisões do dono incorporadas; plano aprovado | — | Início da 029.1 |
| 2026-11-12 | 029.1 e 029.2 | Patch da oferta cria/edita/remove extras (`addons`, extra de módulo só copia módulo existente; versão aprovada exige nova versão aprovada); rascunho expõe `addons`; seção "Recursos extras" na aba Planos (nome, o que soma, quantidade, planos, valor mensal/anual, remover) no mesmo "Revisar alterações" | — | Testes: patch, Zod, montagem do patch e componente. Navegador ainda não conferido |
| 2026-11-12 | 029.3 | Extra ganha `label` (nome ao cliente); oferta pública lista `addons`; checkout do Flow ganha "Recursos extras" (`FlowExtras`): contratar com cotação do servidor, hash e aceite; cancelar com pop-up de aviso (o que passa da cota fica só leitura/exportação, usuários além do limite perdem o acesso; nada é apagado). Usa as rotas que já existiam (`alteracoes/cotacao`, `alteracoes`) | — | Texto do aviso fala em perda de acesso, não em apagar dado, porque o sistema não apaga em silêncio. Legispro (app próprio) ainda sem tela de extras; 029.4 (cobrança única) pendente |

## 13. Plano detalhado da 029.4 — cobrança única (revisado após auditoria)

**Por que não usar a cobrança da assinatura:** `SaasCharge` pertence a uma
assinatura e a um período (`@@unique([subscriptionId, periodStart])`) e o
provedor SaaS do Mercado Pago é de **assinatura** (`/preapproval`). Serviço
avulso não tem período nem ciclo.

**O que já existe e será reaproveitado (sem tabela de pagamento nova):** o
checkout avulso da LeadForge — gateway Mercado Pago da API Orders com **Pix e
cartão** (`Back_end/src/lib/pagamentos/mercadopago.ts`), tabela `Payment`,
`POST /api/pagamentos/criar`, webhook `/api/pagamentos/webhook`, conciliação
(`reconciliacao.ts`, `applyGatewayResult`) e o componente `CheckoutBrick`
(Payment Brick). O precedente é o pacote do site
(`lib/sitePackages/checkout.ts`): referência com prefixo próprio, portão que
recalcula o valor no servidor e baixa idempotente no webhook.

**Peças novas:**

- Catálogo: extra do tipo `service` (cobrança única, sem métrica nem módulo);
  `monthlyCents` guarda o **valor único** desse tipo. Editor e oferta pública
  mostram "pagamento único".
- Tabela `SaasServiceOrder` (organização, produto, versão da oferta,
  `serviceKey`, nome e valor congelados, status `open|paid|cancelled`,
  `idempotencyKey` único, `paymentId`, `paidAt`). Só o pedido; o pagamento é o
  `Payment` existente.
- Referência `saassvc:<orderId>`; portão `checkSaasServiceCheckoutGate` em
  `/api/pagamentos/criar` usa o valor do pedido (nunca o do navegador), tenant
  `leadforge`, espaço `marketing`.
- Baixa `settleSaasServiceOrderFromApprovedPayment` em `applyGatewayResult` e
  na conciliação: marca o pedido como pago uma única vez (update condicional
  `status = open`), confere valor, grava a trilha e avisa a equipe (e-mail
  best-effort).
- Rotas do cliente: `POST /api/saas/servicos` (cria ou devolve o pedido
  aberto; `Idempotency-Key`, CSRF, sessão, titular) e
  `GET /api/saas/servicos` (pedidos da organização).
- Tela: no Flow, seção "Serviços" (Contratar → pedido → página de pagamento
  com o `CheckoutBrick`, Pix e cartão).

| Etapa   | Entrega                                                          | Risco           |
| ------- | ---------------------------------------------------------------- | --------------- |
| 029.4.1 | Tipo `service` no catálogo (parse, patch, editor, oferta pública) | Baixo           |
| 029.4.2 | Migration `SaasServiceOrder` + criar/listar pedido (idempotente) | Médio           |
| 029.4.3 | Portão no `/pagamentos/criar` + baixa no webhook/conciliação     | Alto (dinheiro) |
| 029.4.4 | Seção "Serviços" no Flow + página de pagamento                   | Médio           |

**Em aberto:** a credencial local do Mercado Pago é de teste; o Pix real só se
valida no servidor com a conta do dono.

## 14. 029.5 — extras dentro do Legispro (depois da 029.4 e da 030)

O cliente contrata e cancela extras e serviços no app do Legispro. O Legispro
não tem cobrança própria: a tela chama a plataforma (`x-platform-secret`, como
a ponte de módulos) para cotar e pedir; a liberação volta pela ponte de
entitlements que já existe.
| 2026-11-13 | 029.4 | Serviços de cobrança única: `pricing.services` (catálogo, patch, editor "Serviços (pagamento único)", oferta pública); tabela `SaasServiceOrder` (migration `20261124120000`, índice parcial de um pedido aberto); `createServiceOrder` idempotente; portão `saassvc:` no `/api/pagamentos/criar` com valor do pedido; baixa única em `applyGatewayResult` e na conciliação, valor divergente não baixa; `CheckoutAvulso` extraído (pacote do site e serviço); seção "Serviços" no Flow e página `/flow/servico/[id]` | — | Testes: integração do pedido/portão/baixa (8), suítes de pagamento (48), componentes. Aviso por e-mail à equipe não incluído: a baixa grava `SaasBillingEvent` (`service_order_paid`) |
| 2026-11-13 | 029.5 | Legispro (PR legispro#15): cartão "Plano, extras e serviços" em Configurações (`LEADFORGE_PLANO_URL`). LeadForge: `/conta/plano?produto=erp_juridico` com a mesma tela de contratação, agora por produto (`FlowContratar product`), volta do Mercado Pago por produto, login com destino `next` de lista fechada (`/conta/`, `/flow`) | — | A cobrança segue na LeadForge; o titular entra com a mesma conta do cadastro |
