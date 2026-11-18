// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "@testing-library/jest-dom/vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn() }),
}));
// Gráficos: recharts não mede nada no jsdom — aqui basta ver o que chega.
// As telas usam a versão sob demanda (Feature-045.7), então o mock é dela.
vi.mock("./LazyReportCharts", () => ({
  ReportBarChart: ({
    ariaLabel,
    rows,
  }: {
    ariaLabel: string;
    rows: { label: string; values: number[] }[];
  }) => (
    <ul aria-label={ariaLabel}>
      {rows.map((r) => (
        <li key={r.label}>{`${r.label}: ${r.values.join("/")}`}</li>
      ))}
    </ul>
  ),
  ReportEvolutionChart: ({ ariaLabel }: { ariaLabel: string }) => (
    <div aria-label={ariaLabel} />
  ),
}));

import { RelatoriosView } from "./RelatoriosView";
import { reportPresetRange } from "./periodPresets";
import { parseRecipients } from "./ReportEmailModal";
import { getSpace } from "@backend/lib/spaces/config";
import type { SpaceConfig } from "@backend/lib/spaces/config";
import type {
  ExecutiveReportDTO,
  TicketsReportDTO,
} from "@backend/lib/relatorios/types";

const fetchMock = vi.fn();

function json(body: unknown, ok = true, status = 200) {
  return Promise.resolve({
    ok,
    status,
    json: async () => body,
    headers: new Headers(),
  });
}

const EXEC: ExecutiveReportDTO = {
  from: "2026-09-01",
  to: "2026-09-30",
  projects: {
    active: 3,
    inBeta: 1,
    inWarranty: 1,
    createdInPeriod: 2,
    completedInPeriod: 1,
    byStage: [{ key: "BETA", label: "Beta", count: 1 }],
  },
  tasks: {
    created: 12,
    done: 7,
    pending: 4,
    overdue: 2,
    cancelled: 1,
    completionRatePercent: 58,
  },
  tickets: {
    created: 9,
    concluded: 5,
    open: 3,
    cancelled: 1,
    slaWithinPercent: 80,
    overdueNow: 1,
  },
  hours: {
    plannedSeconds: 36000,
    executedSeconds: 39600,
    deviationSeconds: 3600,
    deviationPercent: 10,
    registeredSeconds: 72000,
  },
  meetings: { count: 4, durationSeconds: 7200, tasksGenerated: 6 },
};

function tickets(financial: boolean): TicketsReportDTO {
  return {
    from: "2026-09-01",
    to: "2026-09-30",
    totals: { created: 1, concluded: 0, open: 1, cancelled: 0 },
    byStatus: [{ key: "OPEN", label: "Aberto", count: 1 }],
    byPriority: [],
    byCategory: [],
    byProject: [],
    byWorkKind: [],
    byBillingKind: [],
    classification: {
      billable: 1,
      betaBugs: 0,
      warrantyBugs: 0,
      improvements: 0,
      nonBillableOther: 0,
      pendingBilling: 0,
    },
    sla: {
      triagedWithSla: 0,
      withinSla: 0,
      outsideSla: 0,
      withinPercent: null,
      overdueNow: 0,
      pendingWithinSla: 1,
      withoutSla: 0,
      avgTriageSeconds: null,
      medianTriageSeconds: null,
    },
    granularity: "day",
    evolution: [],
    financial: financial
      ? {
          billableCount: 1,
          billableEstimatedMinutes: 60,
          billableEstimatedAmountCents: 15000,
        }
      : null,
    tickets: {
      items: [
        {
          id: "t1",
          code: "MF-0001",
          title: "Erro no checkout",
          categoryLabel: "Site",
          status: "OPEN",
          priority: "HIGH",
          workKind: null,
          billingKind: "BILLABLE",
          triageState: "READY",
          projectPlanId: null,
          projectName: null,
          createdAt: "2026-09-02T12:00:00.000Z",
          triageDueAt: null,
          triagedAt: null,
          slaState: "PENDING",
          ...(financial ? { estimatedAmountCents: 15000 } : {}),
        },
      ],
      total: 1,
      page: 1,
      pageSize: 20,
    },
  };
}

