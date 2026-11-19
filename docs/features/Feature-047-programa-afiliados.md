# Feature-047 — Programa de afiliados: link, campanhas de comissão e acesso de demonstração

| Campo        | Valor                                                                                                   |
| ------------ | ------------------------------------------------------------------------------------------------------- |
| Status       | Em revisão (PRs abertos)                                                                                |
| Área         | Back_end + Front_End + database + legispro                                                              |
| Branch       | `feat/feature-047-programa-afiliados` (LeadForge) e `feat/feature-047-demo-afiliado` (legispro)         |
| Criado em    | 2026-11-18                                                                                              |
| Responsável  | dono (pedido) / Claude (execução)                                                                       |
| Relacionados | Feature-021.6 e 038 (indicações e afiliados), Feature-030 (entrada por token no LegisPro), Feature-045 (pausada) |

## 1. Objetivo

1. Cadastrar um afiliado e ter **um link dele**. Quem chega pelo link e **conclui a
   contratação do plano** fica vinculado ao afiliado.
2. Uma aba **Afiliação** em Gestão SaaS › Crescimento, ao lado de Ideias, com:
   - os indicadores do programa;
   - os afiliados cadastrados;
   - quanto cada um ganhou e quanto há a pagar;
   - a campanha de cada um.
3. **Campanha por afiliado**, editável a qualquer momento:
   - **percentual** (x%) ou **valor fixo** (R$) por mensalidade paga;
   - **por quantas mensalidades**: 1, 3, 12, qualquer número, ou **enquanto for
     cliente**.
4. Um **acesso de demonstração** ao LegisPro para o afiliado, bem limitado:
   - **uma conta de demonstração só**, compartilhada por todos;
   - cada afiliado recebe um **link pessoal com validade**, revogável sem afetar
     os outros.

## 2. Escopo

- **Entra:** tudo da seção 1.
- **Fica de fora:**
  - pagamento automático ao afiliado (continua manual, como hoje);
  - portal do afiliado com login próprio;
  - demonstração do LeadForge Flow (decisão do dono: só LegisPro).

## 3. Fluxo atual

1. **Link:** `/assinar?produto=…&ref=CÓDIGO` (`Front_End/src/app/assinar/route.ts`)
   valida o código, conta o clique e grava o cookie `lf_ref` (30 dias).
2. **Cadastro:** `api/auth/cadastro` lê o cookie e grava o vínculo
   (`attributeSignup`, `SaasReferralAttribution`, status `PENDING`), com antifraude.
3. **Primeira cobrança paga:** `onChargePaid` (`saas-referral/hooks.ts`) leva o
   vínculo a `ELIGIBLE` e marca o fim da carência (`validationDays` do programa).
4. **Aprovação (cron):** `rewards.ts` aprova e cria **uma** `SaasAffiliateCommission`
   (única por vínculo), no valor de `bps × valor da 1ª cobrança`.
   - Precedência invertida: `program.affiliateCommissionBps ?? code.commissionBps`.
     O percentual do programa passa por cima do percentual do afiliado.
5. **Estorno:** `onChargeReversed` cancela o vínculo, ou marca a comissão como
   `REVERSED`.
6. **Pagamento:** manual (`POST /comissoes/:id/pagar`).
7. **Painel:** os afiliados aparecem misturados na aba Indicações
   (`SaasIndicacoesAdmin`, `SaasComissoesAfiliados`).
8. **LegisPro:** já aceita a entrada da LeadForge por **token HMAC de uso único**
   (`src/lib/platform/support-token.ts`, `support-entry.ts`,
   `api/platform/support/enter`), que abre sessão **somente leitura** de 1 h. Hoje
   isso é usado só pelo Master.

## 4. O que já existe e será reutilizado

| Necessidade | Existente | Decisão |
| --- | --- | --- |
| Link e vínculo | `/assinar?ref=`, cookie `lf_ref`, `attributeSignup`, antifraude | Usar como está; a tela passa a mostrar o link pronto por produto |
| Cadastro de afiliado | `createAffiliate`, `SaasReferralCode` (`AFFILIATE`) | Estender com a campanha |
| Comissão | `SaasAffiliateCommission`, `commissionOf`, pagamento manual, estorno | Estender: uma comissão **por cobrança paga**, até N mensalidades |
| Gatilho de cobrança paga | `onChargePaid` / `onChargeReversed` | Estender para as cobranças seguintes do indicado |
| Carência | `validationDays` do programa | Reaproveitar em cada mensalidade |
| Entrada no LegisPro | token HMAC + sessão somente leitura (Feature-030) | Reaproveitar com a finalidade "demonstração" |
| Dados de exemplo | `legispro/prisma/seed-demo.ts` (só banco local) | Base para um script de escritório de demonstração, seguro para produção |
| Interface | `TabBar` de Crescimento, `DataTable`, `PanelPage`, `panel/Modal`, `CurrencyField`, `Badge`, `PanelSkeleton`, `optimisticAction` | Usar |

