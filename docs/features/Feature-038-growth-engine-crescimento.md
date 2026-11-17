# Feature-038 — Growth Engine em Gestão SaaS > Crescimento

| Campo        | Valor |
| ------------ | ----- |
| Status       | Entregue (038.0 a 038.5; falta publicar e ver as telas no navegador) |
| Área         | Back_end + Front_End + database + legispro |
| Branch       | `feat/feature-038-growth-engine` |
| Criado em    | 2026-11-16 |
| Responsável  | dono (pedido) / Claude (execução) |
| Relacionados | Feature-019 (anúncios), 020 (cupons), 021.6 (indicações), 027 (carteira de IA, padrão do razão), 033/036 (cobrança), 037, Bug-033, Bug-034 |

## Contexto


O pedido: transformar `Gestão SaaS > Crescimento` numa central de indicações, afiliados, promoções e anúncios, para o LegisPro (`erp_juridico`) e o LeadForge Flow (`leadforge_flow`). Cada produto tem regras próprias.

A auditoria mostrou que quase tudo já existe em partes soltas, e nada delas chega ao dinheiro:

- **Indicações e afiliados** (Feature-021.6): o código é gerado e a atribuição é gravada no cadastro, mas a conversão só roda por cron.
  - **Bug:** cadastro do LegisPro nunca converte, porque a conversão procura a organização com a chave do Flow (`SIGNUP_PRODUCT_KEY`, em `saas-referral/repository.ts:234-240`).
  - A recompensa é fixa: 2 assentos do Flow (`code.ts:38-44`).
  - Estorno não desfaz a recompensa nem a comissão.
  - O `ref` se perde em `/assinar` e no checkout do LegisPro.
- **Cupons** (Feature-020.4): cadastro e simulação prontos (`saas-coupons/evaluate.ts`), mas **nunca aplicados na cobrança**. O gatilho `saas_charge_insert_guard` recusa linha negativa e exige valor igual ao preço do snapshot.
- **Anúncios** (Feature-019.6): estão na aba Comunicação e aparecem só no `/flow` logado. Sem imagem, sem métricas, sem landing. A entrega no LegisPro depende do Bug-033, que está em stash e ainda não foi mergeado.
- **Aba Crescimento hoje:** só `SaasIndicacoesAdmin` e `SaasIdeiasModeracao` empilhados, sem sub-abas.

**Decisões do dono:**
- Cliente que indica recebe benefício **dinâmico e configurável por produto**: assentos (quantos e por quanto tempo), crédito em R$ ou desconto na mensalidade.
- Afiliado recebe comissão financeira. O pagamento é **manual**, sem saque automático.
- Recompensa só depois de **pagamento confirmado + período de validação** configurável.
- Indicação vale **30 dias** depois do clique, em cookie definido pelo servidor.
- Desconto + crédito **param num piso** por cobrança. O crédito que sobra passa para o ciclo seguinte.
- Anúncios **saem de Comunicação** e vão para Crescimento > Anúncios. Comunicação fica só com Novidades.

**Regras do repositório:** plano em `docs/features/Feature-038-growth-engine-crescimento.md`, branch `feat/feature-038-growth-engine`, estender os módulos existentes, migrations só aditivas, sem worktree.

## Arquitetura: estender, não criar ao lado

