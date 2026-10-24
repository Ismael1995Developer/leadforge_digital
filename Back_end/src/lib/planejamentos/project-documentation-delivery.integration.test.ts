/**
 * Documentação do projeto ao concluir o Beta, contra Postgres real: PDF
 * arquivado na aba Arquivos do espaço, e-mail ao Client com o PDF anexo (por
 * referência na fila), idempotência por conclusão do Beta e pendência
 * registrada quando o Client não tem e-mail.
 */

import { randomUUID } from "crypto";
import { mkdtemp, readFile, rm } from "fs/promises";
import os from "os";
import path from "path";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("@backend/lib/tenant/context", () => ({
  getCurrentTenantId: vi.fn().mockResolvedValue("leadforge"),
}));
vi.mock("@backend/lib/email/sender", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@backend/lib/email/sender")>();
  return { ...actual, sendEmail: vi.fn() };
});

import { prisma } from "@backend/lib/prisma";
import { sendEmail } from "@backend/lib/email/sender";
import { getSpace } from "@backend/lib/spaces/config";
import * as spacesServer from "@backend/lib/spaces/server";
import { createProjectPlan, completeProjectPlanStage } from "./repository";
import { deliverProjectDocumentation } from "./project-documentation-delivery";

const TENANT_ID = "leadforge";
const SPACE = "myfamily";
const BETA_DONE = new Date("2026-10-20T18:00:00.000Z");

vi.spyOn(spacesServer, "getActiveSpace").mockResolvedValue(getSpace(SPACE));
vi.spyOn(spacesServer, "getActiveSpaceId").mockResolvedValue(SPACE);

const planIds: string[] = [];
const planNames: string[] = [];
const clientIds: string[] = [];
const docTitle = (planName: string) => `Documentação do projeto — ${planName}`;
let uploadDir = "";
const previousUploadDir = process.env.UPLOAD_DIR;

beforeAll(async () => {
  uploadDir = await mkdtemp(path.join(os.tmpdir(), "lf-docs-"));
  process.env.UPLOAD_DIR = uploadDir;
});

afterAll(async () => {
  if (previousUploadDir === undefined) delete process.env.UPLOAD_DIR;
  else process.env.UPLOAD_DIR = previousUploadDir;
  await rm(uploadDir, { recursive: true, force: true });
});

beforeEach(() => {
  vi.mocked(sendEmail).mockReset();
  vi.mocked(sendEmail).mockResolvedValue({ success: true, messageId: "t" });
});

afterEach(async () => {
  const ids = planIds.splice(0);
  const titles = planNames.splice(0).map(docTitle);
  if (ids.length) {
    await prisma.spaceFile.deleteMany({
      where: { tenantId: TENANT_ID, space: SPACE, title: { in: titles } },
    });
    for (const id of ids) {
      await prisma.commercialFlowEvent.deleteMany({
        where: { metadata: { path: ["projectPlanId"], equals: id } },
      });
      await prisma.emailDeliveryQueue.deleteMany({
        where: {
          idempotencyKey: { startsWith: `project.documentation:${id}` },
        },
      });
    }
    await prisma.task.deleteMany({ where: { projectPlanId: { in: ids } } });
    await prisma.projectPlanStage.deleteMany({
      where: { projectPlanId: { in: ids } },
    });
    await prisma.projectPlan.deleteMany({ where: { id: { in: ids } } });
  }
  const cs = clientIds.splice(0);
  if (cs.length) await prisma.client.deleteMany({ where: { id: { in: cs } } });
});

async function novoCliente(email: string | null) {
  const c = await prisma.client.create({
    data: {
      tenantId: TENANT_ID,
      space: SPACE,
      companyName: `Cliente ${randomUUID()}`,
      email,
    },
  });
  clientIds.push(c.id);
  return c;
}

async function novoProjeto(clientId: string | null) {
  const plan = await createProjectPlan(
    {
      name: `Doc ${randomUUID().slice(0, 8)}`,
      startDate: new Date("2026-10-05T00:00:00.000Z"),
      endDate: new Date("2026-10-20T00:00:00.000Z"),
    },
    "MANUAL",
  );
  planIds.push(plan.id);
  planNames.push(plan.name);
  await prisma.projectPlan.update({
    where: { id: plan.id },
    data: {
      clientId,
      problemStatement: "Equipe atende cliente inadimplente sem saber.",
      scopeIn: "- Integração com o financeiro\n- Consulta à base",
    },
  });
  const backlog = await prisma.projectPlanStage.findFirstOrThrow({
    where: { projectPlanId: plan.id, code: "BACKLOG" },
  });
  await prisma.task.create({
    data: {
      tenantId: TENANT_ID,
      space: SPACE,
      title: "Mapear APIs do financeiro",
      outcome: "API REST com token por cliente.",
      status: "DONE",
      projectPlanId: plan.id,
      projectPlanStageId: backlog.id,
      estimatedMinutes: 120,
    },
  });
  return plan;
}

