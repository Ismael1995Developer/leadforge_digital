# Feature-022 — Lançamento da Gestão SaaS: Mercado Pago recorrente, oferta comercial e fechamento

| Campo        | Valor                                                                                                   |
| ------------ | ------------------------------------------------------------------------------------------------------- |
| Status       | Implementada (2026-11-12), aguardando commit, PR e revisão jurídica. Sem push ainda (decisão do proprietário)                                                           |
| Área         | Back_end + Front_End + WebSite / database: migrations aditivas                                          |
| Branch       | `feat/feature-022-lancamento-saas-mercadopago` (criada de `00b0071c`, `fix/ci-testes-021`)              |
| Criado em    | 2026-11-12                                                                                              |
| Responsável  | proprietário (pedido) / Opus (plano, pagamento, revisão) / Sonnet (telas e testes de rotina)            |
| Relacionados | Feature-015 (015.7 a 015.10), 017 (D36), 019, 020, 021; `docs/planning/saas-ecosystem/11-decisoes-pendentes.md` |

## 1. Objetivo

Deixar a Gestão SaaS pronta para lançar: o Master edita e publica preços e
limites com versão, histórico e confirmação; site, Flow e checkout leem a
mesma oferta publicada; a assinatura paga é cobrada pelo Mercado Pago de forma
recorrente, confirmada só pelo servidor, conciliada, estornável sob controle e
relatada à parte do financeiro da agência. Tudo em ambiente de teste do
Mercado Pago, sem cobrança real, sem deploy e sem ligar flag em produção.

## 2. Escopo

- **Entra:** decisões do proprietário registradas; correção do chat da 021.7;
  oferta comercial (rascunho, comparação, publicação com vigência, histórico);
  fonte pública única da oferta; adaptador Mercado Pago de assinaturas
  (preapproval); webhook HTTP; conciliação e chargeback; estorno com aprovação
  do Master; relatórios SaaS reais; checkout no `/flow`; homologação
  (navegador, CSV, segurança, `enforce`); checklist de ativação.
- **Fica de fora:** modo `live` (015.10, PR próprio, depois desta); NFS-e
  automática (D5); prorrata (D21); Pix recorrente (o produto de assinaturas do
  Mercado Pago no Brasil é por cartão); pagamento real de comissão de
  afiliado; ERP, estoque, PDV; deploy, VPS e banco de produção; backup;
  migrations no `leadforge_dev` (ver seção 7).

## 3. Fluxo atual (auditado em 2026-11-12, commit `00b0071c`)