## 5. Arquitetura escolhida

### Campanha do afiliado

Campos novos em `SaasReferralCode`, todos aditivos:

| Campo | Tipo | Significado |
| --- | --- | --- |
| `commissionType` | `PERCENT` ou `FIXED` (padrão `PERCENT`) | Tipo da comissão |
| `commissionBps` | já existe | O x% |
| `commissionFixedCents` | novo | O valor fixo por mensalidade |
| `commissionMonths` | `Int?` | Quantas mensalidades; `null` = enquanto for cliente |

- **Afiliados que já existem** viram `PERCENT` com 1 mensalidade. Fica igual a
  hoje.
- **Precedência corrigida:** a campanha do afiliado vale; o percentual do
  programa vira só o **padrão** sugerido ao cadastrar um afiliado novo.

### Comissão por mensalidade

A `SaasAffiliateCommission` deixa de ser única por vínculo e passa a ser **uma
por cobrança paga**. A chave única vira `(attributionId, chargeId)`.

Campos novos:

- `chargeId`;
- `monthsCovered`: meses que a cobrança cobre;
- `installmentFrom`: a partir de qual mensalidade ela conta.

Regra de cálculo, toda no servidor e pura (`lib/saas-referral/commission.ts`, com
teste):

- **Equivalente mensal:** valor da cobrança dividido pelos meses do período
  (mensal = 1, anual = 12). Decisão do dono: o **anual paga o mesmo que o mensal
  equivalente**.
- **Meses a comissionar** nesta cobrança: o mínimo entre os meses que ela cobre e
  os meses que **restam** da campanha. "Enquanto for cliente" não tem limite.
- **Valor da comissão:**
  - `PERCENT`: x% × equivalente mensal × meses;
  - `FIXED`: valor fixo × meses.
- **Exemplos:**
  - 10% por 3 mensalidades, plano mensal de R$ 100: R$ 10 em cada uma das 3
    primeiras cobranças.
  - O mesmo, plano anual de R$ 1.200: R$ 30 de uma vez.
  - R$ 50 fixo enquanto for cliente: R$ 50 em toda mensalidade paga.

Fluxo:

- **Primeira cobrança:** segue o caminho de hoje (carência, depois aprovação), só
  com o cálculo novo.
- **Cobranças seguintes:** o `onChargePaid` cria a comissão `ACCRUED`, com
  disponibilidade no fim da carência. O cron a libera (`AVAILABLE`).
- **Idempotência:** a chave única `(vínculo, cobrança)` absorve replay de
  webhook. Tudo grava na mesma transação da baixa da cobrança.
- **Estorno:** vale por cobrança. Comissão ainda não paga vira `REVERSED`; já paga
  é sinalizada para recuperação, como hoje.

### Aba Afiliação

Rota `/dashboard/saas/crescimento/afiliacao`, depois de "Ideias".

- **Indicadores:**
  - afiliados ativos;
  - cliques (30 dias);
  - cadastros;
  - clientes pagantes;
  - comissão em carência, disponível para pagar e já paga.
- **Tabela de afiliados:**
  - nome e e-mail;
  - campanha em palavras ("10% por 3 mensalidades", "R$ 50 enquanto for cliente");
  - links prontos para copiar (LegisPro e Flow);
  - indicados e pagantes;
  - ganho total, a pagar e pago;
  - demonstração (ativa até dd/mm).
- **Ações:**
  - cadastrar e editar a campanha;
  - ativar e desativar;
  - liberar e revogar a demonstração;
  - registrar o pagamento das comissões.

A lista de comissões a pagar sai da aba Indicações e vem para cá. A aba
Indicações fica só com cliente indicando cliente.

### Demonstração do LegisPro

