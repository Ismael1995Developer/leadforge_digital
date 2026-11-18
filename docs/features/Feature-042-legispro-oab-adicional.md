# Feature-042 — OAB adicional no LegisPro (cobrada)

| Campo        | Valor                                                                 |
| ------------ | --------------------------------------------------------------------- |
| Status       | Em execução (042.1 e 042.2 feitas; 042.3 planejada)                   |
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
| 042.1 | LegisPro: `limits.djenOabs` na ponte (PUT e provision), lista de OABs no DJEN com bloqueio 409 no backend, cartão em lista com contador e "Contratar OAB adicional" | Médio | Feita |
| 042.2 | LeadForge: cota `djenOabs` só por extra (o editor oferece), ponte calcula 1 inclusa + extras (teto 5) e envia no provision | Médio | Feita |
| 042.3a | Cobrança: o mesmo extra contratável **de 1 a 4 unidades** | **Alto (dinheiro)** | Planejada (§13) |
| 042.3b | Cobrança: **cobrança imediata proporcional** e liberação na hora; renovação seguinte já soma o valor | **Alto (dinheiro)** | Planejada (§13) |

Com 042.1 e 042.2, o extra "OAB adicional" já funciona pelo motor atual: uma
unidade (+1 OAB, até 2 no total), contratada na LeadForge, vale e é cobrada a
partir da renovação seguinte (regra D26). A 042.3 tira essas duas limitações.

## 10. Validação

Unitários do resolvedor e da ponte; integração do PATCH (limite, 409, tenant);
conferência no navegador.

## 11. Riscos e pontos em aberto

1. Quantas OABs cada plano inclui (Basic, Plus, Premium)?
2. O extra soma +1 OAB por unidade, ou o Master escolhe a quantidade?
3. Busca no DJEN com várias OABs multiplica as chamadas à API pública; conferir
   limite de uso do DJEN antes de liberar números altos.

## 12. Andamento

| Data | Etapa | Entregue | PR | Observação |
| ---- | ----- | -------- | -- | ---------- |
| 2026-11-17 | Plano | Plano escrito, aguarda decisões 1–3 | — | Pedido do dono junto com a 041 |
| 2026-11-17 | Plano | Decisões do dono: todo plano inclui **1 OAB**; cada extra pago soma **+1**; teto de **5 OABs por escritório** (no máximo 4 extras); sem limite conhecido na API do DJEN (o teto de 5 já segura as chamadas) | — | Aprovado para seguir após a 041 |
| 2026-11-17 | Plano | Dono escolheu **quantidade no extra** (o mesmo extra de 1 a 4 vezes) e **cobrança automática na hora** (Pix/cartão), com o valor somado nas mensalidades seguintes; aprovou mexer no motor de cobrança, "com cuidado" | — | Auditoria achou as travas D26 no banco (§13); 042.3 dividida em 3a/3b |
| 2026-11-17 | 042.1 | LegisPro (branch `feat/feature-042-oab-adicional`, empilhada na 043): `djenOabLimit`/`normalizeLimits`, ponte PUT e provision gravam `limits`, DJEN com lista `djen_oabs` (a OAB única antiga vira a 1ª), consulta só dentro do limite, PATCH 409 `OAB_LIMIT`, cartão em lista | — | 10 testes. Um bug de barra invertida gerado por script (`/D/g`) foi pego pelo teste e corrigido |
| 2026-11-17 | 042.2 | LeadForge: `djenOabs` em `ERP_METRICS`, `addonOnlyMetrics` → `catalogMetrics` no editor, `djenOabsFromRights` (1 + extras do módulo de Processos em operação, teto 5) no provision | — | 4 testes. Deploy: a ordem não importa (LegisPro antigo ignora `limits`) |

## 13. 042.3 — quantidade e cobrança imediata (planejada)

### Travas atuais (auditoria de 2026-11-17)

O livro financeiro garante no **banco**, não só no código:

- `saas_addon_insert_guard`: extra nasce `scheduled` e só começa em
  `currentPeriodEnd` (D26, "o vigente não muda");
- `saas_addon_update_guard`: só vira `active` com cobrança **paga** do mesmo
  `periodStart` que traga a linha `addon.<chave>.*`;
- `saas_charge_addon_coverage`: nenhuma cobrança é paga com extra ativo sem a
  linha dele — contado **por chave**;
- índice único `SaasSubscriptionAddon_live_key`: um extra vivo por chave;
- código: `priceChargeWithAddons` deduplica chaves; `settleChangesOnPayment`,
  `endUncoveredAddons` e `addonKeysForRenewal` casam linha × extra por chave;
  a idempotência do pedido é por chave (`changeKey(..., "addon-add", key)`).

### 042.3a — unidades do mesmo extra

- Catálogo: `AddonOffer.maxUnits` (padrão 1; "OAB adicional" = 4), validado
  em `parseAddons`; editor ganha o campo.
- Banco (migration nova, sem editar as antigas): coluna `unit` (1..maxUnits)
  em `SaasSubscriptionAddon`; o índice vivo passa a ser
  `(organizationId, productId, addonKey, unit)`; os triggers de ativação e de
  cobertura contam unidades (`quantity` na linha da cobrança ≥ unidades vivas).
- Preço: uma linha por chave com `quantity` e `amountCents = unitário ×
  quantity` (linhas antigas sem `quantity` valem 1, compatível com o gravado).
- Idempotência: a unidade entra na chave do pedido; corrida é barrada pelo
  índice único (P2002 → resposta idempotente).
- Resolvedor: cada unidade é um `AddonGrant` (`applyAddons` já soma).

### 042.3b — cobrança imediata proporcional

- Nova cobrança avulsa ligada à assinatura, para o restante do período
  vigente: `valor = unitário × dias restantes / dias do período`, arredondado
  para baixo em centavos (decisão adotada; o dono pode trocar por mês cheio).
- Pagamento pelo mesmo checkout (Pix ou cartão); a baixa no webhook ativa a
  unidade com `startedAt = pago em`, e a renovação seguinte já traz a linha.
- Os triggers aceitam `effectiveFromPeriodStart` = início da cobrança avulsa
  só quando ela existe e está paga (D26 continua valendo para o resto).
- Falha de pagamento: a unidade fica `scheduled` para a renovação ou é
  cancelada, sem direito sem cobrança.

### Validação obrigatória

Integração no Postgres real para cada trigger (ativar sem pagar, pagar sem
cobrir, corrida de duas unidades, replay do webhook, estorno); `make check`
completo antes do PR.