| Capacidade | Estado | Evidência |
| --- | --- | --- |
| Máquina de estados, períodos, régua, direitos | IMPLEMENTADO | `lib/saas-billing/{state-machine,periods,standing}.ts` (015.2) |
| Contrato de provedor | IMPLEMENTADO, só cobrança avulsa | `provider/types.ts:72-81` (`createCharge`, `getCharge`, `cancelCharge`, `verifyWebhook`); sem assinatura, sem `refund` |
| Provedor | SÓ FALSO | `provider/registry.ts:12-21`; `mode.ts:16-23` aceita só `off`/`simulated` e força `off` em produção |
| Receptor de webhook SaaS | FUNÇÃO, SEM ROTA HTTP | `lib/saas-billing/webhook.ts` (015.3) |
| Job de assinaturas e conciliação | EXISTE, FORA DO AGENDADOR | `agendador/jobs.ts:45-52` só tem `saas-crm`, `saas-suporte`, `saas-risco`, `saas-indicacao` |
| Mercado Pago da agência | IMPLEMENTADO (Orders, avulso) | `lib/pagamentos/mercadopago.ts:279` (`mercadoPagoGateway`), `:480` (`verifyMercadoPagoWebhook`) |
| Estorno e chargeback | NA MÁQUINA, SEM EXECUÇÃO | eventos `REFUND_CONFIRMED`, `CHARGEBACK`; nada chama o provedor |
| Edição de preço e limites | IMPLEMENTADO, `internal_test` | `offer-editing.ts`, `offer-patch.ts`, `POST ofertas/:productKey/versoes` (019.3); publica na hora |
| Preço `approved` | TRAVADO | `publication.ts:49` aceita o estágio, mas liberação e edição recusam (invariante 8 da 015.6) |
| Rascunho, comparação, vigência, histórico de versões | AUSENTE | o controller (`saas-catalog.controller.ts:88-237`) não tem rota de histórico nem de rascunho |
| Preço no site | OUTRA FONTE | `/leadforge-flow` não mostra preço; `/crm-whatsapp-ia` usa `SitePackage` da agência (`CrmWhatsappIaBody.tsx:157`) |
| Preço e checkout no `/flow` | AUSENTE | 015.4 é só API (`api/saas/assinaturas/*`, 404 com cobrança `off`) |
| Relatório SaaS | SIMULADO | aba Financeiro (020.3) com selo "Simulado" |
| `enforce` | PRONTO, DESLIGADO | `saas-quota/mode.ts:16-21`; homologado em ambiente isolado na 017 |
| Chat 021.7 | DEFEITO PROVÁVEL | `saas-chat/repository.ts:75`: cursor `createdAt > after` perde mensagem gravada no mesmo milissegundo ou que comita depois de outra mais nova |
| Modelo CSV | DÚVIDA ABERTA | `acessos/import/template` sai como JSON com Nest em `tsx` no Windows (Feature-017, linha 1651); produção não conferida |
| Migrations 019–021 no `leadforge_dev` | NÃO APLICADAS | 9 migrations de `20261115120000` a `20261118170000` só no `leadforge_test` |

## 4. O que já existe e será reutilizado

| Necessidade | Existente | Decisão |
| --- | --- | --- |
| Estados, régua, direitos, locks | `lib/saas-billing` (015.1–015.6.3) | Usar sem mudar a máquina; o adaptador só produz eventos que ela já entende |
| Contrato do provedor | `SaasBillingProvider` | **Estender** com operações de assinatura e `refund`; o falso ganha as mesmas operações para os testes |
| Assinatura do webhook MP | `verifyMercadoPagoWebhook` (`pagamentos/mercadopago.ts:480`) | Reusar a verificação `x-signature` (`ts`/`v1`, HMAC, `timingSafeEqual`) |
| Inbox e dedupe de webhook | `SaasWebhookEvent`, `SaasReconciliationItem` (015.3) | Usar |
| Limite de requisições | `rate-limit-store.ts` | Usar na rota pública |
| Agendador | `agendador/jobs.ts` | Estender com `saas-assinaturas` e `saas-conciliacao` (com trava de modo) |
| Versão, liberação, transição | `SaasOfferVersion`, `SaasOfferRelease`, `SaasVersionTransition` | Usar: publicar continua sendo criar versão imutável |
| Edição de oferta | `offer-patch.ts`, `offer-editing.ts`, aba Planos (019.3) | Estender: rascunho, diff, vigência, estágio `approved` |
| Cotação e aceite | `quote.ts`, `self-service.ts`, `request-guard.ts` (015.4) | Usar no checkout |
| Métricas | `lib/saas-metrics` (020.2) | Estender com cobranças reais, estornos e chargebacks |
| Telas | `PanelPage`, `Card`, `Badge`, `Button`, `DataTable`, `Modal`, `TabBar`, `CurrencyField`, `FlowShell` | Usar |
| Trilha | `SaasBillingEvent`, `SaasAdminAction`, `logCommercialEvent` | Usar |
| Cobrança da agência (`Invoice`, `Payment`, `mercadoPagoGateway`) | agência | **Não serve** (D18): só a verificação de assinatura é compartilhada |

## 5. Arquitetura escolhida

- **Assinatura no Mercado Pago:** `preapproval` sem plano, criado com status
  `pending`; o titular autoriza o cartão na página do Mercado Pago
  (`init_point`). O LeadForge nunca recebe dado de cartão. Cada débito chega
  como `authorized_payment` e é casado com a `SaasCharge` do período pela
  assinatura e pela janela de datas.