- **LeadForge:**
  - Model `SaasAffiliateDemoGrant`, um por liberação, com: afiliado, hash do token
    do link, validade, data de revogação, quem liberou, último uso e quantidade de
    usos.
  - "Liberar demo" gera o link pessoal com validade (padrão 30 dias). O link
    **aparece uma vez para copiar**; gerar um novo revoga o anterior.
  - Rota pública `GET /afiliados/demo/[token]`:
    - confere a liberação (ativa, dentro do prazo, não revogada, afiliado ativo);
    - assina o token de entrada já usado pela Feature-030, com a finalidade
      `demo` e o escritório de demonstração;
    - redireciona para o LegisPro.
  - Proteções da rota: limite por IP, token só em hash no banco, e trilha de
    auditoria.
- **LegisPro (repositório `legispro`):**
  - aceita a finalidade `demo` na entrada por token: só para o escritório de
    demonstração configurado, com uso único;
  - abre a sessão **somente leitura** que já existe, com uma faixa "Modo
    demonstração";
  - inclui um script do escritório de demonstração, seguro para produção:
    idempotente, só dados fictícios e um escritório próprio.
- **Configuração:** `LEGISPRO_DEMO_TENANT_SLUG` nos dois sistemas. Rodar o script
  na VPS vai para `docs/servidor-ajustes-pendentes.md`, a cargo do dono.

### Alternativas descartadas

- Uma conta de demonstração por afiliado: o dono pediu uma só.
- Login e senha compartilhados: não dá para revogar um afiliado só.
- Comissão sobre o valor cheio do anual: o dono escolheu o equivalente mensal.

## 6. Regras de negócio

- Todo valor de comissão é calculado no servidor, a partir da cobrança paga.
  O navegador nunca envia valor.
- **Mudar a campanha** vale para as mensalidades pagas **depois** da mudança. As
  comissões já criadas não mudam (são um retrato da regra da época).
- **Afiliado desativado:** o link para de valer. Os vínculos já existentes
  continuam gerando comissão até o fim da campanha.
- **Carência:** igual à do programa, aplicada a cada mensalidade.

## 7. Dados e migrations

- Migration 1, aditiva: campos novos em `SaasReferralCode` (com padrões que
  mantêm o comportamento atual) e o model `SaasAffiliateDemoGrant`.
- Migration 2, em etapas, conforme o `CLAUDE.md` para migration destrutiva:
  1. em `SaasAffiliateCommission`, adicionar `chargeId` (nulo), `monthsCovered`
     (padrão 1) e `installmentFrom` (padrão 1);
  2. preencher o `chargeId` a partir do vínculo (`attribution.chargeId`);
  3. criar a chave única `(attributionId, chargeId)`;
  4. só então remover a chave única antiga de `attributionId`.
- A relação `attribution.commission` (1:1) vira `commissions` (1:N). Os pontos de
  leitura são ajustados.
- As comissões já gravadas são preservadas, sem recálculo.

## 8. Segurança

| Ponto | Regra |
| --- | --- |
| Telas de Afiliação | Master com 2FA (guard da Gestão SaaS) |
| Rota pública da demo | Decisão consciente; limite por IP; token aleatório de 32 bytes, guardado em hash; validade e revogação conferidas no servidor a cada uso |
| Token para o LegisPro | Mesmo HMAC da Feature-030, uso único, até 120 s, finalidade `demo` presa ao escritório de demonstração |
| Sessão no LegisPro | Somente leitura (já travada no middleware) |
| Dinheiro | Idempotência por (vínculo, cobrança), transação junto com a baixa da cobrança, estorno por cobrança |
| Dado pessoal | E-mail do afiliado nunca vai para log; nada de token em log |

Lacunas novas, se aparecerem, são registradas como SEC-NNN.

## 8.1 UX/UI e performance

