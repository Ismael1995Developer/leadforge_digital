# Feature-002 — Metas: início por espaço + visão trimestral/quadrimestre

| Campo        | Valor                                           |
| ------------ | ----------------------------------------------- |
| Status       | Implementada                                    |
| Área         | Back_end / Front_End / database                 |
| Branch       | `feat/metas-inicio-periodos`                    |
| Criado em    | 2026-10-28                                      |
| Responsável  | dono / agente                                   |
| Relacionados | `docs/metas.md` (D11, D12), GOALS.2 / GOALS.7   |

## 1. Objetivo

Evitar que meses anteriores à operação do espaço gerem déficit na meta anual,
e permitir acompanhar o mesmo plano anual em recortes trimestrais e
quadrimestrais — só leitura, sem meta separada por período.

## 2. Escopo

- **Entra:** `SpaceGoalYearConfig.activeFromMonth`; redistribuição ao gravar;
  motor/fechamento/visão anual; seletor Anual|Trimestral|Quadrimestral na UI.
- **Fica de fora:** alvo editável por trimestre/quadrimestre; início global em
  `CompanyInfo`; distribuição MANUAL/sazonalidade (GOALS.9).

## 3. Fluxo atual

Configurações › Metas → `ano-config` PUT → `upsertSpaceGoalYearConfig` →
`planActiveFromRedistribution` + `GoalRevision` ACTIVE_FROM_CHANGED → meses
com peso 0 fora da operação → `requiredMonthTarget` / close / `getGoalYearView`
respeitam pesos → UI agrega com `aggregateGoalPeriod`.

## 4. O que já existe e será reutilizado

| Necessidade | Existente | Decisão |
| ----------- | --------- | ------- |
| Rateio / necessário | `plan.ts`, `engine.ts` | Estender |
| Redistribuição | `redistributeOpenMonths` | Complementar com `planActiveFromRedistribution` |
| Visão anual | `year.ts`, `GoalYearChart` | Estender |
| Guard | `requireGoalsAdmin` | Reusar |

## 5. Arquitetura escolhida

- Persistência: `SpaceGoalYearConfig` + enum `ACTIVE_FROM_CHANGED`.
- Helpers puros: `active-from.ts`, `period.ts`.
- API: `.../metas/ano-config`, query `period`/`index` em `.../metas/[id]/ano`.

## 6. Regras de negócio

Ver D11 e D12 em `docs/metas.md`. Backend é autoridade; UI só formata e
agrega meses já calculados.

## 7. Dados e migrations

`20261028140000_space_goal_year_config` — aditiva.
