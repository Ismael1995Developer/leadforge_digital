/**
 * Quando um chamado é gratuito — a pergunta mais sensível do módulo.
 *
 * Os dois casos que este arquivo existe para travar:
 * 1. MELHORIA nunca fica gratuita por estar dentro da garantia;
 * 2. vínculo apenas SOLICITADO (texto do formulário público) não concede
 *    gratuidade — senão bastava escrever o nome de um projeto para não pagar.
 */

import { describe, expect, it } from "vitest";
import {
  betaReserveBalance,
  billableAmountCents,
  billableFromKind,
  billingFieldsFor,
  checkBugAgainstReserve,
  classifyTicketBilling,
  isProjectCoveredBilling,
  projectLinkBlocksTriage,
  requestsProjectLink,
} from "./project-link";

const BASE = {
  linkApproved: true,
  warrantyActive: false,
  fallback: "BILLABLE" as const,
};

describe("classifyTicketBilling — BUG × MELHORIA", () => {
  it("BUG no Beta com vínculo aprovado: não faturável de projeto", () => {
    expect(
      classifyTicketBilling({
        ...BASE,
        workKind: "BUG",
        stageCodeAtLink: "BETA",
      }),
    ).toBe("NON_BILLABLE_PROJECT");
  });

  it("BUG na garantia VÁLIDA: não faturável de garantia", () => {
    expect(
      classifyTicketBilling({
        ...BASE,
        workKind: "BUG",
        stageCodeAtLink: "WARRANTY",
        warrantyActive: true,
      }),
    ).toBe("NON_BILLABLE_WARRANTY");
  });

  it("BUG na garantia VENCIDA volta a ser trabalho novo", () => {
    expect(
      classifyTicketBilling({
        ...BASE,
        workKind: "BUG",
        stageCodeAtLink: "WARRANTY",
        warrantyActive: false,
      }),
    ).toBe("BILLABLE");
  });

  it("MELHORIA no Beta é FATURÁVEL", () => {
    expect(
      classifyTicketBilling({
        ...BASE,
        workKind: "IMPROVEMENT",
        stageCodeAtLink: "BETA",
      }),
    ).toBe("BILLABLE");
  });

  it("MELHORIA na garantia ativa TAMBÉM é faturável — garantia cobre defeito, não escopo novo", () => {
    expect(
      classifyTicketBilling({
        ...BASE,
        workKind: "IMPROVEMENT",
        stageCodeAtLink: "WARRANTY",
        warrantyActive: true,
      }),
    ).toBe("BILLABLE");
  });

  it("vínculo apenas SOLICITADO não concede gratuidade nenhuma", () => {
    // Se concedesse, bastaria digitar o nome de um projeto no formulário
    // público para o chamado sair de graça.
    expect(
      classifyTicketBilling({
        workKind: "BUG",
        stageCodeAtLink: "BETA",
        linkApproved: false,
        warrantyActive: false,
        fallback: "BILLABLE",
      }),
    ).toBe("BILLABLE");
  });

  it("sem classificação de trabalho, vale a decisão da triagem", () => {
    expect(
      classifyTicketBilling({
        ...BASE,
        workKind: null,
        stageCodeAtLink: "BETA",
      }),
    ).toBe("BILLABLE");
    expect(
      classifyTicketBilling({
        ...BASE,
        workKind: null,
        stageCodeAtLink: "BETA",
        fallback: "NON_BILLABLE_OTHER",
      }),
    ).toBe("NON_BILLABLE_OTHER");
  });

  it.each(["BACKLOG", "PLANNING", "DEVELOPMENT", "QA", "CLOSING"] as const)(
    "BUG vinculado em %s não é gratuito — não há entrega para consertar ainda",
    (stage) => {
      expect(
        classifyTicketBilling({
          ...BASE,
          workKind: "BUG",
          stageCodeAtLink: stage,
        }),
      ).toBe("BILLABLE");
    },
  );

  it("cortesia da triagem é preservada quando não há projeto", () => {
    expect(
      classifyTicketBilling({
        workKind: null,
        stageCodeAtLink: null,
        linkApproved: false,
        warrantyActive: false,
        fallback: "NON_BILLABLE_OTHER",
      }),
    ).toBe("NON_BILLABLE_OTHER");
  });
});

describe("projeção billable ↔ billingKind", () => {
  it.each([
    ["BILLABLE", true],
    ["NON_BILLABLE_PROJECT", false],
    ["NON_BILLABLE_WARRANTY", false],
    ["NON_BILLABLE_OTHER", false],
  ] as const)("%s projeta billable=%s", (kind, expected) => {
    expect(billableFromKind(kind)).toBe(expected);
  });

  it("PENDING projeta null — 'não decidido' não é 'cortesia'", () => {
    expect(billableFromKind("PENDING")).toBeNull();
  });

  it("billingFieldsFor devolve os dois SEMPRE juntos", () => {
    expect(billingFieldsFor("NON_BILLABLE_PROJECT")).toEqual({
      billingKind: "NON_BILLABLE_PROJECT",
      billable: false,
    });
    expect(billingFieldsFor("PENDING")).toEqual({
      billingKind: "PENDING",
      billable: null,
    });
  });
});