- **Valor:** a `SaasCharge` do próximo período é emitida pelo servidor (preço da
  versão congelada, complementos, mudança agendada). Antes do débito, o
  adaptador ajusta `auto_recurring.transaction_amount` do preapproval só
  quando o valor muda **e** a regra D29 permite. Nunca para cima sem
  consentimento registrado.
- **Fonte de verdade:** webhook e retorno do navegador só disparam releitura
  (`GET /preapproval/{id}`, `GET /authorized_payments/{id}`, `GET
  /v1/payments/{id}`); o estado aplicado vem da releitura, com valor e moeda
  conferidos.
- **Modo:** `SAAS_BILLING_MODE = off | simulated | sandbox`. `sandbox` exige
  credencial própria (`SAAS_MERCADOPAGO_ACCESS_TOKEN`, separada da agência) e
  confirma, na partida, que o token é de **usuário de teste** (`GET /users/me`);
  se não for, fica `off` e registra o motivo. Produção continua sempre `off`.
  `live` não existe neste PR.
- **Peças novas:** `lib/saas-billing/provider/mercadopago.ts` (adaptador),
  `lib/saas-billing/refunds.ts` (estorno), `lib/saas-billing/reconcile-job.ts`
  (se o job atual não cobrir a assinatura externa), `src/saas-billing/`
  (controller Nest do webhook), `lib/saas-catalog/offer-drafts.ts`
  (rascunho e comparação), `lib/saas-catalog/public-offer.ts` (leitura
  pública). Cada uma porque o equivalente não existe (seção 3).
- **Alternativas descartadas:** cobrar cada período por Orders (como a agência):
  não é recorrência, o titular paga à mão todo mês. Cartão salvo cobrado pelo
  servidor: exige guardar referência de cartão e CVV, mais risco PCI. Plano
  (`preapproval_plan`) por pacote: preço fixo por plano não acompanha
  complementos nem versão congelada.

## 6. Regras de negócio e decisões

### Decisões expressamente escolhidas pelo proprietário (2026-11-12)

| # | Decisão |
| --- | --- |
| D3 | Mercado Pago é o provedor. |
| D4 | Estorno solicitado e aprovado manualmente pelo Master, executado no Mercado Pago e confirmado pela releitura. Mantida a política de 7 dias no primeiro pagamento. |
| D5 | NFS-e automática adiada; emissão fiscal externa documentada como obrigatória quando aplicável. |
| D6 | Preços e limites administrados pelo Master na Gestão SaaS, publicados de forma dinâmica e igual no site, Flow e checkout. |
| D21 | Mudança de plano vale no próximo período, sem prorrata. |
| D28 | A versão da oferta aceita na contratação fica congelada. |
| D29 | Preço de assinatura existente nunca muda em silêncio; exige comunicação, consentimento quando aplicável e evidência. |
| D30 | Promoção contratada cumpre a duração e as condições originais. |
| D31 | Complemento incompatível é impedido, sem excluir dado. |
| D36 | `enforce` preparado; ativação só depois da homologação sem regressão. |

### Políticas P-1 a P-6 (confirmadas pelo proprietário em 2026-11-12; P-1, P-2 e P-6 ainda com revisão jurídica antes do `live`)

