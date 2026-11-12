# Feature-018 — CRM "SaaS" interno e painel de planos

| Campo        | Valor                                                                                       |
| ------------ | ------------------------------------------------------------------------------------------- |
| Status       | Aprovada (2026-11-10); 018.1 em PR                                                          |
| Área         | Back_end + Front_End / database: uma migration aditiva (D-1)                                |
| Branch       | `feat/feature-018-1-…`, uma por etapa                                                       |
| Criado em    | 2026-11-10                                                                                  |
| Responsável  | proprietário (pedido) / Sonnet (execução por etapa)                                         |
| Relacionados | Feature-011, 012, 015, 017 (seções 017.2 e 017.3); `docs/architecture.md` (CRM, ciclo de vida SaaS) |

## 1. Objetivo

A equipe da **agência** passa a acompanhar, dentro do CRM que já usa, as
organizações que entram no LeadForge Flow: um CRM "SaaS" escolhido no mesmo
seletor de Prospecção e Aquisição Digital, na mesma tela e aba. E o painel
administrativo de SaaS (hoje só de consulta) ganha as ações de gestão: ajustar
valores, planos e módulos do catálogo e conceder pacotes.

## 2. Escopo

- **Entra:**
  - CRM "SaaS" interno: uma pipeline nova no espaço da agência, com negócios
    criados e movidos a partir dos fatos do ciclo de vida da organização.
  - Painel (`/dashboard/configuracoes/saas`): editar oferta (preço, limites,
    módulos) por **nova versão publicada**, conceder/encerrar pacote e
    complemento, com trilha.
- **Fica de fora:**
  - **CRM por organização SaaS** (cada cliente com o próprio CRM no tenant dele,
    com cotas e equipe): é a 017.3 do plano da Feature-017. **Não está feita**:
    `rotas-tenant-scoped.txt` está vazia e nenhum controller usa
    `@TenantScoped` (verificado em 2026-11-10). Segue planejada, separada.
  - **Código do ERP Jurídico (`erp-juridico/`):** não é tocado. O CRM "ERP
    Jurídico" desta feature é só uma pipeline de vendas do produto no CRM da
    agência (decisão D-2).
  - Cobrança real e cadastro público: seguem desligados.

## 3. Fluxo atual

- CRM: `Pipeline` e `PipelineStage` por `(tenantId, space)`
  (`schema.prisma:2254`), vários por espaço, com seletor em `CRMBoard`. O
  `Deal` já tem `pipelineId`/`stageId`; `Deal.stage` é espelho derivado.
  Etapa do CRM é **projeção** dos fatos, nunca fonte de verdade (memória do
  projeto: `loadLifecycleFacts`).
- SaaS: organização, produto, módulo, oferta versionada e pacote em
  `lib/saas-catalog` (`publishOfferVersion`, `assignSimulatedPackage`,
  `grantAddon`, `bindOrganizationProduct`, `loadEffectiveRights`). A API Nest
  `saas-catalog.controller.ts` só tem `GET catalogo`, `GET organizacoes` e
  `GET organizacoes/:id`; a tela `configuracoes/saas` é somente leitura
  (Feature-012).
- A provisão da organização (`saas-signup/provision.ts`, 017.2) não cria
  nenhum registro no CRM.

## 4. O que já existe e será reutilizado

| Necessidade | Existente encontrado | Decisão |
| ----------- | -------------------- | ------- |
| Seletor de CRM, quadro, cartão, detalhe | `CRMBoard`, `DealCard`, `DealDetail`, `Pipeline` | **Usar.** O CRM "SaaS" é uma pipeline, não uma tela nova |
| Semente de etapas | `PROSPECTION_STAGE_SEED` em `crm/pipelines/repository.ts` | **Estender** com uma semente SaaS, mesmo padrão de slug |
| Estado da organização | `loadEffectiveRights`, `getOrganizationAdminView` | **Usar** como fato; a etapa é projeção |
| Mudança de oferta | `publishOfferVersion`, `assertPublishableOffer`, `parseOfferPricing`, `assertPromotionWindow` | **Usar.** Editar = publicar nova versão; versão antiga é congelada |
| Pacote e complemento | `assignSimulatedPackage`, `grantAddon` | **Usar** atrás de endpoint admin |
| Painel e tela de organização | `configuracoes/saas` e `[id]` | **Estender** com ações; sem tela paralela |
| Guard e trilha | `requireAdmin`, `logCommercialEvent`, `handleApiError` | **Usar** |

