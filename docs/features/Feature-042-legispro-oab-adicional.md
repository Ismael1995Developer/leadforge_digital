# Feature-042 — OAB adicional no LegisPro (cobrada)

| Campo        | Valor                                                                 |
| ------------ | --------------------------------------------------------------------- |
| Status       | Entregue no código (042.1/042.2 mergeadas; 042.3 em PR)            |
| Área         | Back_end/lib (catálogo e ponte) + repositório `legispro`              |
| Branch       | `feat/feature-042-legispro-oab-adicional`                             |
| Criado em    | 2026-11-17                                                            |
| Responsável  | dono (pedido) / Claude (execução)                                     |
| Relacionados | Feature-041, Feature-029 (extras contratáveis), Feature-024.9 (ponte) |

## 1. Objetivo

Em Configurações → Publicações e intimações, o escritório hoje busca o DJEN
por **uma** OAB. Passa a poder cadastrar OABs adicionais. Cada OAB além das
incluídas no plano é um recurso extra cobrado, com valor definido pelo Master
na LeadForge (aba Planos → Recursos extras).

## 2. Escopo

- **Entra:** métrica "OABs monitoradas" no catálogo do Legispro; extra "OAB
  adicional" (`stack: add`) com preço do Master; a ponte de entitlements leva
  o limite de OABs ao LegisPro; lista de OABs no cartão do DJEN com bloqueio
  no backend acima do limite e atalho para "Upgrade e serviços extras".
- **Fica de fora:** contratar dentro do LegisPro (segue na LeadForge, como na
  041); OAB dos advogados usada pelo SIJ (já é por usuário, sem cobrança).

## 3. Fluxo atual

- DJEN: `legispro/src/app/api/painel/integracoes/djen/route.ts` grava UMA OAB
  (`setSetting(DJEN_KEYS.numero/uf)`); `getConfiguredOab` lê.
- Ponte de entitlements: `legispro/src/app/api/platform/tenants/[slug]/entitlements/route.ts`
  aceita só `{ modules }`.
- Catálogo: `AddonOffer` com `metric`/`amount` (`saas-catalog/types.ts`),
  métricas do Legispro em `saas-catalog/labels.ts` (`ERP_METRICS`), resolvedor
  soma extras (`resolve.ts`, `applyAddons`).

## 4. O que já existe e será reutilizado

| Necessidade | Existente | Decisão |
| --- | --- | --- |
| Extra com preço do Master | `AddonOffer` + editor "Recursos extras" (029.2) | Usar; só falta a métrica |
| Somar a cota do extra | `applyAddons` em `resolve.ts` | Usar |
| Levar direito ao LegisPro | ponte de entitlements (`sync.ts`, rota PUT) | Estender com `limits` |
| Tela de contratação | "Upgrade e serviços extras" (041) | Usar como destino do atalho |

## 5. Arquitetura escolhida

A LeadForge resolve o limite (plano + extras) e o envia pela ponte que já
existe; o LegisPro grava em `Tenant.entitlements.limits.oabs` e valida no
PATCH do DJEN. Alternativa descartada: o LegisPro perguntar à LeadForge a cada
gravação (acopla a disponibilidade da LeadForge à configuração do escritório).

## 6. Regras de negócio

- Limite calculado só na LeadForge; o LegisPro nunca aceita o valor do
  navegador.
- Acima do limite: 409 com mensagem e link para contratar; nada é gravado.
- Extra encerrado ou plano rebaixado: OABs acima do limite ficam inativas (não
  apagadas) e o DJEN busca só as do limite, na ordem de cadastro.

## 7. Dados e migrations

LegisPro: guardar a lista de OABs do DJEN (hoje são duas chaves de setting).
Opções a decidir no 042.1: JSON em setting ou tabela `DjenOab` com soft delete.
LeadForge: sem migration (métrica e extra moram no snapshot do catálogo).

## 8. Segurança

Rota de máquina já autenticada por `x-platform-secret`; PATCH do DJEN segue
`requireAdmin` + tenant; Zod na lista; limite validado no servidor.
Dinheiro: o preço e a cobrança são da LeadForge (motor de mudanças da 029.3).

## 8.1 UX/UI e performance

Cartão do DJEN com lista de OABs (adicionar/remover), contador "2 de 3 OABs
do plano" e, no limite, botão "Contratar OAB adicional" para a tela da 041.

## 9. Etapas de entrega

Revisadas em 2026-11-17, depois das decisões do dono (§12):