| Necessidade | Existente reutilizado | Extensão |
|---|---|---|
| Código e link | `saas-referral/code.ts` (código aleatório sem caracteres ambíguos), `getOrCreateOrganizationCode` | código por **organização × produto** e campanha opcional; link `/assinar?produto=…&ref=CODE` |
| Atribuição | `attributeSignup` na transação de `registerPublicSignup` (`saas-signup/repository.ts:113`) | cookie `lf_ref` (30 dias, httpOnly, só o código) gravado por `/assinar` e `/cadastro`; checkout do LegisPro repassa; o servidor revalida |
| Estados | `SaasReferralStatus { PENDING, CONVERTED }` | enum aditivo: `PENDING → ELIGIBLE → APPROVED`, mais `CANCELED`, `REJECTED` (o `CONVERTED` legado é lido como APPROVED) |
| Regras por produto | `REFERRAL_REWARD` fixo | `SaasGrowthProgram` (um por produto): tipo de recompensa `SEATS / CREDIT_FIXED / CREDIT_PERCENT / DISCOUNT`, valores, dias de validação, comissão padrão, limites, ativo |
| Assentos | `adminGrantAddon` (chave `referral:<id>`) | usado quando o tipo é SEATS |
| Crédito | padrão `SaasAiWallet`/`SaasAiLedgerEntry` + `applyAiLedgerEntryInTx` (`saas-ai/wallet.ts:78`) | `SaasCreditWallet`/`SaasCreditLedgerEntry` paralelos, por organização × produto, com `idempotencyKey` única |
| Comissão | `commissionCents` solto na atribuição | `SaasAffiliateCommission` com status `ACCRUED → AVAILABLE → PAID (manual) / REVERSED` |
| Pagamento confirmado | `applySubscriptionEvent` em `PAYMENT_CONFIRMED` (`saas-billing/repository.ts:~635`, depois de `settleChangesOnPayment`, mesma `tx`) | hook `onChargePaid` marca ELIGIBLE com `eligibleAt + validationDays` (chave `growth:<chargeId>`) |
| Estorno | `REFUND_CONFIRMED`/`CHARGEBACK` (`repository.ts:585-597` e `:419-431`) | hook `onChargeRefunded`: cancela se ainda não aprovado; se aprovado, estorna (crédito não usado, comissão REVERSED) |
| Aprovação | cron `saas-indicacao-processar` (`cron.controller.ts:376`) | passa a aprovar ELIGIBLE vencidos cuja cobrança segue `paid` e a emitir a recompensa idempotente |
| Cupom | `SaasCoupon` + `evaluateCoupon`/`simulateCoupon` | `SaasCouponRedemption` (assinatura × cupom × ciclos usados), flag `stackable` e `minChargeCents`; aplicação em `pricing.ts` e na criação das cobranças |
| Cobrança | `priceCharge`/`assertChargeConsistent` (`pricing.ts`), gatilho `saas_charge_insert_guard` | migration nova no gatilho: aceita linhas `discount:*` e `credit:*` **negativas com referência**; `total = snapshot + extras − ajustes ≥ piso` |
| Anúncios | `SaasAnnouncement` + `select.ts`, validação https, `SaasComunicacaoView`, ponte do Bug-033 | campos aditivos: `imageKey`, `placements[]` (`DASHBOARD, LANDING, PLANS, UPGRADE`), `couponId?`, `maxViewsPerUser`; rota pública `api/public/saas/anuncios/[produto]` no molde da de ofertas |
| Imagem | `uploads/logo-image.ts` (PNG/JPG/WebP pela assinatura dos bytes) + `saveUpload`, molde de `clientLogos` | rota pública de imagem com cache, `nosniff` e CSP sandbox |
| Métricas | — | `SaasAnnouncementStat` (dia × anúncio × impressões/cliques, sem dado pessoal); conversões vêm de resgates e atribuições |
| Interface | `SaasTabs`, `TabBar`, `DataTable`, `PanelPage`, `panel/Modal`, `CurrencyField`, `Badge`, `Skeleton` | sub-abas de Crescimento: Visão geral · Indicações · Afiliados · Promoções (move `SaasCuponsSection`) · Anúncios (move `SaasComunicacaoView`) · Resultados |
| Cliente | `FlowIndicacoes` (`/flow/indicacoes`), `/conta/plano` (titular LegisPro) | link, indicações por estado e saldo de crédito; LegisPro pela área do titular |

### Fluxo financeiro
`pagamento confirmado (webhook autenticado → applySubscriptionEvent)` → atribuição `ELIGIBLE` (mesma `tx`) → depois de N dias, o cron confere que a cobrança segue `paid` → `APPROVED` + lançamento idempotente: assentos, crédito no razão, desconto (resgate automático) ou comissão `AVAILABLE` → o crédito é consumido na próxima cobrança como linha `credit:<entry>`, sem passar do piso → estorno ou chargeback cancela ou estorna, com lançamento inverso e trilha.