## 5. Arquitetura escolhida

- **Onde mora:** regra em `Back_end/src/lib/saas-crm/` (projeção
  organização→negócio) e `lib/saas-catalog` (já existente); borda em
  `Back_end/src/saas-catalog/` (endpoints admin novos no controller existente);
  tela em `Front_End/src/components/panel/saas/` (ou a pasta atual da tela).
- **CRMs no seletor (D-2):** duas pipelines novas no espaço `marketing` da
  agência: **SaaS Gestão** e **ERP Jurídico**. SaaS Gestão é semeada com as
  etapas abaixo. Cada organização tem **no máximo um** negócio nela (idempotente).
  Etapas (projeção do estado, nunca arrastadas à mão para mudar o plano):
  `Cadastro` → `Free ativo` → `Plus` → `Premium` → `Em risco` (suspensa/
  vencida) → `Cancelada`. Mover manualmente só reordena a atenção da equipe;
  a etapa volta a ser recalculada pelos fatos.
- **Gatilhos:** ao concluir a provisão e a cada mudança de pacote/estado, uma
  função `syncOrganizationDeal(orgId)` recalcula a etapa. Falha dela **nunca**
  derruba a provisão nem a cobrança: vira pendência na trilha.
- **Peça nova:** coluna `Deal.saasOrganizationId` (nula, **FK `Restrict`**
  para `SaasOrganization`, única por `(tenantId, space, saasOrganizationId)`
  em índice parcial). Mudou de soft-FK para FK real na execução: a organização
  nunca é apagada e a FK barra id inventado. Equivalente existente: `clientId`
  exigiria criar um `Client` da agência por organização (mistura cadastro de
  cliente com conta SaaS) e `source` não é identidade. Ver D-1.
- **Endpoints novos (todos `requireAdmin` da agência, nunca opt-in de tenant
  SaaS):** `POST organizacoes/:id/pacote`, `POST organizacoes/:id/complemento`,
  `POST ofertas/:id/versoes` (publica nova versão), `PUT modulos/:id`.
- **Alternativas descartadas:** tabela de "lead SaaS" separada (duplica Deal);
  tela de CRM própria (duplica `CRMBoard`); editar oferta no lugar (quebra
  snapshots congelados).

## 6. Regras de negócio

- Preço, limite e módulo vêm **sempre** do servidor; a tela só envia a
  intenção. Toda oferta publicada passa por `assertPublishableOffer`.
- Alteração de oferta vale **do próximo período** (D32); quem já assinou
  mantém a versão congelada. Nada é apagado em downgrade (D42).
- Etapa do CRM é calculada dos fatos; um clique manual não muda plano,
  cobrança nem direito.
- Um negócio por organização; criação repetida (duplo clique, reprocesso)
  devolve o existente.
- Organização cancelada permanece como negócio `Cancelada`, nunca excluída
  (soft delete).

## 7. Dados e migrations

Uma migration aditiva: `Deal.saasOrganizationId TEXT NULL` + índice único
parcial `(tenantId, space, saasOrganizationId) WHERE saasOrganizationId IS NOT
NULL` e `down.sql`. Sem backfill automático em lote: um comando administrativo
idempotente cria o negócio das organizações já existentes. Negócios atuais não
mudam. Sem outra tabela.

## 8. Segurança

- **Guard:** `requireAdmin` + espaço/tenant da agência em todos os endpoints
  novos; usuário de organização SaaS recebe 403 (já garantido pela I.2/I.3 e
  conferido em teste).
- **Tenant e espaço:** o negócio mora no tenant da agência; a organização é
  referenciada por id, nunca pelo corpo. Nenhum dado de A aparece para B: a
  tela lista só para a agência.