- A aba nova trata os estados carregando (skeleton), vazio ("Cadastre o primeiro
  afiliado"), erro e sucesso.
- O formulário mostra a campanha em palavras ao lado dos campos.
- Copiar o link dá retorno visual.
- Revogar a demonstração pede confirmação.
- Consultas da aba: agregados em lote, sem N+1.

## 9. Etapas de entrega

| Etapa | Objetivo | Risco | Critério de aceite |
| --- | --- | --- | --- |
| 047.1 | Campanha do afiliado (migration 1, validação Zod, cálculo puro com teste, precedência corrigida) | Médio | Teste do cálculo: % e fixo, 1, 3, 12 e sem limite, mensal e anual |
| 047.2 | Comissão por mensalidade (migration 2 em etapas, `onChargePaid` nas cobranças seguintes, carência, estorno por cobrança) | **Alto (dinheiro)** | Integração: 3 cobranças pagas → 3 comissões; a 4ª não gera; replay não duplica; estorno desfaz só a da cobrança |
| 047.3 | Aba Afiliação (indicadores, afiliados, ganhos, campanha, links, pagamento) | Médio | Navegador: cadastrar, editar a campanha, copiar o link, ver ganhos e a pagar |
| 047.4 | Demonstração, lado LeadForge (liberação, link, rota pública, token para o LegisPro) | Alto (rota pública) | Link válido redireciona; vencido, revogado ou de afiliado inativo é recusado; limite por IP |
| 047.5 | Demonstração, lado LegisPro (finalidade `demo`, faixa, script do escritório fictício) | Médio | Entrada `demo` abre o escritório de demonstração somente leitura; token de outro escritório é recusado |
| 047.6 | Ponta a ponta e documentação (`servidor-ajustes-pendentes`, catálogo) | Baixo | Link do afiliado → cadastro → cobrança paga → comissão na aba |

## 10. Validação

- Unitários do cálculo e do token.
- Integração no banco de teste (comissões, idempotência, estorno, rota da demo).
- Navegador nas telas.
- `make check-rapido` por etapa e `make check` completo no fim, nos dois
  repositórios.

## 11. Riscos e pontos em aberto

- **047.2 mexe no dinheiro dos afiliados:** a migration é feita em etapas e com
  teste de idempotência.
- **Escritório de demonstração em produção:** o script precisa ser rodado pelo
  dono na VPS (entra em `docs/servidor-ajustes-pendentes.md`).
- **Feature-045 pausada a pedido do dono:** volta depois desta.

## 12. Andamento

| Data | Etapa | Entregue | PR | Observação |
| --- | --- | --- | --- | --- |
| 2026-11-18 | Plano | Auditoria (indicações/afiliados da 038, entrada por token da 030, cobrança SaaS) | — | Decisões do dono: demo no LegisPro, link pessoal com validade, anual pelo equivalente mensal, opção "enquanto for cliente" |
| 2026-11-18 | 047.1 | Migration `20261207120000_affiliate_campaign_demo` (aditiva: `commissionType`, `commissionFixedCents`, `commissionMonths` com CHECK no banco; `SaasAffiliateDemoGrant`); `commission.ts` puro (`quoteCommission`, `campaignOf`, `describeCampaign`); Zod da campanha (criar/editar) e `PATCH /afiliados/:id`; aprovação da 1ª cobrança passa a usar a campanha do afiliado (precedência corrigida) | — | 10 testes do cálculo (% e fixo; 1, 3, 12, 18 e sem limite; mensal e anual; precedência) e 55 das suítes de indicação. Efeito da regra do dono: afiliado antigo (1 mensalidade) com indicado no anual passa a receber o equivalente de 1 mês, não % do ano |
| 2026-11-18 | 047.2 | Migration `20261208120000_affiliate_commission_per_charge` em etapas (colunas → preenchimento do `chargeId` pelo vínculo → chave única `(attributionId, chargeId)` → remoção da antiga); `installments.ts`: comissão `ACCRUED` nas cobranças seguintes da mesma assinatura (contagem pelas cobranças pagas desde a 1ª, não pelas comissões), estorno por cobrança, liberação no cron só com vínculo aprovado; `onChargePaid` separado em duas etapas; 1ª comissão grava cobrança e mensalidade | — | 6 testes de unidade das mensalidades (2ª e 3ª geram, 4ª não; replay; enquanto for cliente; anual pula 12; outra assinatura/não paga; estorno só da cobrança) + integração no banco (chave por cobrança aceita a 2ª e barra a repetida) + `check-rapido` com a integração de cobrança afetada. Mantido: estorno da 1ª cobrança cancela o vínculo e estorna todas as comissões dele (sinal de fraude) |
| 2026-11-18 | 047.3 | Aba Afiliação (`/dashboard/saas/crescimento/afiliacao`, depois de Ideias): indicadores (ativos, acessos 30 dias, cadastros, pagantes, comissão em carência/a pagar/paga), cadastro com campanha (% ou fixo; só a 1ª, 3, 12, outro número ou enquanto for cliente; regra em palavras), lista com ganhos e links LegisPro/Flow para copiar, editar campanha (modal) e ativar/desativar, comissões a pagar (movidas de Indicações, agora com a mensalidade); `listAffiliates` (ganhos por `groupBy`, sem N+1) e `GET /afiliados`; Indicações só com cliente indicando cliente | — | Navegador (Master no banco de teste): cadastro "R$ 50,00 enquanto for cliente", link `/assinar?produto=erp_juridico&ref=…` copiado, edição para "10% por 3 mensalidades" gravada no banco, afiliado fora de Indicações |
| 2026-11-18 | 047.4 | Demo do LegisPro, lado LeadForge: `SaasAffiliateDemoGrant` (só o hash SHA-256 do token; um link vivo por afiliado, liberar de novo revoga o anterior; 1 a 90 dias), `lib/saas-referral/demo.ts` (`grantAffiliateDemo`, `revokeAffiliateDemo`, `enterAffiliateDemo`), `POST/DELETE afiliados/:id/demo` (Master, com trilha), rota pública `GET /afiliados/demo/[token]` (limite 20/min por IP, `no-store`) que assina o token da Feature-030 com `purpose: "demo"` preso a `LEGISPRO_DEMO_TENANT_SLUG` (60 s, `jti` novo a cada entrada) e página `/afiliados/demo-indisponivel` (noindex); botões Liberar/Gerar novo/Revogar demo na aba Afiliação, link mostrado uma vez | O `Referrer-Policy` global do `next.config.ts` prevalece sobre o da rota; não há vazamento (o Referer de um redirecionamento é a página de origem), e o cabeçalho sem efeito saiu da rota | `demo.integration.test.ts` (6 casos: hash, assinatura conferida por HMAC, substituição, revogado/vencido/inativo, limites, not_configured sem contar uso); módulo inteiro 70/70 em série; navegador com LegisPro fictício: link liberado por 7 dias e copiado, 307 para `/api/platform/demo/enter` com `purpose demo`, inválido e revogado caem na página de indisponível |
| 2026-11-18 | 047.5 | LegisPro (branch `feat/feature-047-demo-afiliado`, commit 3569265): token da Feature-030 com `purpose` opcional (`demo`), recusado na entrada de suporte; `GET /api/platform/demo/enter` (só `LEGISPRO_DEMO_TENANT_SLUG`, uso único, sessão somente leitura de 1 h como o visitante); `SupportEntry.kind` (`SUPPORT`/`DEMO`, migration aditiva com CHECK); `support-access.ts`: a linha decide quem a sessão aceita (mesmo usuário e escritório; SUPPORT = Master, DEMO = visitante), usado em `getCurrentUser` e `resolveTenantContext`; faixa "Modo demonstração"; `provisionDemoTenant` + `scripts/provision-demo-tenant.ts` (bundle na imagem, serviço avulso `demo_tenant` no compose): idempotente, recusa escritório real, visitante com e-mail `.invalid` e senha descartada, 6 clientes e 6 processos fictícios | `ensureAdminRole` faz `upsert` de permissões globais: dois provisionamentos simultâneos num banco VAZIO colidem (P2002). Só aconteceu uma vez, no banco descartável recém-criado; não existe em produção (permissões já existem, provisionamento serial). O 403 da escrita diz "Modo suporte" também na demo; o botão "Novo cliente" aparece mas a gravação é recusada | `demo-entry.integration` (5: provisão idempotente, recusa escritório real, uso único, sessão só do visitante, recusas), `support-token` e `support-entry` com finalidade, `auth.support-entry` (+2: outro usuário, DEMO para Master), `context.test` com mock; gate do LegisPro: formatação, tipos, lint e build OK; 6 falhas de testes de ambiente (banco paralelo, F4A TZ, robots do SEO) falham igual na `main` (conferido com stash) |
| 2026-11-18 | 047.6 | Ponta a ponta com os dois sistemas locais (LeadForge 3100/4100 no `leadforge_test`; LegisPro `next start` 3102 em banco descartável com o script de provisão) e documentação: `env.example` (LeadForge) e `.env.example`/compose (LegisPro) com `LEGISPRO_DEMO_TENANT_SLUG`; passos da VPS em `docs/servidor-ajustes-pendentes.md` (LegisPro antes da LeadForge); catálogo de reuso | — | Navegador: afiliado sem sessão abre o link e cai em `/painel/dashboard` do LegisPro com a faixa "Modo demonstração"; clientes fictícios visíveis; `POST /api/painel/clientes` → 403; mesma entrada 2ª vez → 409; depois de "Revogar demo" o link vai para `demo-indisponivel?motivo=revoked`. Banco descartável apagado e admin temporário removido do `leadforge_test` |