### Antifraude e isolamento
Todas as regras ficam no servidor:
- autoindicação recusada: mesmo usuário, mesma organização, membro do tenant de quem indica, mesmo CPF/CNPJ do titular;
- uma atribuição por usuário (já existe) e por organização indicada;
- limite de recompensas por quem indica, por período;
- carência de validação;
- código desativado recusa;
- cookie só carrega o código, revalidado;
- desconto e crédito recalculados no servidor e incluídos no `quoteHash`;
- rotas admin com `requireMasterAdmin` (2FA);
- rotas do cliente com `withTenantScope` e a lista `rotas-tenant-scoped.txt`;
- rota pública só com ACTIVE, posição pública e DTO sem segmentação, com rate limit (risco SEC-004) e cache;
- texto sempre escapado, sem HTML (SEC-005), e link só https para domínios permitidos.

## Etapas (cada uma sozinha cabe numa revisão)

| Etapa | Entrega | Critério de aceite |
|---|---|---|
| **038.0** | Plano Feature-038 + **Bug-034** (conversão de indicação por produto; teste que reproduz) | Indicação de cadastro LegisPro converte em teste; plano aprovado |
| **038.1 Indicações** | `SaasGrowthProgram`; código por produto; cookie `lf_ref` em `/assinar`/`/cadastro`/checkout; antifraude; estados novos; hooks ELIGIBLE/CANCELED; painel do cliente e admin com filtros e paginação; contador de acessos por código e dia | Autoindicação, duplicidade e código de outra organização recusados (testes); replay do webhook não duplica; isolamento A×B; **nenhum crédito ou comissão emitido ainda** |
| **038.2 Recompensas** | Razão de crédito; comissões; aprovação pelo cron com carência; estorno e reversão; assentos via `adminGrantAddon`; histórico admin auditável; marcar comissão como paga (manual) | Evento repetido, aprovações concorrentes, rollback e estorno antes e depois da aprovação testados; saldo nunca negativo nem duplicado |
| **038.3 Promoções** | Migration do gatilho + `SaasCouponRedemption`; cupom e crédito aplicados na 1ª cobrança e nas renovações (N ciclos), piso, `stackable`; links `/assinar?cupom=`; campo de cupom no checkout; simulador; Promoções em Crescimento | Preço-base intacto; total recalculado no servidor; uso de cupom limitado sob lock; cartão (preapproval) com valor ajustado testado; piso respeitado |
| **038.4 Anúncios** | Campos novos; imagem com upload validado; posições; vínculo com cupom; rota pública; registro de impressão e clique; tela movida para Crescimento com prévia desktop/mobile; LegisPro via ponte do Bug-033 | Rota pública não vaza dado nem anúncio inativo; imagem não-raster recusada; link fora da lista recusado; frequência respeitada |
| **038.5 Painel e revisão** | Visão geral e Resultados (funil clique → cadastro → pagamento → aprovado, por produto e campanha); revisão de segurança (SEC novo se houver); docs (`architecture.md`, segurança) | `make check` verde; telas vistas no navegador; checklist de segurança fechado |

### Migrations previstas (todas aditivas)
1. `growth_program_and_referral_states`: `SaasGrowthProgram`, enum de estados, produto e campanha no código, `eligibleAt`, `validatedAt`, `chargeId` na atribuição.
2. `growth_credit_ledger_commissions`: `SaasCreditWallet`, `SaasCreditLedgerEntry`, `SaasAffiliateCommission`.
3. `coupon_redemption_and_charge_adjustments`: `SaasCouponRedemption`, `stackable`/`minChargeCents` e o novo `saas_charge_insert_guard`.
4. `announcement_media_placements_stats`: campos novos em `SaasAnnouncement` e `SaasAnnouncementStat`.

### Arquivos principais
- **Back_end:**
  - `lib/saas-referral/*` (`repository`, `code`, novo `antifraud.ts`, `rewards.ts`);
  - novo `lib/saas-credits/` (`wallet`, `ledger`), no molde de `saas-ai/wallet.ts`; incluir em `transaction.arch.test.ts`;
  - `lib/saas-billing/repository.ts` (hooks) e `pricing.ts`, `quote.ts`;
  - `lib/saas-coupons/*`, `lib/saas-announcements/*`, `lib/saas-signup/repository.ts` e `destination.ts`;
  - controllers `saas-referral`, `saas-coupons`, `saas-announcements` e o cron.