- **Dinheiro:** valores validados no servidor; publicação por transação;
  idempotência por chave da operação; trilha com autor, antes e depois.
- **Automação:** o negócio SaaS **não** dispara n8n, Meta ou e-mail comercial
  (caminho próprio, sem `triggerAutomationsByType`); espião no teste.
- **Dados pessoais:** nenhum dado de cliente final em log.
- **Segredos, webhook, rota pública:** não se aplica.

## 8.1 UX/UI e performance

Sem tela fictícia: o CRM reutiliza `CRMBoard` (a pipeline "SaaS" aparece no
seletor existente). O painel ganha formulários dentro das telas atuais, com
estados carregando/vazio/erro/sucesso, confirmação em ação que muda plano ou
valor e rótulos que mostram "vale a partir de <data>". Listagem paginada; o
sincronizador faz uma consulta por organização, sem N+1.

## 9. Etapas de entrega

| Etapa | Objetivo | Arquivos prováveis | Risco | Critério de aceite |
| ----- | -------- | ------------------ | ----- | ------------------ |
| 018.1 | Migration `Deal.saasOrganizationId` + pipelines "SaaS Gestão" e "ERP Jurídico" | `schema.prisma`, migration `20261114120000_…`, teste de integração | Baixo | Pipelines aparecem no seletor; negócios e funis atuais iguais |
| 018.2 | `syncOrganizationDeal` ligado à provisão e a mudanças de pacote; comando de backfill | `lib/saas-crm/*`, `saas-signup/provision.ts` | Médio | Provisão repetida e simultânea gera 1 negócio; falha não derruba provisão; sem automação da agência |
| 018.3 | Endpoints admin: pacote, complemento | `saas-catalog.controller.ts`, `lib/saas-catalog` | Alto (dinheiro) | Idempotente; trilha; 403 para não-agência |
| 018.4 | Endpoints admin: nova versão de oferta e módulos | idem | Alto | Versão antiga congelada; vale no próximo período; `assertPublishableOffer` |
| 018.5 | **Absorvida pela Feature-019.3** (aba Planos da Gestão SaaS, 2026-11-11). Tela do painel: ações (pacote, complemento, oferta, módulos) | `configuracoes/saas/**` | Médio | Visto no navegador; estados e confirmação |

## 10. Validação

Focados por etapa. Integração com Postgres de teste: idempotência e corrida
(`Promise.all`, `connection_limit=3`), IDOR e 403 para usuário de organização,
espião de automação, contagem de `Invoice`/`Payment` antes e depois. Navegador
na 018.5. Gate completo (`make check`) uma vez por PR; mudança só de documento
dispensa.

## 11. Riscos e pontos em aberto

- **D-1 (aprovada 2026-11-10):** coluna `Deal.saasOrganizationId`, migration
  aditiva.
- **D-2 (aprovada 2026-11-10):** dois CRMs novos, "ERP Jurídico" e "SaaS
  Gestão"; etapas pelas sugestões, ajustáveis depois pelo dono em
  Configurações › CRM › Pipelines.
- **D-3 (aprovada 2026-11-10):** só o **Master** edita oferta, preço e módulos
  (018.3 e 018.4).
- **Categoria das etapas pagas (a revisar):** Plus e Premium usam a categoria
  `WON`. Mover um negócio para `WON`/`LOST` na tela dispara n8n e Meta Purchase
  da agência (`crm/repository.ts`). **Critério de aceite da 018.2:** negócio com
  `saasOrganizationId` nunca dispara efeito da agência, nem por clique manual.
  A 018.2 vem antes de qualquer negócio SaaS existir.
- 017.3 (CRM por organização) e o CRM do ERP Jurídico continuam fora; esta
  feature não os bloqueia nem depende deles.
- Cobrança real segue desligada: "conceder pacote" aqui é registro, não
  cobrança.

## 12. Andamento