function api(opts: { financial?: boolean; execFail?: boolean } = {}) {
  fetchMock.mockImplementation((url: string, init?: RequestInit) => {
    if (url.startsWith("/api/painel/usuarios")) {
      return json({ users: [{ id: "u1", name: "Ana" }] });
    }
    if (url.startsWith("/api/painel/relatorios/planejamentos")) {
      return json({
        report: { plans: { items: [{ id: "p1", name: "Portal B2B" }] } },
      });
    }
    if (url.startsWith("/api/painel/relatorios/executivo")) {
      return opts.execFail
        ? json({ error: "Falha ao carregar o Executivo." }, false, 500)
        : json({ report: EXEC });
    }
    if (url.startsWith("/api/painel/relatorios/tickets")) {
      return json({ report: tickets(Boolean(opts.financial)) });
    }
    if (url.startsWith("/api/painel/relatorios/helpdesk")) {
      return json({
        report: {
          secao: "geral",
          data: {
            tickets: {
              created: 1,
              open: 1,
              inProgress: 0,
              resolved: 0,
              closed: 0,
              cancelled: 0,
            },
            outsideSla: 0,
            humanSeconds: 0,
            ratings: { count: 0, average: null },
            finance: null,
          },
          canSeeFinance: Boolean(opts.financial),
          canSeeCost: false,
        },
      });
    }
    if (url === "/api/painel/relatorios/enviar" && init?.method === "POST") {
      return json({ ok: true, sent: 2 });
    }
    return json({}, false, 404);
  });
}

function urls(prefix: string): string[] {
  return fetchMock.mock.calls
    .map(([u]) => String(u))
    .filter((u) => u.startsWith(prefix));
}

function renderView(
  space: "myfamily" | "marketing" | SpaceConfig = "myfamily",
  isAdmin = true,
) {
  return render(
    <RelatoriosView
      space={typeof space === "string" ? getSpace(space) : space}
      currentUserId="me"
      currentUserName="Eu Mesmo"
      currentUserEmail="eu@example.com"
      isAdmin={isAdmin}
    />,
  );
}

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("RelatoriosView — abas e filtros globais", () => {
  it("MyFamily: Executivo, Jornada, Tarefas, Projetos, Help Desk e Reuniões", async () => {
    api();
    renderView();
    const tabs = screen.getAllByRole("tab").map((t) => t.textContent);
    expect(tabs).toEqual([
      "Executivo",
      "Jornada",
      "Tarefas",
      "Projetos",
      "Help Desk",
      "Reuniões",
    ]);
    expect(await screen.findByText("58%")).toBeVisible();
  });

  it("LeadForge Digital: mesmo conjunto do MyFamily — Space operacional dispõe dos módulos existentes", () => {
    // Marketing ganhou Projetos E Tickets com a regra "todo Space operacional
    // dispõe dos módulos existentes". Tickets segue no tenant `leadforge`
    // (single-tenant, escopo congelado): o que muda é o Space em que a aba
    // aparece, nunca o tenant dono nem a fronteira de dados, que continua
    // sendo a coluna `space`.
    api();
    renderView("marketing");
    const tabs = screen.getAllByRole("tab").map((t) => t.textContent);
    expect(tabs).toEqual([
      "Executivo",
      "Jornada",
      "Tarefas",
      "Projetos",
      "Help Desk",
      "Reuniões",
    ]);
    // A aba é OU Projetos OU Planejamentos — quem tem a área de Projetos não
    // vê mais o fallback.
    expect(tabs).not.toContain("Planejamentos");
  });

  it("espaço sem Projetos/Tickets não mostra essas abas", () => {
    // Nenhum Space operacional tem mais essa combinação, e a regra de
    // `reportAvailable` continua valendo — exercida com SpaceConfig stubado
    // para provar o gate, não a configuração do momento.
    api();
    renderView({
      ...getSpace("marketing"),
      showProjectWorkspace: false,
      showTickets: false,
    });
    const tabs = screen.getAllByRole("tab").map((t) => t.textContent);
    expect(tabs).not.toContain("Projetos");
    expect(tabs).not.toContain("Help Desk");
    expect(tabs).toContain("Planejamentos");
  });

  it("período, colaborador e projeto valem para todas as abas", async () => {
    api();
    renderView();
    await screen.findByText("58%");

    fireEvent.click(screen.getByRole("button", { name: "Ano" }));
    const ano = reportPresetRange("ano");
    await waitFor(() =>
      expect(urls("/api/painel/relatorios/executivo").at(-1)).toContain(
        `from=${ano.from}&to=${ano.to}`,
      ),
    );

    await screen.findByRole("option", { name: "Ana" });
    fireEvent.change(screen.getByLabelText("Colaborador"), {
      target: { value: "u1" },
    });
    await screen.findByRole("option", { name: "Portal B2B" });
    fireEvent.change(screen.getByLabelText("Projeto"), {
      target: { value: "p1" },
    });
    await waitFor(() =>
      expect(urls("/api/painel/relatorios/executivo").at(-1)).toContain(
        "userId=u1&projectPlanId=p1",
      ),
    );

    fireEvent.click(screen.getByRole("tab", { name: "Help Desk" }));
    await screen.findByText("Erro no checkout");
    expect(urls("/api/painel/relatorios/tickets").at(-1)).toContain(
      `from=${ano.from}&to=${ano.to}&userId=u1&projectPlanId=p1`,
    );
  });

  it("colaborador: sem filtro de colaborador (lista de usuários é de admin)", async () => {
    api();
    renderView("myfamily", false);
    await screen.findByText("58%");
    expect(screen.queryByLabelText("Colaborador")).toBeNull();
    expect(urls("/api/painel/usuarios")).toHaveLength(0);
  });
});