- **Front_End:**
  - `app/assinar/route.ts`, `checkout/*`;
  - `app/(panel)/dashboard/saas/crescimento/*` (sub-rotas) e `SaasTabs`;
  - `components/panel/saas/{SaasIndicacoesAdmin, planos/SaasCuponsSection, comunicacao/SaasComunicacaoView}` (movidos ou estendidos);
  - `components/flow/FlowIndicacoes.tsx`;
  - `api/public/saas/anuncios/*`.
- **legispro:** consumo pela ponte do Bug-033 (posições e imagem).

## Dependências e riscos

- **Antes da 038.4:** mergear o Bug-033 e a Feature-037, que hoje estão em stash e na branch.
- **Cobrança SaaS ao vivo** (`isMercadoPagoMode`): sem ela não há conversão real; os testes cobrem o fluxo com provedor simulado.
- **Cartão recorrente:** o valor só é atualizado no Mercado Pago quando `startPayment` roda. Se o débito sair antes, o resultado é `amount_mismatch`. Mitigação: ajustar a preapproval quando a cobrança com desconto ou crédito nasce, mais teste; risco anotado.
- **Estorno parcial** não muda o estado da cobrança. Regra: estorno parcial suspende a recompensa até decisão manual.
- **LGPD:** o cookie `lf_ref` só guarda o código, e as métricas não têm dado pessoal. A finalidade é declarada; confirmar com o dono se o banner de cookies precisa citar o cookie.
- **Comissão é passivo financeiro:** só é paga manualmente, com trilha. Não há saque.

## Verificação

- Testes Vitest unitários ao lado de cada regra pura: antifraude, recompensa, desconto mais crédito com piso, seleção pública.
- Integração no `leadforge_test`:
  - webhook repetido;
  - duas aprovações concorrentes, também com `?connection_limit=3`;
  - estorno antes e depois da aprovação;
  - isolamento A×B;
  - rota pública sem vazamento.
- Contrato das rotas: 401/403/404 e lista de rotas do tenant.
- Telas vistas no navegador (desktop e celular) com Playwright.
- `make check` completo antes de cada envio.

## Prompts curtos por etapa

- **038.1:** "Execute a etapa 038.1 da Feature-038: estenda `saas-referral` com `SaasGrowthProgram`, código por produto, cookie `lf_ref` de 30 dias (`/assinar`, `/cadastro`, checkout), antifraude no servidor, estados novos e hooks ELIGIBLE/CANCELED em `applySubscriptionEvent`. Painéis do cliente e do admin. Sem emitir recompensa. Testes de fraude, idempotência, concorrência e tenant."
- **038.2:** "Execute a 038.2: razão de crédito no padrão `saas-ai/wallet`, comissões com status, aprovação pelo cron depois da carência, estorno e reversão, assentos via `adminGrantAddon`. Transações, idempotência e testes de replay, concorrência e rollback."
- **038.3:** "Execute a 038.3: migration do gatilho de cobrança para linhas `discount`/`credit` referenciadas, `SaasCouponRedemption`, aplicação na 1ª cobrança e nas renovações com piso e `stackable`, cupom no checkout e no `/assinar`, Promoções em Crescimento."
- **038.4:** "Execute a 038.4: estenda `SaasAnnouncement` (imagem, posições, cupom, frequência), rota pública com cache e rate limit, métricas sem dado pessoal, tela movida para Crescimento com prévia, entrega no LegisPro pela ponte do Bug-033."
- **038.5:** "Execute a 038.5: Visão geral e Resultados de Crescimento, revisão de segurança, docs, `make check` e validação no navegador."

## Andamento