| # | Proposta | Por quê |
| --- | --- | --- |
| P-1 (D4) | Dentro de 7 dias do **primeiro** pagamento, o estorno é integral e o Master só executa: não pode negar pedido válido. Fora disso, exceção manual com motivo. | Para consumidor (pessoa física ou empresa destinatária final), o direito de arrependimento do CDC, art. 49, e o Decreto 7.962/2013 não dependem de aprovação. Texto final com advogado. |
| P-2 (D29) | Aumento para quem já assina só com **novo aceite** do titular; sem aceite, a assinatura segue na versão congelada. Redução pode ser aplicada com aviso. | Variação unilateral de preço é cláusula abusiva (CDC, art. 51, X); o aceite gera evidência. A 015.6.2 já tem proposta com consentimento. |
| P-3 (D28) | Grandfathering sem prazo: versão nova só para quem contrata depois ou aceita a migração. | Recomendação da 015.6. |
| P-4 (chargeback) | Chargeback suspende (já é a máquina) e abre pendência para o Master; nada reativa sozinho. | Mantém a 015.2. |
| P-5 (vigência) | Versão publicada com data futura só vira padrão do cadastro e do site na data; até lá o site mostra a vigente. | Evita preço "de amanhã" exibido hoje. |
| P-6 (D5) | Até a NFS-e, o Master emite a nota fora do sistema; a tela de cobrança paga mostra "nota fiscal pendente" com o dado necessário. | Não emitir nada automaticamente. |

### Regras que continuam

Preço, total, desconto e status calculados no servidor (`quote.ts`); o
navegador envia só pacote, ciclo e aceite. D25 (promoção acaba só com
pagamento confirmado), D26 (complementos no período principal), D27 (datas em
America/Sao_Paulo). Estorno de período antigo vira histórico e pendência.
Atraso SaaS nunca toca `Client.billingBlocked`.

## 7. Dados e migrations

Migrations aditivas com `down.sql`, aplicadas **só** em banco descartável e no
`leadforge_test`:

1. `SaasSubscription.externalSubscriptionId` (nulo, único) e
   `SaasPaymentAttempt` com o id do `authorized_payment`/pagamento, se o modelo
   atual não comportar (conferir antes de criar).
2. `SaasRefundRequest`: cobrança, valor em centavos, motivo, quem pediu, quem
   aprovou, estado (`requested`, `approved`, `executing`, `confirmed`,
   `failed`, `denied`), chave de idempotência, id do estorno no provedor. Um
   pedido vivo por cobrança.
3. `SaasOfferDraft`: produto, versão base, patch, autor, vigência pretendida;
   rascunho editável, soft delete. `SaasOfferVersion` ganha `effectiveFrom`
   (nulo = imediato) se o snapshot não comportar.

Nenhuma migration altera `Invoice`, `Payment` ou dado gravado; snapshots e
versões continuam imutáveis.

**`leadforge_dev`:** fica como está. Ele tem dado valioso, as 9 migrations das
019–021 mais as desta feature continuam pendentes nele, e esta execução não
cria backup. Aplicar depois exige o roteiro com `pg_dump` e `migrate deploy`
pelo dono. O estado será conferido só com `prisma migrate status` (leitura).

## 8. Segurança

Percorrer `cybersecurity/padrao-de-seguranca.md` (webhook, segredo, dinheiro,
rota pública, permissão) na 022.4, 022.5 e 022.7, com `arquivo:linha`.

- Guard: gestão `requireMasterAdmin` + 2FA; titular com e-mail verificado e 2FA
  (015.4); webhook público consciente, com limite por IP e assinatura
  obrigatória (fail-closed sem segredo).
- Segredo: `SAAS_MERCADOPAGO_ACCESS_TOKEN` e `SAAS_MERCADOPAGO_WEBHOOK_SECRET`
  só em env; nunca em log, erro, teste ou relatório.
- Webhook: `x-signature` com janela de ±5 min, dedupe por `eventId`
  (`SaasWebhookEvent`), releitura no provedor, payload cru nunca gravado
  (só digest).
- Idempotência e transação: lock `saas-sub:<id>` (ordem da 015.6, invariante
  7); estorno com chave e um pedido vivo por cobrança; releitura antes de
  confirmar.
- Tenant: tabelas `Saas*` sem `tenantId` (D18); organização sempre da sessão;
  teste A × B e IDOR em toda rota do `/flow`.
- Lacunas `SEC-NNN` encontradas são relatadas, não corrigidas em silêncio.

## 8.1 UX/UI e performance

- Gestão › Planos: rascunho, comparação lado a lado (antes → depois),
  vigência, histórico de versões, confirmação que nomeia o produto e mostra
  "vale a partir de…" e quantas assinaturas ficam na versão antiga.
