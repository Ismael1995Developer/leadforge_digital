/**
 * PDF dos relatórios (Fase C3) contra Postgres real: mesma fonte de dados da
 * tela, dado financeiro só para admin, espaço/sessão como escopo.
 *
 * Como rodar localmente:
 *   npm run test -- relatorios/pdf/route.integration
 */

import { randomUUID } from "crypto";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { NextRequest } from "next/server";
import { PDFDocument } from "pdf-lib";

vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("@backend/lib/tenant/context", () => ({
  getCurrentTenantId: vi.fn().mockResolvedValue("leadforge"),
}));
vi.mock("@backend/lib/spaces/server", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@backend/lib/spaces/server")>();
  return { ...actual, getActiveSpaceId: vi.fn(), getActiveSpace: vi.fn() };
});
vi.mock("@backend/lib/relatorios/report-pdf", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@backend/lib/relatorios/report-pdf")>();
  return { renderReportPdf: vi.fn(actual.renderReportPdf) };
});

import { auth } from "@/auth";
import { prisma } from "@backend/lib/prisma";
import { getSpace, type SpaceId } from "@backend/lib/spaces/config";
import { getActiveSpace, getActiveSpaceId } from "@backend/lib/spaces/server";
import { renderReportPdf } from "@backend/lib/relatorios/report-pdf";
import type { ReportSnapshot } from "@backend/lib/relatorios/snapshot";
import { GET } from "./route";
import { GET as ticketsGET } from "../tickets/route";
import {
  removeSeededUsers,
  seedAgencyUsers,
} from "../../../../../../../test/agency-tenant";

const TENANT = "leadforge";
const SPACE: SpaceId = "myfamily";
const ADMIN = { id: "rel-pdf-admin", role: "admin" };
const COLAB = { id: "rel-pdf-colab", role: "colaborador", spaces: [SPACE] };
// Ano exclusivo desta suíte: as outras suítes de relatório semeiam outros
// anos e rodam em paralelo no mesmo banco.
const MARCO = "from=2017-03-01&to=2017-03-31";
const ticketIds: string[] = [];

function sessao(user: Record<string, unknown> | null) {
  vi.mocked(auth).mockResolvedValue(
    (user ? { user } : null) as unknown as Awaited<ReturnType<typeof auth>>,
  );
}

function espaco(id: SpaceId) {
  vi.mocked(getActiveSpaceId).mockResolvedValue(id);
  vi.mocked(getActiveSpace).mockResolvedValue(getSpace(id));
}

const pdf = (qs: string) =>
  GET(new NextRequest(`http://localhost/api/painel/relatorios/pdf?${qs}`));

function ultimoSnapshot(): ReportSnapshot {
  const calls = vi.mocked(renderReportPdf).mock.calls;
  return calls[calls.length - 1][0];
}

function kpi(s: ReportSnapshot, label: string): string | undefined {
  for (const section of s.sections) {
    if (section.type !== "kpis") continue;
    const found = section.items.find((k) => k.label === label);
    if (found) return found.value;
  }
  return undefined;
}

beforeAll(async () => {
  await seedAgencyUsers([ADMIN, COLAB]);
  const base = 990_000 + Math.floor(Math.random() * 9_000);
  for (let i = 0; i < 3; i++) {
    const t = await prisma.ticket.create({
      data: {
        tenantId: TENANT,
        space: SPACE,
        number: base + i,
        code: `PDF-${base + i}`,
        type: "suporte",
        requesterName: "Solicitante",
        requesterEmail: `req-${randomUUID()}@example.test`,
        createdAt: new Date(`2017-03-1${i}T12:00:00.000Z`),
        status: i === 0 ? "RESOLVED" : "OPEN",
        billingKind: "BILLABLE",
        estimatedAmountCents: 12345,
      },
    });
    ticketIds.push(t.id);
  }
});

afterAll(async () => {
  await removeSeededUsers([ADMIN, COLAB].map((u) => u.id));
  await prisma.ticket.deleteMany({ where: { id: { in: ticketIds } } });
});

beforeEach(() => {
  espaco(SPACE);
  vi.mocked(renderReportPdf).mockClear();
});

describe("GET /api/painel/relatorios/pdf", () => {
  it("sem sessão: 401", async () => {
    sessao(null);
    expect((await pdf(`tipo=tickets&${MARCO}`)).status).toBe(401);
  });

  it("parâmetros inválidos ou período acima de 1 ano: 400", async () => {
    sessao(ADMIN);
    expect((await pdf(`tipo=financeiro&${MARCO}`)).status).toBe(400);
    expect(
      (await pdf("tipo=tickets&from=2016-01-01&to=2018-01-01")).status,
    ).toBe(400);
    expect(
      (await pdf("tipo=tickets&from=01/03/2018&to=2018-03-31")).status,
    ).toBe(400);
  });

  it("espaço sem o relatório: 404", async () => {
    sessao(ADMIN);
    // Space Pessoal: único sem `showReports` depois que os Spaces operacionais
    // passaram a dispor de todos os módulos.
    espaco("particular");
    expect((await pdf(`tipo=executivo&${MARCO}`)).status).toBe(404);
  });

  it("admin: PDF válido para download, com os mesmos números da tela", async () => {
    sessao(ADMIN);
    const res = await pdf(`tipo=tickets&${MARCO}`);
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("application/pdf");
    expect(res.headers.get("Content-Disposition")).toBe(
      'attachment; filename="relatorio-tickets-2017-03-01_a_2017-03-31.pdf"',
    );
    const doc = await PDFDocument.load(new Uint8Array(await res.arrayBuffer()));
    expect(doc.getPageCount()).toBeGreaterThanOrEqual(1);

    const snapshot = ultimoSnapshot();
    const tela = await (
      await ticketsGET(
        new NextRequest(
          `http://localhost/api/painel/relatorios/tickets?${MARCO}`,
        ),
      )
    ).json();
    expect(kpi(snapshot, "Criados")).toBe(String(tela.report.totals.created));
    expect(kpi(snapshot, "Concluídos")).toBe(
      String(tela.report.totals.concluded),
    );
    expect(tela.report.totals.created).toBeGreaterThanOrEqual(3);
    expect(snapshot.periodLabel).toBe("01/03/2017 a 31/03/2017");
    expect(snapshot.spaceName).toBe(getSpace(SPACE).name);
    expect(kpi(snapshot, "Valor estimado")).toMatch(/^R\$ /);
  });

  it("colaborador: tela e PDF sem dado financeiro", async () => {
    sessao(COLAB);
    const res = await pdf(`tipo=tickets&${MARCO}`);
    expect(res.status).toBe(200);
    expect(JSON.stringify(ultimoSnapshot())).not.toContain("R$");

    const tela = await (
      await ticketsGET(
        new NextRequest(
          `http://localhost/api/painel/relatorios/tickets?${MARCO}`,
        ),
      )
    ).json();
    expect(tela.report.financial).toBeNull();
    expect(JSON.stringify(tela.report)).not.toContain("12345");
  });

  it("todos os tipos geram PDF no espaço MyFamily", async () => {
    sessao(ADMIN);
    for (const tipo of [
      "executivo",
      "jornada",
      "tarefas",
      "projetos",
      "tickets",
      "reunioes",
    ]) {
      const res = await pdf(`tipo=${tipo}&${MARCO}`);
      expect(res.status, tipo).toBe(200);
    }
  });
});