| Data | Etapa | Entregue | PR | Observação |
| ---- | ----- | -------- | -- | ---------- |
| 2026-11-16 | — | Plano aprovado pelo dono (decisões: benefício dinâmico por produto, comissão manual, 30 dias, piso, anúncios em Crescimento) | — | — |
| 2026-11-16 | 038.0 | Plano registrado; Bug-034 corrigido com teste que reproduz | — | — |
| 2026-11-17 | 038.1 | Programa por produto (`SaasGrowthProgram`, API Master `GET/PUT /api/painel/saas/indicacoes/programas`); estados novos (`ELIGIBLE`, `APPROVED`, `CANCELED`, `REJECTED`); antifraude no servidor (`antifraud.ts`: autoindicação por e-mail canônico, código/programa inativo, limite de 25 por código em 24 h, mesma organização); cookie `lf_ref` de 30 dias definido por `/assinar` e lido no cadastro; contagem de acessos por dia sem dado pessoal; ganchos ELIGIBLE/CANCELED em `applySubscriptionEvent`; tela de regras e contadores na aba Crescimento | — | Nenhum crédito, assento novo ou comissão é emitido aqui (038.2). A rotina legada continua convertendo quem está `PENDING` ou `ELIGIBLE` |

### Desvios do plano na 038.1 (e por quê)

- **Um código por organização, não por organização × produto.** Soltar o índice único `organizationId` mexeria em dados gravados. O link leva o produto (`/assinar?produto=…&ref=CÓDIGO`) e a atribuição guarda o `productKey` do cadastro; é ele que escolhe o programa.
- **Reversão depois da aprovação** fica para a 038.2: o gancho só devolve `alreadyApproved` e não desfaz nada.
- **Painel do cliente** (`FlowIndicacoes`) ainda mostra só indicados e aprovados; os estados novos entram junto com o saldo de crédito na 038.2.
| 2026-11-17 | 038.2 | Carteira de crédito (`SaasCreditWallet`/`SaasCreditLedgerEntry`, padrão da carteira de IA: razão idempotente, linha travada, saldo nunca negativo no banco); `rewards.ts`: aprovação depois da carência (cobrança ainda paga, teto por quem indica), crédito fixo/percentual, assentos via `adminGrantAddon` (só Flow), comissão de afiliado (`SaasAffiliateCommission`) com pagamento manual (`POST /comissoes/:id/pagar`); reversão no estorno (crédito até o saldo que resta, comissão `REVERSED`, `needsRecovery` se já paga); cron `saas-indicacao-processar` agora cura dados antigos e aprova; painel do cliente com saldo e carência; aba Crescimento com comissões | — | Migration `20261203120000`. Sem programa configurado: carência 0 e 2 assentos do Flow (comportamento anterior) |

### Decisões da 038.2 (e por quê)

- **Desconto na mensalidade** vira crédito de X% do valor pago pela indicada (consumido nas cobranças da 038.3). Um desconto recorrente por N meses exigiria um segundo mecanismo; o crédito entrega o mesmo efeito com o razão que já existe.
- **Crédito vale no produto da indicada** (ex.: indicada no LegisPro → crédito no LegisPro). Um cliente do Flow que indica alguém do LegisPro só aproveita o crédito se tiver LegisPro.
- **Assentos só no Flow** (única métrica de assento no catálogo). O programa do LegisPro recusa `SEATS`.
- **Estorno de assento já concedido** não revoga o complemento: fica para revisão manual.
| 2026-11-17 | 038.3 | Cupom e crédito aplicados na cobrança: `SaasCouponRedemption` (um por cupom e assinatura, com ciclos consumidos); gatilho `saas_charge_insert_guard` aceita linhas NEGATIVAS `discount.<resgate>` e `credit.<lançamento>` (no máximo uma de cada, ligadas a registro existente, preço-base + complementos − abatimentos = total, piso de R$ 1,00); `adjustments.ts` (pura `planAdjustments` + aplicação sob trava do cupom e da carteira); aplicado na 1ª cobrança (cupom informado, validado e RECUSADO se inválido) e nas renovações (ciclos que sobram e crédito do momento); crédito e ciclo voltam quando a cobrança é fechada sem pagamento; prévia na cotação; campo de cupom no checkout do LegisPro e na contratação do Flow; `/assinar?cupom=` carrega o cupom | — | Migration `20261204120000`. Cotação e `quoteHash` seguem o preço de lista: o abatimento é só do servidor |

### Decisões da 038.3 (e por quê)

