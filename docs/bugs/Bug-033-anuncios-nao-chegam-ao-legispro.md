# Bug-033 — Anúncios da Gestão SaaS não aparecem no LegisPro

| Campo       | Valor                                                                 |
| ----------- | --------------------------------------------------------------------- |
| Status      | Corrigido no código (sem commit)                                      |
| Gravidade   | S3 — comunicação comercial não chega; nenhum dado ou dinheiro errado  |
| Tipo        | Defeito antigo (nunca foi implementado para o LegisPro)               |
| Área        | Back_end (`lib/saas-announcements`, `lib/saas-quota/account.ts`) + Front_End (rota de máquina) + legispro (painel) |
| Branch      | `fix/bug-033-anuncios-legispro` (LeadForge) e `fix/anuncios-leadforge` (legispro) |
| Aberto em   | 2026-11-16                                                            |
| Relacionado | Feature-019.6 (anúncios), Feature-027.5 (ponte LegisPro → LeadForge)  |

## 1. Relato

O dono configura anúncios em LeadForge Digital › Gestão SaaS › Comunicação e
esperava vê-los em todos os escritórios (tenants) dos clientes no LegisPro.
Nenhum aparece.

## 2. Reprodução

Reproduzido por leitura do código nos dois repositórios (sem dado de produção):

```
# legispro: nenhum consumidor de anúncio
rg -i "anuncio|announcement" legispro/src   → só um campo homônimo em AcoesKanban.tsx (sem relação)

# LeadForge: o único consumidor é o /flow
rg -l "api/flow/anuncios" Front_End/src     → FlowAnnouncements.tsx (FlowShell)
```

Teste que vai reproduzir (vem com a correção): anúncio `products: ["erp_juridico"]`
para uma organização com LegisPro → hoje `listFlowAnnouncements` devolve `[]`.

## 3. Evidências

| Verificação | Resultado |
| ----------- | --------- |
| Tela de cadastro do anúncio | oferece o produto "Legispro" (`SaasComunicacaoView.tsx:41`) |
| Leitura pelo cliente | só `GET /api/flow/anuncios` (`Front_End/src/app/api/flow/anuncios/route.ts`), sessão do LeadForge, exibida no `/flow` |
| LegisPro | nenhuma chamada, componente ou rota de anúncio; o usuário do LegisPro não tem sessão no LeadForge |
| Segmento do cliente | `loadFlowSegment` (`saas-quota/account.ts:140-159`) fixa `productKey = leadforge_flow` e o pacote do **Flow** |
| Escopo original | Feature-019, §1: "anúncios por plano no `/flow`" — LegisPro nunca entrou |

## 4. Causa raiz

Duas falhas somadas:

1. **Não há caminho até o LegisPro.** Os anúncios só são entregues pela rota de
   sessão do LeadForge e só exibidos no `/flow`. O LegisPro é outro app, com
   outro login, e nunca busca nada de anúncio.
2. **O filtro por produto nunca casa com o LegisPro.** `loadFlowSegment`
   (`saas-quota/account.ts:152-158`) sempre responde `leadforge_flow` e o pacote
   do Flow. Um anúncio marcado só para "Legispro" é inelegível em qualquer
   lugar, e um filtro por pacote usa o plano do Flow, não o do LegisPro.

## 5. Correção

Aprovada pelo dono em 2026-11-16, com as novidades incluídas.

**LeadForge** (`fix/bug-033-anuncios-legispro`):

- `loadProductSegment(organizationId, productKey)` (`saas-quota/account.ts`):
  pacote efetivo do produto pedido. `loadFlowSegment` passa a chamá-la com
  `leadforge_flow`, sem mudar o comportamento.
- `rankAnnouncements` (`saas-announcements/select.ts`): todos os elegíveis por
  formato e prioridade. `selectAnnouncements` (o `/flow`) agora pega o 1º de
  cada formato dessa lista, com a mesma regra de antes.
- `listBridgeCommunications` (`saas-announcements/repository.ts`): avisos
  ordenados e novidades, sem a marca de lido, para uma organização num produto.
