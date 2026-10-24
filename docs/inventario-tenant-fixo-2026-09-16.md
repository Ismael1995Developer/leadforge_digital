# Inventário — tenant fixo e fallback silencioso (2026-09-16)

**Levantamento. Nenhuma substituição em massa foi feita.** O hotfix financeiro
resolveu o próprio módulo e o radar; o restante está mapeado aqui para virar
trabalho separado.

## Os dois problemas, que são diferentes

### A. `const TENANT_ID = "leadforge"`

Constante declarada localmente em cada módulo. Toda consulta fica presa a um
tenant. **69 módulos de produção, 478 usos.**

### B. `getCurrentTenantId()` cai no padrão em silêncio

`Back_end/src/lib/tenant/context.ts` termina em `return getDefaultTenantId()` quando não
acha tenant na sessão nem em `TenantMembership`. Quem chama não distingue
"resolvi o tenant" de "não achei e assumi `leadforge`".

É o mesmo defeito do (A), só que móvel: em vez de uma constante visível, um
padrão escondido no fim de uma função.

## Classificação por risco

### Risco ALTO — dinheiro ou dado confidencial

| Módulo | Situação |
|---|---|
| `financeiro/*` | **RESOLVIDO** — `assertFinanceTenantId`, sem fallback; ausência de tenant é recusa |
| `dashboard/radar` | **RESOLVIDO** — recebe o tenant de `getMeuDia` |
| `precifica/*` (5 arquivos) | **ABERTO** — `TENANT_ID` fixo; custo/hora embute folha (exposição já restrita, tenant não) |
| `cobranca`, `pagamentos` | **ABERTO** — fluxo de cobrança e gateway |
| `contratos`, `propostas` | **ABERTO** — valores contratados |
| `jornada/finance` | **ABERTO** — custo de mão de obra; rotas já são `requireMasterAdmin()` |
| `acessos` | **ABERTO** — Cofre de Acessos (segredos de cliente) |

### Risco MÉDIO — dado de cliente

`clientes`, `crm/idle-sweep`, `comercial/*`, `onboarding`, `notificacoes`,
`integracoes/ingest`, `intake/*`, `sitePackages`, `retencao`, `cupons`.

### Risco BAIXO — configuração e conteúdo do próprio tenant

`arquivos`, `automacoes`, `bio-instagram`, `calendario-editorial/*`,
`campanhas/*`, `cartoes`, `checklist-templates`, `clientLogos`, `empresa`,
`external-addons/*`, `ferramentas`, `n8n/client`, `planejamento-editorial`,
`projetos/*`, `provaSocial`, `dashboard/kpis`.

## Por que NÃO fazer a troca em massa

1. **Nem todo chamador tem sessão.** Crons, webhooks e rotinas em lote chamam
   os mesmos repositórios. Trocar por `getCurrentTenantId()` ali só moveria o
   fallback silencioso para dentro da função.
2. **O padrão certo depende do caminho.** O Financeiro usa duas portas
   explícitas (`assertFinanceTenantId` para requisição, `systemFinanceTenantId`
   para automação). Replicar isso exige decidir, módulo a módulo, qual das duas
   vale — não é achar-e-substituir.
3. **478 usos.** Uma troca cega quebraria fluxos de cobrança e contrato sem que
   nenhum teste atual reclamasse, porque hoje só existe um tenant de verdade.

## Recomendação

**Regra proposta:** nenhuma rota que devolva dinheiro ou dado confidencial pode
depender de tenant não verificado. Onde há sessão, o tenant é resolvido no
guard e desce por parâmetro; onde não há, a função de sistema é chamada pelo
nome, para que o padrão seja uma decisão visível.

**Ordem sugerida**, do mais exposto ao menos:

1. `precifica/*` — tem dado derivado de folha. Precisa das duas portas, porque
   o cron mensal de recálculo roda sem sessão.
2. `cobranca` + `pagamentos` — dinheiro em trânsito; o webhook já resolve
   tenant pela conta de canal (`resolveTenantIdForChannelAccount`), então o
   padrão existe e falta aplicar.
3. `acessos` — segredos; a rota já é restrita, o escopo é que é fixo.
4. `contratos` + `propostas`.
5. O resto, por módulo, sem pressa.

**Sobre `getCurrentTenantId()`:** não remover o fallback globalmente — há
chamadores legítimos que dependem dele durante o rollout multi-tenant. O
caminho é o mesmo do Financeiro: quem lida com dado sensível deixa de chamá-lo
e passa a receber o tenant já conferido. Medir antes: hoje ele é chamado por
`ownership.ts` (que alimenta todos os guards administrativos) e por
`dashboard/repository.ts`.

## Fora de escopo declarado

Este inventário não propõe migration nem altera comportamento. É insumo para
um trabalho próprio, a ser priorizado separadamente do hotfix financeiro.