- **Um cupom por assinatura** (sem acumular cupons); cupom + crédito acumulam, na ordem desconto → crédito, e param no piso. O que sobra de crédito fica para o ciclo seguinte.
- **Validade e limite de usos do cupom** valem no momento do resgate; nas renovações vale só o número de ciclos (`durationCycles`).
- **Estorno de cobrança paga** não devolve o crédito usado (o dinheiro volta ao cliente; o crédito foi consumido). Cobrança fechada sem pagamento devolve.
- **Pagamento por cartão recorrente:** o valor da cobrança já nasce abatido; o ajuste da assinatura no Mercado Pago para renovações com abatimento depende do modo live e fica registrado como risco (`amount_mismatch` se o débito sair antes de a cobrança abatida ser iniciada).
| 2026-11-17 | 038.4 | Anúncios em Crescimento: campos `imagePath`, `placements` (DASHBOARD, LANDING, PLANS, UPGRADE; vazio = só painel, como antes) e `couponCode` (cupom promovido, validado ao salvar); `SaasAnnouncementStat` (impressões e cliques por dia, sem dado pessoal); imagem só raster pelos BYTES (PNG/JPG/WebP, até 2 MB, SVG recusado) enviada por `api/painel/anuncios-saas/[id]/imagem` (Master) e servida pela rota pública `api/public/saas/anuncio-imagem/[id]` (só anúncio no ar, `nosniff`, CSP restrita); rota pública `api/public/saas/anuncios/[produto]?posicao=` (só no ar, sem segmentação, DTO público, limite por IP, cache); `anuncio-evento/[id]` conta impressão e clique; Flow mostra a imagem e conta; abas de Crescimento por rota (Indicações, Promoções, Anúncios, Ideias); Comunicação fica só com Novidades; cupons saem de Planos para Promoções | — | Migration `20261205120000`. LegisPro: o DTO da ponte já leva `imageUrl` e `couponCode` (consumo no legispro em PR próprio) |

### Decisões da 038.4 (e por quê)

- **Frequência:** continua "dispensar" por usuário (já existente) e um anúncio por formato. Um limite de exibições por usuário exigiria rastrear pessoa por anúncio, o contrário de "métricas sem dado pessoal"; não foi feito.
- **Posições `PLANS` e `UPGRADE`** são entregues pela rota pública; mostrá-las dentro de cada tela (landing do LegisPro, página de planos) é consumo nos repositórios dessas telas.
- **Conversões** (resgates de cupom e indicações aprovadas) vêm das tabelas próprias; o contador de anúncio só tem impressões e cliques.
| 2026-11-17 | 038.5 | Visão geral e Resultados em Crescimento (`results.ts`, `GET /api/painel/saas/indicacoes/resultados?dias=`): funil acessos → cadastros → pagaram → aprovadas por produto, onde se perde (cancelada/recusada por motivo), custo (crédito emitido, devolvido e em aberto; comissões a pagar, pagas e estornadas), melhores códigos, cupons mais usados e anúncios (impressões, cliques, CTR); revisão de segurança (SEC-018 e SEC-019) e `architecture.md` | — | Sem funil "por campanha": a campanha por código foi descartada na 038.1 (um código por organização); o recorte é por produto e por código |

### Revisão final (038.5)

- **Rotas:** admin (programas, indicações, comissões, resultados, anúncios, imagem) só Master com 2FA; públicas só as de leitura de anúncio, imagem e contagem, com limite por IP, produto/posição de lista fechada e DTO público.
- **Dinheiro:** crédito e comissão só nascem na aprovação (carência vencida e cobrança ainda paga), uma vez, sob trava; reversão no estorno; desconto e crédito calculados só no servidor e conferidos pelo banco; piso de R$ 1,00.
- **Testado:** unitários (antifraude, cookie, programa, abatimento com piso, seleção pública), integração serial (concorrência de aprovação, de cupom e de débito, replay de webhook, reversão, forja de linhas, imagem e rotas públicas) e componentes. O `make check` completo roda uma vez antes do envio.
- **Visto no navegador:** só o `iframe` isolado da 039 e o LegisPro (aviso e Configurações). As telas de Crescimento ainda não foram vistas em navegador — pendência registrada.