- Gestão › Financeiro: cobranças, estornos (pedir, aprovar, negar),
  chargebacks e pendências; selo "Simulado"/"Teste" conforme o modo.
- `/flow/planos`: oferta publicada, cotação, aceite, ida ao Mercado Pago,
  página de retorno que **consulta o servidor** (nunca confia na URL),
  assinatura atual, cancelar com confirmação.
- Site `/leadforge-flow`: seção de planos lendo a oferta publicada; sem preço
  publicado, a seção some (não mostra valor inventado).
- Quatro estados em tudo, 360 e 1280 px, teclado, contraste AA.

## 9. Etapas de entrega

| Etapa | Objetivo | Arquivos prováveis | Risco | Critério de aceite |
| --- | --- | --- | --- | --- |
| 022.0 | Registrar decisões, corrigir estados desatualizados (015, 019, 020, 021, índice) | `11-decisoes-pendentes.md`, planos, `README.md` | Baixo | decisões e propostas separadas |
| 022.1 | Bug do chat 021.7 (`Bug-NNN`): teste que reproduz e cursor com sobreposição + dedupe por id | `lib/saas-chat/repository.ts`, `ChatBox` | Médio | teste vermelho antes, verde depois; sem migration |
| 022.2 | Oferta comercial: rascunho, comparação, vigência, histórico, estágio `approved` com confirmação | `lib/saas-catalog/*`, controller, aba Planos | Alto | assinatura existente intacta; 403 para não-Master |
| 022.3 | Fonte pública única: site, `/flow` e cotação leem a mesma oferta | `public-offer.ts`, WebSite, `quote.ts` | Médio | mesmo preço nas três pontas num teste de contrato |
| 022.4 | Adaptador Mercado Pago (criar, consultar, cancelar, ajustar valor, ler pagamento, estornar) e modo `sandbox` | `provider/{types,mercadopago,fake,registry}.ts`, `mode.ts` | Crítico | testes com HTTP simulado; um ciclo real no sandbox com usuários de teste |
| 022.5 | Webhook HTTP autenticado e idempotente | `src/saas-billing/*`, `webhook.ts` | Crítico | replay, assinatura inválida, `ts` velho, corrida: sem efeito duplo |
| 022.6 | Jobs de assinatura e conciliação no agendador; chargeback | `agendador/jobs.ts`, `payments.ts` | Alto | job atrasado não estende acesso; divergência vira pendência |
| 022.7 | Estorno D4 com aprovação do Master e confirmação | `refunds.ts`, controller, aba Financeiro | Crítico | duplo clique e replay sem estorno duplo; trilha com autor |
| 022.8 | Checkout no `/flow` | `app/(flow)/flow/planos/*` | Alto | retorno do navegador não ativa nada sozinho |
| 022.9 | Relatórios SaaS reais, separados da agência | `lib/saas-metrics`, aba Financeiro | Médio | nenhum leitor de `Invoice` muda |
| 022.10 | Homologação: navegador (Master, titular, membro; 360/1280), CSV, matriz de segurança, sombra do `enforce`, checklist de ativação, `make check` | docs, Playwright | — | parecer APTO ou BLOQUEADO com evidência |

Uma branch, commits `Feature-022.x` locais só com autorização, um PR no fim.

## 10. Validação

Testes focados por etapa (Vitest; integração no `leadforge_test` com o
`.env.prospect.test.local`; concorrência com `connection_limit=3`). Mercado
Pago só com credencial de teste e usuários de teste, nunca cartão real; o
teste automatizado não chama o Mercado Pago (HTTP simulado); a chamada real ao
sandbox é manual e registrada. Navegador ao fim. Um `make check` completo
antes do PR (`NODE_OPTIONS=6144`, dev parado).

## 11. Riscos e pontos em aberto

- **Credencial de teste:** a credencial do `.env.local` precisa ser de usuário
  de teste vendedor; para assinar no sandbox é preciso um usuário de teste
  comprador (criação pelo Mercado Pago, ação externa a confirmar).