describe("reserva do Beta", () => {
  it("3h de reserva com 1h20 usadas deixam 1h40", () => {
    const r = betaReserveBalance({
      reserveMinutes: 180,
      bugTrackedSeconds: 80 * 60,
    });
    expect(r.usedMinutes).toBe(80);
    expect(r.remainingMinutes).toBe(100);
    expect(r.overflowMinutes).toBe(0);
    expect(r.exhausted).toBe(false);
  });

  it("reserva zerada exatamente: esgotada, sem excedente", () => {
    const r = betaReserveBalance({
      reserveMinutes: 120,
      bugTrackedSeconds: 120 * 60,
    });
    expect(r.remainingMinutes).toBe(0);
    expect(r.overflowMinutes).toBe(0);
    expect(r.exhausted).toBe(true);
  });

  it("estourada: restante é 0 e o excedente vai em campo próprio", () => {
    // "restante: -90min" seria lido como saldo por quem olhasse rápido.
    const r = betaReserveBalance({
      reserveMinutes: 120,
      bugTrackedSeconds: 210 * 60,
    });
    expect(r.remainingMinutes).toBe(0);
    expect(r.overflowMinutes).toBe(90);
    expect(r.exhausted).toBe(true);
  });

  it("projeto sem reserva configurada conta como zero, não explode", () => {
    const r = betaReserveBalance({
      reserveMinutes: null,
      bugTrackedSeconds: 600,
    });
    expect(r.reserveMinutes).toBe(0);
    expect(r.exhausted).toBe(true);
  });

  it("nenhum bug ainda: reserva intacta", () => {
    const r = betaReserveBalance({
      reserveMinutes: 180,
      bugTrackedSeconds: 0,
    });
    expect(r.usedMinutes).toBe(0);
    expect(r.remainingMinutes).toBe(180);
  });
});

describe("estimativa de bug × reserva restante", () => {
  const reserva = betaReserveBalance({
    reserveMinutes: 180,
    bugTrackedSeconds: 150 * 60, // sobram 30min
  });

  it("bug que cabe não exige horas complementares", () => {
    expect(
      checkBugAgainstReserve({ reserve: reserva, estimatedMinutes: 30 }),
    ).toEqual({ complementaryHoursRequired: false, overflowMinutes: 0 });
  });

  it("o exemplo do briefing: sobram 30min, bug de 2h → faltam 1h30", () => {
    expect(
      checkBugAgainstReserve({ reserve: reserva, estimatedMinutes: 120 }),
    ).toEqual({ complementaryHoursRequired: true, overflowMinutes: 90 });
  });

  it("reserva já esgotada: qualquer bug exige horas complementares", () => {
    const esgotada = betaReserveBalance({
      reserveMinutes: 60,
      bugTrackedSeconds: 60 * 60,
    });
    expect(
      checkBugAgainstReserve({ reserve: esgotada, estimatedMinutes: 15 })
        .complementaryHoursRequired,
    ).toBe(true);
  });

  it("é MARCADOR, não cobrança — a função não devolve faturabilidade", () => {
    const r = checkBugAgainstReserve({
      reserve: reserva,
      estimatedMinutes: 600,
    });
    expect(Object.keys(r).sort()).toEqual([
      "complementaryHoursRequired",
      "overflowMinutes",
    ]);
  });
});

describe("ordem vínculo × triagem", () => {
  it("marcar 'relacionado a projeto' pede vínculo mesmo sem nome", () => {
    expect(requestsProjectLink({ relatedToProject: true })).toBe(true);
  });

  it("referência digitada pede vínculo", () => {
    expect(requestsProjectLink({ projectReference: "Portal B2B" })).toBe(true);
  });

  it("sem marcação nem referência (ou só espaços): nenhum pedido", () => {
    expect(requestsProjectLink({})).toBe(false);
    expect(
      requestsProjectLink({ relatedToProject: false, projectReference: "  " }),
    ).toBe(false);
  });

  it("pedido SOLICITADO trava a triagem", () => {
    expect(
      projectLinkBlocksTriage({
        projectLinkState: "REQUESTED",
        projectReference: null,
      }),
    ).toBe(true);
  });

  it("aprovado ou rejeitado libera a triagem", () => {
    for (const projectLinkState of ["APPROVED", "REJECTED"] as const) {
      expect(
        projectLinkBlocksTriage({
          projectLinkState,
          projectReference: "Portal B2B",
        }),
      ).toBe(false);
    }
  });

  it("chamado antigo com referência e estado NONE também espera a análise", () => {
    expect(
      projectLinkBlocksTriage({
        projectLinkState: "NONE",
        projectReference: "Portal B2B",
      }),
    ).toBe(true);
    expect(
      projectLinkBlocksTriage({
        projectLinkState: "NONE",
        projectReference: null,
      }),
    ).toBe(false);
  });
});

describe("pedido de aprovação obsoleto", () => {
  it("só gratuidade de PROJETO supera um pedido de aprovação", () => {
    expect(isProjectCoveredBilling("NON_BILLABLE_PROJECT")).toBe(true);
    expect(isProjectCoveredBilling("NON_BILLABLE_WARRANTY")).toBe(true);
    expect(isProjectCoveredBilling("BILLABLE")).toBe(false);
    expect(isProjectCoveredBilling("NON_BILLABLE_OTHER")).toBe(false);
    expect(isProjectCoveredBilling("PENDING")).toBe(false);
  });

  it("valor devido só existe quando faturável — o snapshot não é dívida", () => {
    expect(
      billableAmountCents({
        billingKind: "BILLABLE",
        estimatedAmountCents: 15000,
      }),
    ).toBe(15000);
    for (const billingKind of [
      "NON_BILLABLE_PROJECT",
      "NON_BILLABLE_WARRANTY",
      "NON_BILLABLE_OTHER",
      "PENDING",
    ] as const) {
      expect(
        billableAmountCents({ billingKind, estimatedAmountCents: 15000 }),
      ).toBeNull();
    }
  });
});