| Data | Etapa | Entregue | PR | Observação |
| ---- | ----- | -------- | -- | ---------- |
| 2026-11-10 | Plano | Auditoria e plano escritos | — | Aguardando aprovação e D-1 a D-3 |
| 2026-11-10 | 018.1 | Migration aditiva `20261114120000_crm_saas_gestao_erp_juridico` (coluna, FK, índice parcial único, 2 pipelines, 6 + 7 etapas, `down.sql`); schema +8 linhas; 7 testes de integração (executam o `.sql` real, idempotência, isolamento, índice) | — | Aplicada só no `leadforge_test` (2.507 pipelines de tenants sintéticos velhos removidas de lá; `leadforge` mantém as 2). Sem drift. 322 testes de CRM verdes. ERP Jurídico (`erp-juridico/`) não tocado. Ollama não usado |
| 2026-11-10 | 018.2 | `lib/saas-crm/` (`stage.ts` regra pura, `pipeline.ts` garante a pipeline por código, `sync.ts` sincronizador com advisory lock por organização, versão `Safe` que nunca lança, backfill `syncAllOrganizationDeals`); gancho após o commit da provisão; job `saas-crm-sincronizar` (de hora em hora); evento `saas.crm_sync_failed`; travas: `notifyDealAutomation` e `idle-sweep` ignoram negócio com `saasOrganizationId`. 11 testes unitários + 8 de integração (negócio único, corrida, Plus→Cancelada, falha isolada, espiões de n8n/Meta) | — | Não ligado a billing: transições fora da provisão convergem pelo job (até 1 h). Os ganchos imediatos de pacote entram na 018.3. Ajuste de teste da 017.2 (prefixo de título colidia). `make check` completo verde. Ollama não usado |
| 2026-11-10 | 018.3 | `lib/saas-catalog/admin-grants.ts` (`adminAssignPackage`, `adminGrantAddon`) e `POST /api/painel/saas/organizacoes/:id/pacote` e `/complemento`, só Master (`requireMasterAdmin`, D-3); Zod estrito (corpo com `organizationId`, `moduleSnapshot` ou estado de billing é 400); organização e versão vêm do banco, o módulo do snapshot congelado; advisory lock por organização + `saasTransaction`; pacote idempotente por estado, complemento pela chave única (chave de outra organização é 409 e nada vaza); 409 se há assinatura paga em vigor (evita estado híbrido); autor em `SaasGrantEvent.payload.actorId`; `syncOrganizationDealSafe` após o commit, sem derrubar a concessão. Sem migration. 7 testes de integração novos | — | Padrão de segurança (`cybersecurity/padrao-de-seguranca.md`): guard explícito (cumpre), valor/permissão decididos no servidor (cumpre), idempotência e transação (cumpre), sem dado pessoal em log (cumpre); concessão é registro simulado, sem cobrança. Sem lacuna SEC nova. Ollama não usado |
| 2026-11-11 | 018.4 | `offer-patch.ts` (parte pura: aplica um patch de preço e cotas sobre o snapshot publicado e revalida tudo com o parse da publicação), `offer-editing.ts` (`getOfferDraft`, `publishNextOfferVersion`), `GET /api/painel/saas/ofertas/:productKey/atual` e `POST …/versoes`, só Master. Editar = publicar NOVA versão imutável; a anterior e quem a contratou não mudam. Preço sempre `internal_test` (D6; `approved` não se edita); só cota de módulo/métrica que já existem (sem inventar módulo, métrica, pacote ou campo; Zod estrito com `partialRecord`); versão-base precisa ser a última publicada (409), lock por produto (corrida: um 200 e um 409), recusa publicação sem mudança, motivo obrigatório; trilha `saas.offer_published` com autor, motivo e as mudanças. Publicar é INERTE: não libera para o cadastro nem migra ninguém (fluxos da Feature-015, fechados em produção). Sem migration. 11 testes unitários + 6 de integração | — | Achado: o catálogo da Feature-012 não devolve o snapshot comercial e a tela `configuracoes/saas` é só de consulta, sem campo de preço; o editor é a 018.5. Módulos novos por pacote ficam fora (mexem no direito de quem já assina). Preço `approved` depende da decisão D6 do proprietário. Ollama não usado |