- **E-mail do pagador:** o preapproval exige `payer_email`; no sandbox ele
  precisa ser o do usuário de teste comprador.
- **Datas do débito:** o Mercado Pago tenta de novo um débito recusado por
  alguns dias; a régua D+1 a D+6 precisa conviver com isso sem marcar atraso
  falso (conferir na 022.6).
- **URL do webhook:** exige endereço público; localmente o teste é por
  chamada assinada simulada. Configuração no painel do Mercado Pago fica com
  o dono.
- **Tamanho:** é o maior incremento do SaaS até aqui. Se uma etapa crítica
  (022.4, 022.5, 022.7) não fechar com evidência, o parecer é BLOQUEADO e as
  demais não escondem isso.
- **Jurídico:** P-1, P-2 e P-6 precisam de revisão de advogado antes do
  `live`.

## 12. Andamento

| Data | Etapa | Entregue | PR | Observação |
| ---- | ----- | -------- | -- | ---------- |
| 2026-11-12 | Plano | Auditoria do código em `00b0071c`, plano e decisões | — | Sem código. Aguarda aprovação |
| 2026-11-12 | 022.0 | Decisões D3–D6, D21, D28–D31 e P-1 a P-6 registradas em `11-decisoes-pendentes.md`; estados das Features 019–021 e do índice corrigidos | — | Só documentação |
| 2026-11-12 | 022.1 | `Bug-025` (chat da 021.7): causa raiz = `createdAt` é o início da transação e o cursor era `>`; teste que reproduzia (vermelho) e correção com janela de 30 s (`CURSOR_OVERLAP_MS`); 6/6 verdes | — | Sem migration. Sem `make check` por decisão do proprietário até o fim da feature |
| 2026-11-12 | 022.2 | Migration `20261119120000_saas_commercial_offer` (+ `down.sql`; só `leadforge_test`, diff vazio): `SaasOfferDraft`, `SaasOfferRelease.effectiveFrom` e gatilho que passa a aceitar liberar preço `approved`. `offer-patch` ganha etapa (`approved` exige Plus e Premium; aprovada só gera aprovada), `offer-drafts.ts` (rascunho, comparação com quem fica na versão antiga, publicar, histórico), liberação com confirmação comercial e vigência (retirar prevalece), rotas Nest `rascunho` (GET/PUT/DELETE/`publicar`) e `versoes` (GET). Aba Planos: tipo do preço, "Salvar como rascunho", comparação, histórico, confirmação; cartão do cadastro com confirmação e vigência. 14 testes novos de contrato/unitário + 8 de componente | — | Invariante 8 da 015.6 ("sem liberar preço aprovado") foi revogada por D6. Versão antiga e quem assina nunca mudam (testado). Não visto no navegador |
| 2026-11-12 | 022.3 | `lib/saas-catalog/public-offer.ts` (`getPublicOffer`: versão do `signup_default` vigente, só com preço comercial; sem id/snapshot/métrica interna); seção "Planos e valores" no site (`FlowPlanosPreco`) pelas duas rotas (Astro SSR e Next com `revalidate`); sem oferta, o texto atual continua. Testes: mapeador (3) e contrato (vigência futura só aparece na data) | — | Cotação de quem contrata usa a versão congelada no vínculo (D28). O `/flow` consome a mesma função na 022.8. Sem JSON-LD de preço (futuro) |
| 2026-11-12 | 022.4 | Modo `sandbox` (só com `SAAS_MERCADOPAGO_ACCESS_TOKEN` próprio do SaaS; produção continua `off`; `live` não existe). Adaptador `provider/mercadopago.ts` para assinatura sem plano (`/preapproval`, `init_point`, débitos em `/authorized_payments`, pagamento em `/v1/payments`): criar, reaproveitar a assinatura nos períodos seguintes e alinhar o valor, ler estado, cancelar, estornar; só abre com conta de USUÁRIO DE TESTE (`/users/me`); erro sem corpo, token ou e-mail. Contrato do provedor estendido (recorrência, `checkoutUrl`, `subscriptionRef`, `paymentRef`, `resolveAttemptExternalId`, `refund`, `cancelSubscription`). Migration `20261120120000_saas_external_subscription` (vínculo gravado uma vez, imutável no banco). `startPayment`/`reconcileAttempts` montam a entrada recorrente e devolvem o link de autorização. 29 testes do adaptador contra HTTP simulado | — | Só `leadforge_test`. Não houve chamada real ao Mercado Pago |
| 2026-11-12 | 022.5 | Rota pública consciente `POST /api/saas/webhooks/mercadopago` (404 fora de `sandbox`; assinatura `x-signature` HMAC com `timingSafeEqual`, janela de ±5 min, 401 sem dizer o motivo, limite por IP, corpo ≤ 16 KB, só digest gravado). O processador traduz o evento para a cobrança local por releitura (`resolveAttemptExternalId`) e vale o estado relido; repetição ignorada | — | Rota Next porque a assinatura exige o corpo cru. Configurar a URL no painel do Mercado Pago é do dono. Rota legada Next `/leadforge-flow` segue estática (a trava de arquitetura proíbe banco em página Next); o site de produção (Astro) mostra os valores |
| 2026-11-12 | 022.6 | Rotas de cron `saas-assinaturas` (régua, 60 min) e `saas-conciliacao` (eventos pendentes + releitura de tentativas abertas/aprovadas, 30 min), registradas em `agendador/jobs.ts` e na lista do contrato de cron; inertes com a cobrança desligada | — | Estorno e chargeback sem webhook entram pela releitura periódica |
| 2026-11-12 | 022.7 (backend) | Migration `20261121120000_saas_refund_requests` (`SaasRefundRequest`: um pedido vivo por cobrança, transições e imutabilidade no banco). `refunds.ts`: pedir (titular ou Master; janela de 7 dias do 1º pagamento integral, P-1), decidir (Master humano com 2FA; não nega dentro da janela), executar (provedor + releitura + livro pelo mesmo `applyProviderState`; chave estável; falha deixa `failed` e a repetição conclui; estorno integral cancela a assinatura no provedor). Rotas Nest `api/painel/saas/reembolsos` (GET, POST, `:id/decidir`, `:id/executar`) e Next `POST /api/saas/assinaturas/estorno` (titular, organização da sessão). Fake ganhou `refund`. 6 testes de integração do estorno + 7 do ciclo | — | Tela em seguida |
| 2026-11-12 | 022.7 (tela) | Seção "Cobranças reais e estornos" na aba Financeiro (`SaasCobrancasSection`): totais do provedor, pedidos de estorno com aprovar/negar/executar (confirmação que nomeia organização e valor; "Negar" não existe dentro dos 7 dias), selo "Teste (sandbox)", aviso de nota fiscal externa (D5). 5 testes de componente | — | Não visto no navegador |
| 2026-11-12 | 022.8 | Checkout no `/flow/plano` (`FlowContratar`): oferta da versão congelada da organização (`getOrganizationOffer`, mesmo mapeador do site), cotação com hash e aceite, `POST /api/saas/assinaturas/pagamento` (devolve só link do domínio do Mercado Pago em https), página de retorno que chama `POST …/pagamento/atualizar` (releitura no servidor; a URL nunca ativa nada), "Pedir estorno" do titular. Cobrança desligada mantém o aviso antigo. 4 testes de componente | — | Não visto no navegador. Retorno do Mercado Pago: `/flow/plano?retorno=mercadopago` |
| 2026-11-12 | 022.9 | `lib/saas-metrics/ledger.ts` + `GET api/painel/saas/financeiro/cobrancas`: recebido, estornado, líquido, chargebacks, recusas, estornos a decidir, estornos fora do sistema, pendências, só tabelas `Saas*` e só o provedor Mercado Pago; separado do MRR simulado e da agência (teste) | — | `Invoice`/`Payment` intactos (testado) |
| 2026-11-12 | 022.10 | **Homologação no Chromium** (Next dev + Nest + simulador local do Mercado Pago, `leadforge_test`, 1280 e 360 px, Master, titular e membro): 33 de 34 verificações na 1ª rodada (rascunho → comparação → publicar preço comercial com confirmação → liberar cadastro; titular de versão antiga não vê preço comercial (D28); titular novo contrata, volta do provedor e a assinatura só ativa pela releitura; webhook 200/401/401/repetição 200; pedido de estorno → Master aprova e executa → provedor estornado e assinatura cancelada; membro recusado). A falha foi o **modelo CSV** (Bug-026, corrigido em 5 pontos, trava de arquitetura). Defeito de UX achado e corrigido: membro via "Não foi possível carregar". **Gate**: estático, 5.946 unitários e build verdes; integração 4.250 verdes e 2 falhas minhas (mock de `res.send` e código de erro mapeado), corrigidas e reexecutadas verdes só nessas suítes; build rodado à parte (`make check-build`). Node 24 local | — | Não houve chamada real ao Mercado Pago nem `leadforge_dev` alterado |

