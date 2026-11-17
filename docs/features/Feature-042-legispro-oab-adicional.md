# Feature-042 — OAB adicional no LegisPro (cobrada)

| Campo        | Valor                                                                 |
| ------------ | --------------------------------------------------------------------- |
| Status       | Planejada                                                             |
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

| Etapa | Objetivo | Risco |
| ----- | -------- | ----- |
| 042.1 | LeadForge: métrica `djenOabs` no catálogo do Legispro + limite na ponte de entitlements | Médio |
| 042.2 | LegisPro: receber `limits`, lista de OABs no DJEN com bloqueio no backend | Médio |
| 042.3 | LegisPro: tela do cartão do DJEN com lista, contador e atalho para contratar | Baixo |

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