| Etapa | Objetivo | Risco | Situação |
| ----- | -------- | ----- | -------- |
| 042.1 | LegisPro: `limits.djenOabs` na ponte (PUT e provision), lista de OABs no DJEN com bloqueio 409 no backend, cartão em lista com contador e "Contratar OAB adicional" | Médio | Feita (legispro#41) |
| 042.2 | LeadForge: cota `djenOabs` só por extra (o editor oferece), ponte calcula 1 inclusa + extras (teto 5) e envia no provision | Médio | Feita (#597) |
| 042.3a | Cobrança: o mesmo extra contratável **até `maxUnits` vezes** (OAB: 4) | **Alto (dinheiro)** | Feita (§13) |
| 042.3b | Cobrança: extra marcado **"cobrar proporcional e liberar na hora"** vale já, com a parte proporcional paga à parte; renovação seguinte soma o valor | **Alto (dinheiro)** | Feita (§13) |

## 10. Validação

- 042.1/042.2: unitários da ponte e do limite; integração do PATCH (limite,
  409, tenant).
- 042.3: integração no Postgres real (`self-service.integration.test.ts`,
  bloco "042.3") — ativar sem pagar é recusado pelo banco, webhook repetido
  não ativa duas vezes, duplo clique devolve o mesmo pedido, várias unidades
  até o máximo, renovação soma as pagas em quantidade e cancela a não paga,
  Pix atrasado de unidade cancelada não ativa, unidade acima do máximo e linha
  com quantidade sem o valor certo são recusadas pelo banco. Toda a cobrança,
  pagamentos, IA, catálogo, cadastro e ponte em série: 61 arquivos, 825 testes.
- Tela: `FlowExtras.test.tsx` (vale já + pedido de pagamento; máximo de
  unidades). Não conferida no navegador com assinatura real.

## 11. Riscos e pontos em aberto

1. **Pix pago depois da renovação.** A unidade imediata não paga até a
   renovação é cancelada com o pedido. Se o Pix desse pedido for pago depois,
   a baixa não acontece (pedido não está aberto) e o pagamento aparece na
   conciliação como aprovado sem baixa — estorno manual, como já acontece com
   os pedidos avulsos.
2. **Arredondamento.** A parte proporcional é arredondada para baixo em
   centavos; abaixo de R$ 1,00 (fim de período) não há cobrança na hora e a
   unidade entra só na renovação.
3. **Remover uma unidade ativa** segue a regra de sempre: vale até o fim do
   período pago e sai da próxima cobrança; a parte proporcional já paga não
   é devolvida.

## 12. Andamento

| Data | Etapa | Entregue | PR | Observação |
| ---- | ----- | -------- | -- | ---------- |
| 2026-11-17 | Plano | Plano escrito, aguarda decisões 1–3 | — | Pedido do dono junto com a 041 |
| 2026-11-17 | Plano | Decisões do dono: todo plano inclui **1 OAB**; cada extra pago soma **+1**; teto de **5 OABs por escritório** (no máximo 4 extras); sem limite conhecido na API do DJEN (o teto de 5 já segura as chamadas) | — | Aprovado para seguir após a 041 |
| 2026-11-17 | Plano | Dono escolheu **quantidade no extra** (o mesmo extra de 1 a 4 vezes) e **cobrança automática na hora** (Pix/cartão), com o valor somado nas mensalidades seguintes; aprovou mexer no motor de cobrança, "com cuidado" | — | Auditoria achou as travas D26 no banco (§13); 042.3 dividida em 3a/3b |
| 2026-11-17 | 042.1 | LegisPro: `djenOabLimit`/`normalizeLimits`, ponte PUT e provision gravam `limits`, DJEN com lista `djen_oabs` (a OAB única antiga vira a 1ª), consulta só dentro do limite, PATCH 409 `OAB_LIMIT`, cartão em lista | legispro#41 | 10 testes. Um bug de barra invertida gerado por script (`/D/g`) foi pego pelo teste e corrigido |
| 2026-11-17 | 042.2 | LeadForge: `djenOabs` em `ERP_METRICS`, `addonOnlyMetrics` → `catalogMetrics` no editor, `djenOabsFromRights` (1 + extras do módulo de Processos em operação, teto 5) no provision | #597 | 4 testes. Deploy: a ordem não importa (LegisPro antigo ignora `limits`) |
| 2026-11-18 | 042.3 | Migration `20261206120000_saas_addon_units_immediate` + motor de cobrança (unidades e cobrança imediata) + editor + tela do cliente | — | Desvios no caminho, todos achados pelos testes antigos: (1) a cobrança imediata ficou **opcional por extra** (sem isso, todo extra passaria a cobrar na hora — mudança não pedida); (2) a cotação continua respondendo para extra já no máximo, a recusa fica no pedido (contrato antigo); (3) o índice "uma contratação agendada por chave" caiu, substituído pelo índice por unidade + lock da assinatura. Revisão própria antes do gate achou e corrigiu, com teste que reproduz: (4) ativação na renovação comparava o NÚMERO da unidade com a quantidade paga — com unidade cancelada no meio, uma unidade paga nunca ativaria; virou CONTAGEM (código e trigger); (5) Pix pago de unidade já cancelada marcava o pedido como pago sem entregar — a baixa agora recusa e a assinatura encerrada cancela o pedido aberto. Um script de edição corrompeu a migration (`$'` no texto novo do `String.replace` do JS insere o resto do arquivo); a migration foi reescrita inteira e validada no Postgres |

## 13. 042.3 — unidades e cobrança imediata (implementada)

### Travas que existiam (auditoria de 2026-11-17)

O livro financeiro garante no **banco**, não só no código:

- `saas_addon_insert_guard`: extra nasce `scheduled` e só começa em
  `currentPeriodEnd` (D26, "o vigente não muda");
- `saas_addon_update_guard`: só vira `active` com cobrança **paga** do mesmo
  `periodStart` que traga a linha `addon.<chave>.*`;
- `saas_charge_insert_guard`: linha de extra = preço unitário, sem repetição;
- `saas_charge_update_guard` (`saas_charge_addon_coverage`): nenhuma cobrança
  é paga com extra ativo sem a linha dele — contado **por chave**;
- índices únicos `SaasSubscriptionAddon_live_key` (um vivo por chave) e
  `SaasSubscriptionChange_one_scheduled_addon` (uma contratação agendada por
  chave);
- `SaasCharge @@unique([subscriptionId, periodStart])`: uma cobrança por
  período (por isso a parte proporcional não pode ser outra `SaasCharge`).

### O que mudou

Migration `20261206120000_saas_addon_units_immediate` (aditiva; as funções
são as versões vigentes — 20261204, 20261110, 20261108 — com só os trechos
marcados "042.3" alterados):

- `SaasSubscriptionAddon.unit` (1..10) e `.activation`
  (`renewal`|`immediate`); índice vivo por **unidade**; índice de contratação
  agendada por chave removido.
- `SaasServiceOrder.addonId` (único, FK): o pedido avulso da parte
  proporcional da unidade; "um pedido aberto por serviço" só vale sem
  `addonId`.
- Insert do extra: `immediate` só em extra com `immediate: true` no snapshot e
  começando em `currentPeriodStart`; `unit` ≤ `maxUnits`.
- Ativação: `immediate` exige o pedido da unidade **pago**; `renewal` exige
  cobrança paga do período com `quantity` ≥ unidade.
- Cobrança: linha de extra aceita `quantity` (1..10); valor = unitário ×
  quantidade; unidades contratadas ≥ quantidade; cobertura conta unidades.

Código:

- Catálogo: `maxUnits` (só extra de cota) e `immediate`; editor com "Máximo
  por cliente" e "Cobrar proporcional e liberar na hora"; oferta pública expõe
  os dois. Chave `addon_proration` reservada.
- Preço: `priceChargeWithAddons` agrupa unidades numa linha com `quantity`
  (uma unidade continua sem o campo); `prorateAddonCents` (BigInt, para baixo,
  mínimo R$ 1,00).
- Cotação (hash v2): `activation` e `immediateCents` entram no que o cliente
  aceita; o servidor refaz e confere.
- `scheduleAddon`: próxima unidade livre até `maxUnits`; com a parte
  proporcional, cria a unidade `immediate` e o pedido avulso na mesma
  transação; duplo clique devolve o mesmo pedido.
- Baixa do pedido (`settleSaasServiceOrderFromApprovedPayment`): na mesma
  transação ativa a unidade e aplica a contratação; depois do commit avisa o
  LegisPro (limite novo de OABs).
- Renovação: soma as unidades vivas em quantidade; cancela a unidade imediata
  não paga (com o pedido e a contratação); paga ativa por unidade; unidade
  ativa sem cobertura é encerrada a partir da de número mais alto.
- Remoção: tira primeiro a unidade ainda não paga (cancela o pedido aberto),
  senão agenda a saída da ativa de número mais alto.
- Tela do cliente (`FlowExtras`): "Contratado × N", "Contratar mais um" até o
  máximo, "Vale já" com o valor proporcional e ida ao pagamento.