describe("RelatoriosView — estados e financeiro", () => {
  it("erro com Tentar novamente — nunca zeros provisórios", async () => {
    api({ execFail: true });
    renderView();
    expect(
      await screen.findByText("Falha ao carregar o Executivo."),
    ).toBeVisible();
    expect(screen.queryByText("Criadas")).toBeNull();

    api();
    fireEvent.click(screen.getByRole("button", { name: "Tentar novamente" }));
    expect(await screen.findByText("58%")).toBeVisible();
  });

  it("skeleton enquanto a primeira carga não chega", () => {
    fetchMock.mockReturnValue(new Promise(() => {}));
    renderView();
    expect(screen.getByLabelText("Carregando relatório")).toBeVisible();
    expect(screen.queryByText("0")).toBeNull();
  });

  it("Tickets: valor estimado só quando o servidor manda (admin)", async () => {
    api({ financial: false });
    renderView("myfamily", false);
    fireEvent.click(screen.getByRole("tab", { name: "Help Desk" }));
    await screen.findByText("Erro no checkout");
    expect(screen.queryByText("Valor estimado")).toBeNull();
    expect(screen.queryByText(/R\$/)).toBeNull();
    cleanup();

    api({ financial: true });
    renderView("myfamily", true);
    fireEvent.click(screen.getByRole("tab", { name: "Help Desk" }));
    await screen.findByText("Erro no checkout");
    expect(screen.getAllByText("Valor estimado").length).toBeGreaterThan(0);
    expect(screen.getAllByText("R$ 150,00").length).toBeGreaterThan(0);
    expect(screen.getByRole("link", { name: /MF-0001/ })).toHaveAttribute(
      "href",
      "/dashboard/tickets?ticketId=t1",
    );
  });
});

describe("Exportar e enviar", () => {
  it("parseRecipients separa, normaliza e aponta inválidos", () => {
    expect(
      parseRecipients("Ana@Example.com; bia@example.com, ana@example.com x@"),
    ).toEqual({
      valid: ["ana@example.com", "bia@example.com"],
      invalid: ["x@"],
    });
  });

  it("Baixar PDF pede o tipo da aba com os filtros globais", async () => {
    api();
    const created = vi.fn(() => "blob:x");
    vi.stubGlobal("URL", {
      ...URL,
      createObjectURL: created,
      revokeObjectURL: vi.fn(),
    });
    renderView();
    await screen.findByText("58%");
    fetchMock.mockImplementationOnce(() =>
      Promise.resolve({
        ok: true,
        status: 200,
        blob: async () => new Blob(["%PDF-"]),
        headers: new Headers({
          "Content-Disposition": 'attachment; filename="relatorio.pdf"',
        }),
      }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Baixar PDF" }));
    await waitFor(() => expect(created).toHaveBeenCalled());
    const pdfUrl = urls("/api/painel/relatorios/pdf").at(-1)!;
    const mes = reportPresetRange("mes");
    expect(pdfUrl).toContain(`from=${mes.from}&to=${mes.to}`);
    expect(pdfUrl).toContain("tipo=executivo");
  });

  it("e-mail: valida destinatários antes de enviar e manda só o pedido", async () => {
    api();
    renderView();
    await screen.findByText("58%");
    fireEvent.click(screen.getByRole("button", { name: "Enviar por e-mail" }));
    const dialog = screen
      .getByText("Enviar relatório por e-mail")
      .closest("div")!.parentElement!;

    fireEvent.change(screen.getByLabelText("Destinatários"), {
      target: { value: "isso-não-é-email" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Enviar" }));
    expect(await screen.findByText(/E-mail inválido/)).toBeVisible();
    expect(urls("/api/painel/relatorios/enviar")).toHaveLength(0);

    fireEvent.change(screen.getByLabelText("Destinatários"), {
      target: { value: "Cliente@Example.com, time@example.com" },
    });
    fireEvent.change(screen.getByLabelText("Relatório"), {
      target: { value: "tickets" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Enviar" }));
    expect(
      await screen.findByText("Relatório enviado para 2 destinatários."),
    ).toBeVisible();

    const call = fetchMock.mock.calls.find(
      ([u]) => u === "/api/painel/relatorios/enviar",
    )!;
    const body = JSON.parse(String(call[1].body));
    const mes = reportPresetRange("mes");
    expect(body).toEqual({
      tipo: "tickets",
      from: mes.from,
      to: mes.to,
      recipients: ["cliente@example.com", "time@example.com"],
      attachPdf: true,
    });
  });
});