## 13. Parecer, riscos e ativação

**Parecer: APTO para PR**, para o escopo desta feature (sandbox). **BLOQUEADO para ativar cobrança real**: o modo `live` não existe e depende dos itens abaixo.

### Riscos residuais

- O adaptador foi validado contra respostas simuladas e um simulador local, **não contra o sandbox real** do Mercado Pago (exige usuários de teste comprador e vendedor e URL pública do webhook). Formatos de resposta (`/authorized_payments/search`, `init_point`, notificações) vêm da documentação e precisam de 1 ciclo real em teste.
- Débito recusado: o Mercado Pago tenta de novo por dias; a régua D+1…D+6 pode marcar atraso enquanto isso. Conferir no ciclo real.
- Organizações Free criadas antes do preço comercial ficam na versão antiga (D28) e **não veem planos pagos** até uma transição de versão (015.6) ou novo cadastro.
- P-1, P-2 e P-6 sem revisão jurídica. A nota fiscal é externa (D5).
- Bug-026: 5 arquivos (8 pontos) ainda usam `StreamableFile`, fora do escopo; produção não conferida.
- O e-mail do titular vai ao Mercado Pago (necessário à assinatura); incluir no aviso de privacidade.

### Checklist de ativação (não executado)

1. Revisão jurídica de P-1, P-2, P-6, termos da assinatura e aviso de privacidade.
2. Backup comprovado e `prisma migrate deploy` das 9 migrations pendentes no `leadforge_dev` e depois na produção (21 migrations da 019–022 conforme o estado de cada banco): `20261118120000` a `20261118170000`, `20261119120000`, `20261120120000`, `20261121120000`.
3. Mercado Pago: criar aplicação e usuários de teste, `SAAS_MERCADOPAGO_ACCESS_TOKEN` e `SAAS_MERCADOPAGO_WEBHOOK_SECRET` próprios do SaaS, URL do webhook `/api/saas/webhooks/mercadopago`, `SAAS_BILLING_MODE=sandbox` num ambiente de homologação e **um ciclo real de teste** (assinar, débito, renovação, recusa, estorno, chargeback).
4. PR próprio do modo `live` (015.10), com a revisão de segurança dos pontos de dinheiro e a decisão sobre a chave de credencial de produção.
5. Publicar a oferta comercial pela Gestão SaaS, liberar o cadastro com a versão comercial e migrar as organizações Free existentes (015.6).
6. `SAAS_ENTITLEMENTS_MODE=enforce` só depois de a sombra registrar zero falso positivo e da aprovação de segurança/regressão (D36); regressão da agência e isolamento A × B já cobertos por testes, repetir em homologação.
7. Cadastro público (`SAAS_PUBLIC_SIGNUP`) por último, depois de 2 a 6.
8. Cron `saas-assinaturas` e `saas-conciliacao` já estão no agendador e ficam inertes até o modo ligar.
9. Deploy continua manual e separado.