- `legisproOrganizationForSlug` (`saas-legispro-bridge/organization.ts`):
  extraído da rota da IA (segundo uso) e usado pelas duas rotas da ponte.
- Rota de máquina `GET /api/platform/legispro/comunicacao?tenantSlug=org-<id>`
  (Next, no mesmo lugar da rota da IA; `/api/platform` não é prefixo do Nest).
  Exige `x-platform-secret`, organização vinculada ao `erp_juridico`, rate
  limit de 60/min por organização, `no-store`; falha vira 503 + `logWarn`.
- Sem migration no LeadForge.

**legispro** (`fix/anuncios-leadforge`):

- `src/lib/comunicacao/leadforge.ts`: busca pela ponte (mesma configuração da
  IA), valida com Zod (link só `https`), cache de 5 min por escritório. A falha
  fica 1 min em cache e mantém o último conteúdo bom.
- `AnnouncementReceipt` (migration `20261116120000_announcement_receipts`):
  quem fechou (`dismissed`) ou leu (`read`), por usuário e tenant. Só grava
  ids que a LeadForge publicou para o escritório da sessão.
- `GET/POST /api/painel/comunicacao` (`requireTenant`): lista com as marcas
  do usuário; `dismiss` e `read_news`.
- Painel (`PanelShell`): faixa no topo do conteúdo, cartão no canto, popup só no
  dashboard e botão "Novidades" no cabeçalho, com contador. Sem ponte ou com
  erro, nada aparece e a tela não quebra.

**Testes:**

- O bug não tinha caminho a reproduzir em teste: a rota e a função não existiam.
  O teste novo prova o comportamento que faltava: anúncio só para
  `erp_juridico`, organização com Flow no Basic e LegisPro no Plus. Pela ponte
  ele chega pelo pacote do LegisPro; pelo `/flow` da mesma organização, não
  aparece.
- `announcements.integration.test.ts`: 13/13 (2 novos, incluindo 401 sem
  segredo ou com segredo errado, e 404 para slug inválido ou organização sem
  LegisPro).
- `select.test.ts`: 15/15.
- legispro `comunicacao.test.ts`: 8/8 (URL e segredo, sem ponte, cache por
  escritório, link não-https recusado, falha mantém o último, um por formato,
  id de outro escritório não é gravado).
- Migration aplicada num banco descartável; `migrate diff` contra o schema sem
  diferença.
- Navegador: LegisPro local com ponte simulada (popup no dashboard, faixa,
  cartão, contador e lista de novidades, celular a 390 px; fechar grava e não
  volta ao recarregar).
- O caminho 200 da rota do LeadForge com vínculo real ao produto ficou coberto
  pela função (`listBridgeCommunications`), não pela rota: criar o vínculo exige
  uma oferta publicada inteira no banco de teste.

## 6. Alcance

- Novidades (`listFlowNews`, `kind: NEWS`) têm a mesma limitação; entram na
  mesma correção só se o dono quiser a central de novidades no LegisPro.
- Nenhum dado gravado é afetado; os anúncios já cadastrados passam a aparecer
  no LegisPro assim que a correção for publicada (se estiverem ativos e na
  janela de datas).

## 7. Andamento

| Data | O que aconteceu | PR |
| ---- | --------------- | -- |
| 2026-11-16 | Causa confirmada no código; correção proposta ao dono | — |
| 2026-11-16 | Correção aprovada (com novidades) e implementada nos dois repositórios; testes focados e navegador verdes; sem commit | — |
| 2026-11-16 | Junto, a pedido do dono, no mesmo `PanelShell` do legispro: com a sidebar recolhida, a seta saía em cima do logo; virou uma aba redonda na borda, ao lado do logo, sem mudar o tamanho do logo nem a largura da sidebar (conferido no navegador) | — |

**Para publicar:** o legispro precisa de `migrate deploy` (tabela nova) e das
mesmas `LEADFORGE_BRIDGE_URL`/`LEGISPRO_PLATFORM_SECRET` que a IA já usa. Os
dois lados podem ir em qualquer ordem: legispro novo com LeadForge antigo recebe
404 e não mostra nada; LeadForge novo com legispro antigo não é chamado.
