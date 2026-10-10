import { describe, expect, it } from "vitest";
import { PDFDocument } from "pdf-lib";
import {
  projetosSnapshot,
  ticketsSnapshot,
  type SnapshotMeta,
} from "./snapshot";
import {
  renderReportEmailHtml,
  renderReportEmailText,
  reportEmailSubject,
} from "./report-email";
import { renderReportPdf } from "./report-pdf";
import type { ProjectsReportDTO, TicketsReportDTO } from "./types";

const XSS = `<img src=x onerror="alert('x')">`;

function meta(isAdmin: boolean): SnapshotMeta {
  return {
    spaceName: "Space MyFamily",
    from: "2026-09-01",
    to: "2026-09-30",
    generatedAt: new Date("2026-09-15T15:30:00.000Z"),
    filterLabels: [`Projeto: ${XSS}`],
    isAdmin,
  };
}

function ticketsDto(withFinancial: boolean): TicketsReportDTO {
  return {
    from: "2026-09-01",
    to: "2026-09-30",
    totals: { created: 3, concluded: 1, open: 2, cancelled: 0 },
    byStatus: [{ key: "OPEN", label: "Aberto", count: 2 }],
    byPriority: [],
    byCategory: [],
    byProject: [{ key: "p1", label: XSS, count: 3 }],
    byWorkKind: [],
    byBillingKind: [],
    classification: {
      billable: 1,
      betaBugs: 1,
      warrantyBugs: 0,
      improvements: 1,
      nonBillableOther: 0,
      pendingBilling: 1,
    },
    sla: {
      triagedWithSla: 2,
      withinSla: 1,
      outsideSla: 1,
      withinPercent: 50,
      overdueNow: 1,
      pendingWithinSla: 0,
      withoutSla: 0,
      avgTriageSeconds: 3600,
      medianTriageSeconds: 1800,
    },
    granularity: "day",
    evolution: [
      { key: "2026-09-01", label: "01/09", created: 3, concluded: 1 },
    ],
    financial: withFinancial
      ? {
          billableCount: 1,
          billableEstimatedMinutes: 120,
          billableEstimatedAmountCents: 30000,
        }
      : null,
    tickets: {
      items: [
        {
          id: "t1",
          code: "MF-0001",
          title: `Erro 🚀 → ${XSS}`,
          categoryLabel: "Site",
          status: "OPEN",
          priority: "HIGH",
          workKind: "BUG",
          billingKind: "BILLABLE",
          triageState: "READY",
          projectPlanId: "p1",
          projectName: XSS,
          createdAt: "2026-09-02T12:00:00.000Z",
          triageDueAt: null,
          triagedAt: null,
          slaState: "NO_SLA",
          ...(withFinancial ? { estimatedAmountCents: 30000 } : {}),
        },
      ],
      total: 1,
      page: 1,
      pageSize: 100,
    },
  };
}