function entregar(planId: string, betaCompletedAt = BETA_DONE) {
  return deliverProjectDocumentation({
    tenantId: TENANT_ID,
    space: SPACE,
    projectPlanId: planId,
    betaCompletedAt,
  });
}

async function arquivosDo(planName: string) {
  return prisma.spaceFile.findMany({
    where: { tenantId: TENANT_ID, space: SPACE, title: docTitle(planName) },
  });
}

/** Só os envios da documentação (o mock também recebe avisos à equipe). */
function enviosDaDocumentacao() {
  return vi
    .mocked(sendEmail)
    .mock.calls.map(([opts]) => opts)
    .filter((o) => o.subject.startsWith("Documentação do projeto"));
}

describe("deliverProjectDocumentation", () => {
  it("arquiva o PDF na aba Arquivos e envia ao Client com o PDF anexo", async () => {
    const client = await novoCliente(`doc-${randomUUID()}@example.test`);
    const plan = await novoProjeto(client.id);

    await entregar(plan.id);

    const [arquivo] = await arquivosDo(plan.name);
    expect(arquivo).toBeDefined();
    expect(arquivo.mimeType).toBe("application/pdf");
    expect(arquivo.fileName).toMatch(/^documentacao-doc-.*-2026-10-20\.pdf$/);
    const noDisco = await readFile(path.join(uploadDir, arquivo.filePath));
    expect(noDisco.subarray(0, 5).toString()).toBe("%PDF-");

    const envios = enviosDaDocumentacao();
    expect(envios).toHaveLength(1);
    expect(envios[0].to).toBe(client.email);
    expect(envios[0].attachments).toHaveLength(1);
    const anexo = envios[0].attachments![0];
    expect(anexo.filename).toBe(arquivo.fileName);
    expect(Buffer.isBuffer(anexo.content)).toBe(true);
    expect((anexo.content as Buffer).equals(noDisco)).toBe(true);

    // A fila guarda a REFERÊNCIA ao arquivo, nunca os bytes.
    const fila = await prisma.emailDeliveryQueue.findFirstOrThrow({
      where: {
        idempotencyKey: { startsWith: `project.documentation:${plan.id}` },
      },
    });
    expect(fila.status).toBe("SENT");
    expect(fila.payload).toMatchObject({
      attachments: [
        {
          filename: arquivo.fileName,
          uploadPath: arquivo.filePath,
          contentType: "application/pdf",
        },
      ],
    });
  });

  it("repetir a mesma conclusão do Beta não gera nem envia de novo", async () => {
    const client = await novoCliente(`doc-${randomUUID()}@example.test`);
    const plan = await novoProjeto(client.id);

    await entregar(plan.id);
    await entregar(plan.id);

    expect(await arquivosDo(plan.name)).toHaveLength(1);
    expect(enviosDaDocumentacao()).toHaveLength(1);
  });

  it("projeto interno: só arquiva, sem e-mail", async () => {
    const plan = await novoProjeto(null);

    await entregar(plan.id);

    expect(await arquivosDo(plan.name)).toHaveLength(1);
    expect(enviosDaDocumentacao()).toHaveLength(0);
  });

  it("Client sem e-mail: arquiva e registra a pendência na trilha", async () => {
    const client = await novoCliente(null);
    const plan = await novoProjeto(client.id);

    await entregar(plan.id);

    expect(await arquivosDo(plan.name)).toHaveLength(1);
    expect(enviosDaDocumentacao()).toHaveLength(0);
    const falha = await prisma.commercialFlowEvent.findFirst({
      where: {
        type: "project.documentation_failed",
        metadata: { path: ["projectPlanId"], equals: plan.id },
      },
    });
    expect(falha?.metadata).toMatchObject({
      step: "email",
      reason: "client_email_missing",
    });
  });
});

describe("conclusão do Beta", () => {
  it("dispara a documentação depois do commit", async () => {
    const plan = await novoProjeto(null);
    for (const code of [
      "BACKLOG",
      "PLANNING",
      "DEVELOPMENT",
      "QA",
      "BETA",
    ] as const) {
      await completeProjectPlanStage(plan.id, code);
    }

    // Sem await na origem: espera o arquivo aparecer.
    await vi.waitFor(
      async () => expect(await arquivosDo(plan.name)).toHaveLength(1),
      { timeout: 10_000, interval: 100 },
    );
  }, 15_000);
});
