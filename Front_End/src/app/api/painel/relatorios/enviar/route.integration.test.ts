/**
 * Envio de relatório por e-mail (Fase C3) contra Postgres real. Só a sessão,
 * o espaço ativo e o transporte SMTP são simulados.
 *
 * Como rodar localmente:
 *   npm run test -- relatorios/enviar/route.integration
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

vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("@backend/lib/tenant/context", () => ({
  getCurrentTenantId: vi.fn().mockResolvedValue("leadforge"),
}));
vi.mock("@backend/lib/spaces/server", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@backend/lib/spaces/server")>();
  return { ...actual, getActiveSpaceId: vi.fn(), getActiveSpace: vi.fn() };
});
vi.mock("@backend/lib/email", () => ({ sendEmail: vi.fn() }));

import { auth } from "@/auth";
import { prisma } from "@backend/lib/prisma";
import { sendEmail } from "@backend/lib/email";
import { getSpace, type SpaceId } from "@backend/lib/spaces/config";
import { getActiveSpace, getActiveSpaceId } from "@backend/lib/spaces/server";
import { POST } from "./route";
import { installAgencyTenant } from "../../../../../../../test/agency-tenant";
import { grantAgencyMembership } from "../../../../../../../test/agency-tenant";

const TENANT = "leadforge";
installAgencyTenant(TENANT);
const SPACE: SpaceId = "myfamily";
const XSS = `<img src=x onerror="alert(1)">`;
// Ano exclusivo desta suíte (as outras de relatório usam 2017 e 2018).
const MARCO = { from: "2016-03-01", to: "2016-03-31" };

const ids = {
  users: [] as string[],
  tickets: [] as string[],
  plans: [] as string[],
};
let admin: { id: string; role: string; name: string };
let colabEmail = "";
let colab: { id: string; role: string; name: string; spaces: string[] };
let outroColab: { id: string; name: string };
let projeto: string;
let projetoOutroEspaco: string;

function sessao(user: Record<string, unknown> | null) {
  vi.mocked(auth).mockResolvedValue(
    (user ? { user } : null) as unknown as Awaited<ReturnType<typeof auth>>,
  );
}

function espaco(id: SpaceId) {
  vi.mocked(getActiveSpaceId).mockResolvedValue(id);
  vi.mocked(getActiveSpace).mockResolvedValue(getSpace(id));
}

function enviar(body: unknown) {
  return POST(
    new NextRequest("http://localhost/api/painel/relatorios/enviar", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
  );
}

function ultimoEnvio() {
  const calls = vi.mocked(sendEmail).mock.calls;
  return calls[calls.length - 1][0];
}

async function usuario(name: string, role: string) {
  const u = await prisma.user.create({
    data: {
      email: `rel-email-${randomUUID()}@example.com`,
      password: "hash-de-teste-nao-real",
      name,
      role,
      spaces: [SPACE],
    },
  });
  await grantAgencyMembership(u.id);
  ids.users.push(u.id);
  return u;
}

beforeAll(async () => {
  const a = await usuario("Admin Relatório", "admin");
  admin = { id: a.id, role: "admin", name: a.name };
  const c = await usuario("Colab Relatório", "colaborador");
  colab = { id: c.id, role: "colaborador", name: c.name, spaces: [SPACE] };
  colabEmail = c.email;
  const o = await usuario("Outra Pessoa", "colaborador");
  outroColab = { id: o.id, name: o.name };

  const plan = await prisma.projectPlan.create({
    data: {
      tenantId: TENANT,
      space: SPACE,
      origin: "MANUAL",
      name: `Projeto ${XSS}`,
      startDate: new Date("2018-01-01T00:00:00.000Z"),
      endDate: new Date("2018-12-31T00:00:00.000Z"),
    },
  });
  ids.plans.push(plan.id);
  projeto = plan.id;
  const outro = await prisma.projectPlan.create({
    data: {
      tenantId: TENANT,
      space: "marketing",
      origin: "MANUAL",
      name: "Segredo do marketing",
      startDate: new Date("2018-01-01T00:00:00.000Z"),
      endDate: new Date("2018-12-31T00:00:00.000Z"),
    },
  });
  ids.plans.push(outro.id);
  projetoOutroEspaco = outro.id;

  const number = 960_000 + Math.floor(Math.random() * 30_000);
  const t = await prisma.ticket.create({
    data: {
      tenantId: TENANT,
      space: SPACE,
      number,
      code: `EM-${number}`,
      type: "suporte",
      subject: `Título ${XSS}`,
      requesterName: "Solicitante",
      requesterEmail: `req-${randomUUID()}@example.test`,
      createdAt: new Date("2016-03-10T12:00:00.000Z"),
      billingKind: "BILLABLE",
      workKind: "IMPROVEMENT",
      estimatedMinutes: 120,
      estimatedAmountCents: 30000,
      projectPlanId: plan.id,
      projectLinkState: "APPROVED",
    },
  });
  ids.tickets.push(t.id);
});

afterAll(async () => {
  await prisma.ticket.deleteMany({ where: { id: { in: ids.tickets } } });
  await prisma.projectPlan.deleteMany({ where: { id: { in: ids.plans } } });
  await prisma.tenantMembership.deleteMany({
    where: { userId: { in: ids.users } },
  });
  await prisma.user.deleteMany({ where: { id: { in: ids.users } } });
});

beforeEach(() => {
  espaco(SPACE);
  vi.mocked(sendEmail).mockReset();
  vi.mocked(sendEmail).mockResolvedValue({ success: true, messageId: "m1" });
});

describe("POST /api/painel/relatorios/enviar", () => {
  it("sem sessão: 401 e nada é enviado", async () => {
    sessao(null);
    const res = await enviar({
      tipo: "tickets",
      ...MARCO,
      recipients: ["a@example.com"],
    });
    expect(res.status).toBe(401);
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it("admin: envia com valores, PDF anexo, destinatários normalizados e HTML escapado", async () => {
    sessao({ ...admin, id: `${admin.id}` });
    const res = await enviar({
      tipo: "tickets",
      ...MARCO,
      projectPlanId: projeto,
      recipients: [
        "Cliente@Example.com",
        "cliente@example.com",
        "b@example.com",
      ],
      message: `Segue <script>alert("x")</script>`,
      attachPdf: true,
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, sent: 2 });

    const mail = ultimoEnvio();
    expect(mail.to).toEqual(["cliente@example.com", "b@example.com"]);
    expect(mail.subject).toContain("Relatório Tickets e SLA");
    expect(mail.html).toContain("R$ 300,00");
    expect(mail.html).not.toContain("<img");
    expect(mail.html).not.toContain("<script>");
    expect(mail.html).toContain(
      "&lt;img src=x onerror=&quot;alert(1)&quot;&gt;",
    );
    expect(mail.html).toContain("Segue &lt;script&gt;");
    const [anexo] = mail.attachments!;
    expect(anexo.contentType).toBe("application/pdf");
    expect(anexo.filename).toBe(
      "relatorio-tickets-2016-03-01_a_2016-03-31.pdf",
    );
    expect(
      Buffer.from(anexo.content as Buffer)
        .subarray(0, 5)
        .toString(),
    ).toBe("%PDF-");
  });

  it("colaborador: mesmo relatório sem nenhum dado financeiro", async () => {
    sessao(colab);
    const res = await enviar({
      tipo: "tickets",
      ...MARCO,
      projectPlanId: projeto,
      recipients: ["time@example.com"],
      attachPdf: false,
    });
    expect(res.status).toBe(200);
    const mail = ultimoEnvio();
    expect(mail.html).not.toContain("R$");
    expect(mail.html).not.toContain("Valor estimado");
    expect(mail.text).not.toContain("R$");
    expect(mail.attachments).toBeUndefined();
  });

  it("destinatário inválido, com quebra de linha ou campo extra: 400", async () => {
    sessao(admin);
    const casos = [
      { recipients: ["não-é-email"] },
      { recipients: ["a@example.com\nBcc: x@evil.test"] },
      { recipients: [] },
      { recipients: ["a@example.com"], tenantId: "outro" },
      { recipients: ["a@example.com"], html: "<b>forjado</b>" },
    ];
    for (const extra of casos) {
      const res = await enviar({ tipo: "tickets", ...MARCO, ...extra });
      expect(res.status).toBe(400);
    }
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it("espaço sem relatórios: 404 (aba escondida não é controle de acesso)", async () => {
    sessao(admin);
    // `particular` é o Space Pessoal — a exceção deliberada à regra "todo Space
    // operacional dispõe dos módulos existentes". É o único que segue sem
    // `showReports`, então continua sendo o caso negativo real desta prova.
    espaco("particular");
    const res = await enviar({
      tipo: "tickets",
      ...MARCO,
      recipients: ["a@example.com"],
    });
    expect(res.status).toBe(404);
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it("projeto de outro espaço no filtro não vaza nome nem dados", async () => {
    sessao(admin);
    const res = await enviar({
      tipo: "tickets",
      ...MARCO,
      projectPlanId: projetoOutroEspaco,
      recipients: ["a@example.com"],
      attachPdf: false,
    });
    expect(res.status).toBe(200);
    const mail = ultimoEnvio();
    expect(mail.html).not.toContain("Segredo do marketing");
    expect(mail.html).toContain("não encontrado neste espaço");
    expect(mail.text).toContain("- Criados: 0");
  });

  it("Jornada: colaborador pedindo a de outra pessoa recebe a própria", async () => {
    sessao(colab);
    const res = await enviar({
      tipo: "jornada",
      ...MARCO,
      userId: outroColab.id,
      recipients: [colabEmail],
      attachPdf: false,
    });
    expect(res.status).toBe(200);
    const mail = ultimoEnvio();
    expect(mail.html).toContain(`Colaborador: ${colab.name}`);
    expect(mail.html).not.toContain(outroColab.name);
  });

  it.each(["jornada", "tarefas"] as const)(
    "%s (dado interno da execução) não vai a destinatário fora da equipe",
    async (tipo) => {
      sessao(admin);
      vi.mocked(sendEmail).mockClear();
      const res = await enviar({
        tipo,
        ...MARCO,
        recipients: ["cliente-externo@example.com", colabEmail],
        attachPdf: false,
      });
      expect(res.status).toBe(403);
      expect(JSON.stringify(await res.json())).not.toContain("cliente-externo");
      expect(sendEmail).not.toHaveBeenCalled();
    },
  );

  it("falha do SMTP: 502 sem detalhes do erro", async () => {
    sessao(admin);
    vi.mocked(sendEmail).mockResolvedValue({
      success: false,
      error: "smtp.interno:587 recusou",
    });
    const res = await enviar({
      tipo: "reunioes",
      ...MARCO,
      recipients: ["a@example.com"],
      attachPdf: false,
    });
    expect(res.status).toBe(502);
    expect(JSON.stringify(await res.json())).not.toContain("smtp.interno");
  });

  it("limite de envios por usuário: o 11º na hora recebe 429", async () => {
    const apressado = await usuario("Apressado", "colaborador");
    sessao({ id: apressado.id, role: "colaborador", spaces: [SPACE] });
    const body = {
      tipo: "reunioes",
      from: "2016-03-01",
      to: "2016-03-01",
      recipients: ["a@example.com"],
      attachPdf: false,
    };
    for (let i = 0; i < 10; i++) {
      expect((await enviar(body)).status).toBe(200);
    }
    const res = await enviar(body);
    expect(res.status).toBe(429);
    expect(res.headers.get("Retry-After")).toBeTruthy();
    expect(sendEmail).toHaveBeenCalledTimes(10);
  });
});
