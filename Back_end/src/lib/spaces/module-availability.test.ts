/**
 * Regra aprovada: **todo Space operacional disponibiliza os módulos
 * existentes**; o Space Pessoal (`particular`) é a exceção deliberada.
 *
 * Este arquivo é a trava da regra. Sem ele, o próximo módulo nasce ligado só
 * no espaço de quem o escreveu e a regra volta a se perder — que é exatamente
 * como a matriz chegou torta até aqui (CRM só em marketing, Projetos sem
 * marketing, Relatórios só em MyFamily).
 *
 * O que este arquivo NÃO afirma: que disponibilizar módulo concede acesso.
 * Quem autoriza continua sendo o guard de cada domínio (papel + tenant +
 * espaço) — ver `financeiro/authz.showFinance.test.ts` e
 * `clientes/comercial.integration.test.ts`. Aqui se prova só a VISIBILIDADE.
 */

import { describe, it, expect } from "vitest";
import { SPACE_IDS, SPACES, getSpace } from "./config";
import type { SpaceConfig, SpaceId } from "./config";

/** Spaces de trabalho. `particular` fica fora por decisão do proprietário. */
const OPERACIONAIS: SpaceId[] = ["marketing", "solar", "myfamily"];
const PESSOAL: SpaceId = "particular";

/**
 * As chaves que representam DISPONIBILIDADE DE MÓDULO — uma área do painel
 * que a pessoa abre. Deliberadamente não inclui as chaves de COMPORTAMENTO
 * (`showProjects` troca o board, `showFinanceDashboard` troca o Dashboard,
 * `showAssignee`/`showTaskCategoryFields`/`showTaskDateShortcuts` mudam
 * formulário, `requireClientForOperationalTasks` é regra de validação) nem as
 * de POLÍTICA FINANCEIRA (`runsSyncedBilling`, `showProfitDistribution`),
 * que ligam efeito externo e são decididas espaço a espaço.
 */
const MODULOS: (keyof SpaceConfig)[] = [
  "showClients",
  "showCommercial",
  "showCrm",
  "showFinance",
  "showBillPlanning",
  "showCreditCards",
  "showAccessVault",
  "showAutomations",
  "showCampaigns",
  "showProspecting",
  "showJourney",
  "showProjectWorkspace",
  "showFiles",
  "showMeetings",
  "showReports",
  "showTickets",
];

describe("todo Space operacional dispõe dos módulos existentes", () => {
  for (const id of OPERACIONAIS) {
    for (const modulo of MODULOS) {
      it(`${id} → ${modulo}`, () => {
        expect(getSpace(id)[modulo]).toBe(true);
      });
    }
  }
});

describe("Space Pessoal é a exceção — não ganha módulo por simetria", () => {
  it("particular mantém o recorte enxuto de finanças pessoais", () => {
    const p = getSpace(PESSOAL);
    expect(p.showClients).toBe(false);
    expect(p.showCommercial).toBe(false);
    expect(p.showCrm).toBe(false);
    // O que ele tem é o de finanças/organização pessoal.
    expect(p.showFinance).toBe(true);
    expect(p.showCreditCards).toBe(true);
  });

  it("Gastos Variáveis é módulo só do Pessoal (decisão do dono, Feature-007)", () => {
    const comGastos = SPACE_IDS.filter((s) => getSpace(s).showVariableExpenses);
    expect(comGastos).toEqual([PESSOAL]);
  });
});

describe("Tickets — mesmo tenant, isolamento por Space", () => {
  it("todo Space operacional tem Tickets", () => {
    const comTickets = SPACE_IDS.filter((s) => getSpace(s).showTickets);
    expect(comTickets).toEqual(OPERACIONAIS);
  });

  it("Tickets faz parte da matriz de módulos", () => {
    expect(MODULOS).toContain("showTickets");
  });
});

describe("política financeira não é inferida de disponibilidade de módulo", () => {
  /**
   * O ponto mais delicado desta mudança. `BILLING_SPACES` era DERIVADO de
   * `showClients && showFinance`: exibir esses dois módulos num espaço novo
   * bastava para inscrevê-lo no ciclo diário que envia e-mail de cobrança a
   * cliente real e bloqueia inadimplente. O cron de distribuição tinha o
   * mesmo defeito, gateado por `showFinance`.
   *
   * Agora as duas políticas têm chave própria. Exibir módulo nunca liga
   * efeito externo.
   */
  it("MyFamily tem o módulo Financeiro e NENHUMA das duas políticas", () => {
    const mf = getSpace("myfamily");
    expect(mf.showFinance).toBe(true);
    expect(mf.runsSyncedBilling).toBeFalsy();
    expect(mf.showProfitDistribution).toBeFalsy();
  });

  it("cobrança sincronizada segue só em marketing e solar", () => {
    const cobram = SPACE_IDS.filter((s) => getSpace(s).runsSyncedBilling);
    expect(cobram).toEqual(["marketing", "solar"]);
  });

  it("distribuição de lucro segue só em marketing e solar", () => {
    const distribuem = SPACE_IDS.filter(
      (s) => getSpace(s).showProfitDistribution,
    );
    expect(distribuem).toEqual(["marketing", "solar"]);
  });

  it("nenhuma política financeira coincide com 'tem Financeiro' (senão voltou a ser inferida)", () => {
    const comFinanceiro = SPACE_IDS.filter((s) => getSpace(s).showFinance);
    const cobram = SPACE_IDS.filter((s) => getSpace(s).runsSyncedBilling);
    expect(comFinanceiro).not.toEqual(cobram);
  });
});

describe("integridade da matriz", () => {
  it("todo Space é operacional ou o Pessoal — nenhum ficou sem classificação", () => {
    expect([...OPERACIONAIS, PESSOAL].sort()).toEqual([...SPACE_IDS].sort());
  });

  it("toda chave de MODULOS existe mesmo em SpaceConfig (pega renome/typo)", () => {
    for (const modulo of MODULOS) {
      expect(Object.keys(SPACES.marketing)).toContain(modulo);
    }
  });
});