describe("snapshot — dado financeiro só para admin", () => {
  it("admin: seção financeira e coluna de valor", () => {
    const s = ticketsSnapshot(ticketsDto(true), meta(true));
    const text = JSON.stringify(s);
    expect(text).toContain("Financeiro (administração)");
    expect(text).toContain("R$ 300,00");
    const table = s.sections.find((x) => x.type === "table");
    expect(table && table.type === "table" && table.columns).toContain(
      "Valor estimado",
    );
  });

  it("colaborador: nenhum valor, mesmo que o DTO viesse com financeiro", () => {
    const s = ticketsSnapshot(ticketsDto(true), meta(false));
    const text = JSON.stringify(s);
    expect(text).not.toContain("Financeiro");
    expect(text).not.toContain("R$");
    expect(text).not.toContain("Valor estimado");
  });

  it("projetos: valor faturável por projeto só para admin", () => {
    const dto = {
      from: "2026-09-01",
      to: "2026-09-30",
      totals: {
        listed: 1,
        createdInPeriod: 0,
        completedInPeriod: 0,
        active: 1,
        inBeta: 1,
        inWarranty: 0,
        warrantyEnded: 0,
        completed: 0,
      },
      byStage: [],
      hours: {
        baselineMinutes: 60,
        approvedAdditionalMinutes: 0,
        authorizedMinutes: 60,
        executedMinutes: 30,
        deviationMinutes: -30,
        deviationPercent: -50,
      },
      beta: {
        reserveMinutes: 60,
        usedMinutes: 0,
        remainingMinutes: 60,
        overflowMinutes: 0,
      },
      warranty: { active: 0, ended: 0, tickets: 0, trackedSeconds: 0 },
      financialVisible: true,
      projects: [
        {
          id: "p1",
          name: "Portal",
          overallStatus: "IN_PROGRESS",
          currentStageCode: "BETA",
          currentStageLabel: "Beta",
          createdAt: "2026-08-01T00:00:00.000Z",
          completedAt: null,
          progress: {
            plannedTaskCount: 2,
            doneTaskCount: 1,
            progressPercent: 50,
          },
          hours: {
            baselineMinutes: 60,
            approvedAdditionalMinutes: 0,
            authorizedMinutes: 60,
            executedMinutes: 30,
            deviationMinutes: -30,
            deviationPercent: -50,
          },
          tickets: {
            linkedTotal: 1,
            inPeriod: 1,
            betaBugsInPeriod: 1,
            warrantyInPeriod: 0,
            improvementsInPeriod: 0,
          },
          betaReserve: {
            reserveMinutes: 60,
            usedMinutes: 0,
            remainingMinutes: 60,
            overflowMinutes: 0,
            exhausted: false,
          },
          warranty: {
            startAt: null,
            endAt: null,
            daysRemaining: null,
            status: "NOT_STARTED",
            tickets: 0,
            trackedSeconds: 0,
          },
          billableAmountInPeriodCents: 45000,
        },
      ],
    } satisfies ProjectsReportDTO;
    const admin = JSON.stringify(projetosSnapshot(dto, meta(true)));
    expect(admin).toContain("R$ 450,00");
    expect(admin).toContain("Estimado faturável (chamados)");
    const colab = JSON.stringify(
      projetosSnapshot({ ...dto, financialVisible: false }, meta(false)),
    );
    expect(colab).not.toContain("R$");
    expect(colab).not.toContain("Estimado faturável (chamados)");
  });
});

describe("e-mail do relatório — XSS e cabeçalho", () => {
  it("escapa nome de projeto, título, filtros, remetente e mensagem", () => {
    const s = ticketsSnapshot(ticketsDto(false), meta(false));
    const html = renderReportEmailHtml(s, {
      senderName: `Ana ${XSS}`,
      message: `Oi\n<script>alert(1)</script>`,
      pdfAttached: true,
    });
    expect(html).not.toContain("<img");
    expect(html).not.toContain("<script>");
    expect(html).toContain(
      "&lt;img src=x onerror=&quot;alert(&#39;x&#39;)&quot;&gt;",
    );
    expect(html).toContain("Oi<br>&lt;script&gt;");
    expect(html).toContain("PDF deste relatório está em anexo");
  });

  it("assunto sem quebra de linha e texto puro legível", () => {
    const s = ticketsSnapshot(ticketsDto(false), {
      ...meta(false),
      spaceName: "Space\r\nBcc: x@y.com",
    });
    expect(reportEmailSubject(s)).not.toMatch(/[\r\n]/);
    const text = renderReportEmailText(s, { senderName: "Ana" });
    expect(text).toContain("Relatório Tickets e SLA");
    expect(text).toContain("- Criados: 3");
  });
});

describe("PDF do relatório", () => {
  it("gera PDF válido mesmo com emoji e seta no texto, com cabeçalho do período", async () => {
    const s = ticketsSnapshot(ticketsDto(true), meta(true));
    const bytes = await renderReportPdf(s);
    expect(Buffer.from(bytes.slice(0, 5)).toString()).toBe("%PDF-");
    const doc = await PDFDocument.load(bytes);
    expect(doc.getPageCount()).toBeGreaterThanOrEqual(1);
    expect(doc.getTitle()).toBe(
      "Relatório Tickets e SLA — 01/09/2026 a 30/09/2026",
    );
  });

  it("tabela longa quebra página sem estourar", async () => {
    const dto = ticketsDto(false);
    const item = dto.tickets.items[0];
    dto.tickets.items = Array.from({ length: 100 }, (_, i) => ({
      ...item,
      id: `t${i}`,
      code: `MF-${i}`,
    }));
    dto.tickets.total = 250;
    const s = ticketsSnapshot(dto, meta(false));
    const table = s.sections.find((x) => x.type === "table");
    expect(table?.type === "table" && table.note).toContain(
      "Mostrando 100 de 250",
    );
    const doc = await PDFDocument.load(await renderReportPdf(s));
    expect(doc.getPageCount()).toBeGreaterThan(1);
  });
});
