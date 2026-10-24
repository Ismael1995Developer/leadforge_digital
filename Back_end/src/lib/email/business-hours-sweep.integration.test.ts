/**
 * Fila de e-mail em horário comercial (EmailDeliveryQueue) contra Postgres
 * real: SEND XOR QUEUE, claim concorrente, revalidação antes do SMTP,
 * destinatário re-resolvido no envio e retry sem duplicar.
 *
 * Como rodar localmente:
 *   npm run test -- email/business-hours-sweep.integration
 */

import { randomUUID } from "crypto";
import { mkdtemp, rm } from "fs/promises";
import os from "os";
import path from "path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@backend/lib/email/sender", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@backend/lib/email/sender")>();
  return {
    ...actual,
    sendEmail: vi.fn(),
  };
});
// Calendário controlado por teste (substitui o "sempre aberto" global).
vi.mock("@backend/lib/email/business-hours", async (importOriginal) => {
  const real =
    await importOriginal<typeof import("@backend/lib/email/business-hours")>();
  return {
    ...real,
    evaluateBusinessHours: vi.fn(),
  };
});

import { prisma } from "@backend/lib/prisma";
import { sendEmail } from "@backend/lib/email/sender";
import { evaluateBusinessHours } from "@backend/lib/email/business-hours";
import { sendAutomaticEmail } from "./automatic-delivery";
import { processEmailDeliveryById } from "./business-hours-sweep";
import { listDueEmailDeliveries } from "./delivery-queue";
import { saveUpload } from "@backend/lib/uploads/storage";

const TENANT_ID = "c-email-queue";
const SPACE = "marketing";
const TZ = "America/Sao_Paulo";

const clientIds: string[] = [];
const invoiceIds: string[] = [];

function aberto() {
  vi.mocked(evaluateBusinessHours).mockImplementation(
    async (now = new Date()) => ({
      open: true,
      nextOpening: now,
      timezone: TZ,
    }),
  );
}

function fechadoAte(nextOpening: Date) {
  vi.mocked(evaluateBusinessHours).mockImplementation(async () => ({
    open: false,
    nextOpening,
    timezone: TZ,
  }));
}

async function novoCliente(email = `c-${randomUUID()}@example.test`) {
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

async function novaFatura(
  clientId: string,
  status: "PENDING" | "PAID" = "PENDING",
) {
  const inv = await prisma.invoice.create({
    data: {
      tenantId: TENANT_ID,
      space: SPACE,
      clientId,
      description: "Mensalidade",
      amount: 100,
      dueDate: new Date("2026-10-10T00:00:00.000Z"),
      status,
      ...(status === "PAID" ? { paidAt: new Date() } : {}),
    },
  });
  invoiceIds.push(inv.id);
  return inv;
}

function boasVindas(clientId: string, to: string, now: Date) {
  return sendAutomaticEmail({
    eventKey: "client.welcome",
    tenantId: TENANT_ID,
    space: SPACE,
    idempotencyKey: `client.welcome:${clientId}`,
    eventOccurredAt: now,
    clientId,
    to,
    subject: "Bem-vindo",
    html: "<p>Olá</p>",
    recipientHint: { kind: "client_email", clientId },
    now,
  });
}

/**
 * O sweep do cron é global; o banco de teste é compartilhado com outras
 * suítes. Mesmo critério de "vencido" (`listDueEmailDeliveries`), restrito
 * às linhas deste tenant.
 */
async function varrer(now: Date) {
  const minhas = new Set(
    (
      await prisma.emailDeliveryQueue.findMany({
        where: { tenantId: TENANT_ID },
        select: { id: true },
      })
    ).map((r) => r.id),
  );
  const due = (await listDueEmailDeliveries(now, 100_000)).filter((d) =>
    minhas.has(d.id),
  );
  const results = [];
  for (const d of due) results.push(await processEmailDeliveryById(d.id, now));
  return {
    due: due.length,
    sent: results.filter((r) => r === "sent").length,
  };
}

async function linha(id: string) {
  return prisma.emailDeliveryQueue.findUniqueOrThrow({ where: { id } });
}

beforeEach(() => {
  vi.mocked(sendEmail).mockReset();
  vi.mocked(sendEmail).mockResolvedValue({ success: true, messageId: "m" });
  aberto();
});

afterEach(async () => {
  await prisma.emailDeliveryQueue.deleteMany({
    where: { tenantId: TENANT_ID },
  });
  const i = invoiceIds.splice(0);
  if (i.length) await prisma.invoice.deleteMany({ where: { id: { in: i } } });
  const c = clientIds.splice(0);
  if (c.length) await prisma.client.deleteMany({ where: { id: { in: c } } });
});

describe("SEND XOR QUEUE", () => {
  it("dentro do expediente envia uma vez; repetir a chamada não reenvia", async () => {
    const c = await novoCliente();
    const now = new Date("2026-09-24T15:00:00.000Z");

    const a = await boasVindas(c.id, c.email!, now);
    const b = await boasVindas(c.id, c.email!, now);

    expect(a.kind).toBe("SENT");
    expect(b).toEqual({ kind: "SKIPPED", reason: "already_sent" });
    expect(sendEmail).toHaveBeenCalledTimes(1);
    expect(
      await prisma.emailDeliveryQueue.count({ where: { tenantId: TENANT_ID } }),
    ).toBe(1);
  });

  it("fora do expediente enfileira (sem SMTP); o sweep após a reabertura envia uma vez e preserva o instante do evento", async () => {
    const c = await novoCliente();
    const evento = new Date("2026-09-25T01:00:00.000Z"); // sex 22h BRT
    const abertura = new Date("2026-09-29T11:00:00.000Z"); // ter 08h BRT
    fechadoAte(abertura);

    const r = await boasVindas(c.id, c.email!, evento);

    expect(r).toMatchObject({
      kind: "QUEUED",
      scheduledFor: abertura.toISOString(),
    });
    expect(sendEmail).not.toHaveBeenCalled();

    // "Reinício": nada em memória — só a linha no banco.
    aberto();
    const antes = await varrer(new Date(abertura.getTime() - 60_000));
    expect(antes.due).toBe(0);

    const depois = await varrer(abertura);
    expect(depois.sent).toBe(1);
    expect(sendEmail).toHaveBeenCalledTimes(1);

    const row = (await prisma.emailDeliveryQueue.findFirstOrThrow({
      where: { tenantId: TENANT_ID },
    }))!;
    expect(row.status).toBe("SENT");
    expect(row.eventOccurredAt.toISOString()).toBe(evento.toISOString());
    expect(row.sentAt?.toISOString()).toBe(abertura.toISOString());

    const outra = await varrer(new Date(abertura.getTime() + 3_600_000));
    expect(outra.due).toBe(0);
    expect(sendEmail).toHaveBeenCalledTimes(1);
  });

  it("dois workers no mesmo item: só um envia", async () => {
    const c = await novoCliente();
    const abertura = new Date("2026-09-29T11:00:00.000Z");
    fechadoAte(abertura);
    const r = await boasVindas(
      c.id,
      c.email!,
      new Date("2026-09-25T01:00:00.000Z"),
    );
    if (r.kind !== "QUEUED") throw new Error("esperava QUEUED");
    aberto();

    const res = await Promise.all([
      processEmailDeliveryById(r.queueId, abertura),
      processEmailDeliveryById(r.queueId, abertura),
    ]);

    expect(res.filter((x) => x === "sent")).toHaveLength(1);
    expect(sendEmail).toHaveBeenCalledTimes(1);
  });
});

describe("revalidação antes do SMTP", () => {
  it("calendário fechado na hora do envio → reagenda, não envia", async () => {
    const c = await novoCliente();
    const abertura = new Date("2026-09-29T11:00:00.000Z");
    fechadoAte(abertura);
    const r = await boasVindas(
      c.id,
      c.email!,
      new Date("2026-09-25T01:00:00.000Z"),
    );
    if (r.kind !== "QUEUED") throw new Error("esperava QUEUED");

    // Na abertura prevista, um feriado recém-cadastrado adia de novo.
    const novaAbertura = new Date("2026-09-30T11:00:00.000Z");
    fechadoAte(novaAbertura);
    const res = await processEmailDeliveryById(r.queueId, abertura);

    expect(res).toBe("queued");
    expect(sendEmail).not.toHaveBeenCalled();
    const row = await linha(r.queueId);
    expect(row.status).toBe("WAITING");
    expect(row.scheduledFor.toISOString()).toBe(novaAbertura.toISOString());
  });

  it("destinatário re-resolvido no envio: e-mail do Client trocado enquanto esperava", async () => {
    const c = await novoCliente("antigo@example.test");
    const abertura = new Date("2026-09-29T11:00:00.000Z");
    fechadoAte(abertura);
    await boasVindas(
      c.id,
      "antigo@example.test",
      new Date("2026-09-25T01:00:00.000Z"),
    );
    await prisma.client.update({
      where: { id: c.id },
      data: { email: "novo@example.test" },
    });

    aberto();
    await varrer(abertura);

    expect(sendEmail).toHaveBeenCalledTimes(1);
    expect(vi.mocked(sendEmail).mock.calls[0][0].to).toBe("novo@example.test");
  });

  it.each([
    ["CANCELLED", "invoice_cancelled"],
    ["PAID", "invoice_paid"],
  ] as const)(
    "cobrança de fatura que virou %s enquanto esperava → CANCELLED, sem e-mail",
    async (status, reason) => {
      const c = await novoCliente();
      const inv = await novaFatura(c.id);
      const abertura = new Date("2026-09-29T11:00:00.000Z");
      fechadoAte(abertura);
      const r = await sendAutomaticEmail({
        eventKey: "billing.charge_issued",
        tenantId: TENANT_ID,
        space: SPACE,
        idempotencyKey: `billing.charge_issued:${inv.id}`,
        clientId: c.id,
        to: c.email!,
        subject: "Cobrança",
        html: "<p>Boleto</p>",
        revalidateInvoiceId: inv.id,
        sideEffects: [{ kind: "mark_invoice_charge_sent", invoiceId: inv.id }],
        now: new Date("2026-09-25T01:00:00.000Z"),
      });
      if (r.kind !== "QUEUED") throw new Error("esperava QUEUED");
      await prisma.invoice.update({ where: { id: inv.id }, data: { status } });

      aberto();
      const res = await processEmailDeliveryById(r.queueId, abertura);

      expect(res).toBe("cancelled");
      expect(sendEmail).not.toHaveBeenCalled();
      expect((await linha(r.queueId)).lastError).toBe(reason);
      const depois = await prisma.invoice.findUniqueOrThrow({
        where: { id: inv.id },
      });
      expect(depois.chargeSentAt).toBeNull();
    },
  );

  it("recibo de fatura que deixou de estar paga → CANCELLED, sem e-mail", async () => {
    const c = await novoCliente();
    const inv = await novaFatura(c.id, "PAID");
    const abertura = new Date("2026-09-29T11:00:00.000Z");
    fechadoAte(abertura);
    const r = await sendAutomaticEmail({
      eventKey: "billing.payment_confirmed",
      tenantId: TENANT_ID,
      space: SPACE,
      idempotencyKey: `billing.payment_confirmed:${inv.id}`,
      clientId: c.id,
      to: c.email!,
      subject: "Recibo",
      html: "<p>Pago</p>",
      revalidatePaidInvoiceId: inv.id,
      recipientHint: {
        kind: "client_email",
        clientId: c.id,
        financePreferred: true,
      },
      now: new Date("2026-09-25T01:00:00.000Z"),
    });
    if (r.kind !== "QUEUED") throw new Error("esperava QUEUED");
    await prisma.invoice.update({
      where: { id: inv.id },
      data: { status: "PENDING", paidAt: null },
    });

    aberto();
    expect(await processEmailDeliveryById(r.queueId, abertura)).toBe(
      "cancelled",
    );
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it("recibo FINANCE sem destinatário funcional cai no e-mail do Client", async () => {
    const c = await novoCliente("financeiro-fallback@example.test");
    const inv = await novaFatura(c.id, "PAID");
    const now = new Date("2026-09-24T15:00:00.000Z");

    const r = await sendAutomaticEmail({
      eventKey: "billing.payment_confirmed",
      tenantId: TENANT_ID,
      space: SPACE,
      idempotencyKey: `billing.payment_confirmed:${inv.id}`,
      clientId: c.id,
      to: "snapshot@example.test",
      subject: "Recibo",
      html: "<p>Pago</p>",
      revalidatePaidInvoiceId: inv.id,
      recipientHint: {
        kind: "client_email",
        clientId: c.id,
        financePreferred: true,
      },
      now,
    });

    expect(r.kind).toBe("SENT");
    expect(vi.mocked(sendEmail).mock.calls[0][0].to).toBe(
      "financeiro-fallback@example.test",
    );
  });
});

describe("falha de SMTP", () => {
  it("não desfaz o evento, agenda retry e não duplica envio", async () => {
    const c = await novoCliente();
    const inv = await novaFatura(c.id);
    const now = new Date("2026-09-24T15:00:00.000Z");
    vi.mocked(sendEmail).mockResolvedValueOnce({
      success: false,
      error: "ECONNREFUSED",
    });

    const r = await sendAutomaticEmail({
      eventKey: "billing.charge_issued",
      tenantId: TENANT_ID,
      space: SPACE,
      idempotencyKey: `billing.charge_issued:${inv.id}`,
      clientId: c.id,
      to: c.email!,
      subject: "Cobrança",
      html: "<p>Boleto</p>",
      revalidateInvoiceId: inv.id,
      sideEffects: [{ kind: "mark_invoice_charge_sent", invoiceId: inv.id }],
      now,
    });

    expect(r.kind).toBe("FAILED");
    const row = await prisma.emailDeliveryQueue.findFirstOrThrow({
      where: { tenantId: TENANT_ID },
    });
    expect(row.status).toBe("WAITING");
    expect(row.attempts).toBe(1);
    expect(row.scheduledFor.getTime()).toBe(now.getTime() + 15 * 60_000);
    expect(
      (await prisma.invoice.findUniqueOrThrow({ where: { id: inv.id } }))
        .status,
    ).toBe("PENDING");

    // Antes do retry: nada sai.
    expect((await varrer(new Date(now.getTime() + 60_000))).due).toBe(0);
    // No retry: sai uma vez e marca a cobrança.
    const retry = await varrer(new Date(now.getTime() + 15 * 60_000));
    expect(retry.sent).toBe(1);
    expect(sendEmail).toHaveBeenCalledTimes(2);
    expect(
      (await prisma.invoice.findUniqueOrThrow({ where: { id: inv.id } }))
        .chargeSentAt,
    ).not.toBeNull();
    await varrer(new Date(now.getTime() + 60 * 60_000));
    expect(sendEmail).toHaveBeenCalledTimes(2);
  });
});

describe("anexo por referência ao volume de uploads", () => {
  let dir = "";
  const anterior = process.env.UPLOAD_DIR;

  beforeEach(async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), "lf-anexo-"));
    process.env.UPLOAD_DIR = dir;
  });

  afterEach(async () => {
    if (anterior === undefined) delete process.env.UPLOAD_DIR;
    else process.env.UPLOAD_DIR = anterior;
    await rm(dir, { recursive: true, force: true });
  });

  async function documentacao(
    clientId: string,
    to: string,
    uploadPath: string,
  ) {
    return sendAutomaticEmail({
      eventKey: "project.documentation_delivered",
      tenantId: TENANT_ID,
      space: SPACE,
      idempotencyKey: `project.documentation:${clientId}`,
      eventOccurredAt: new Date("2026-09-25T01:00:00.000Z"),
      clientId,
      to,
      subject: "Documentação do projeto — X",
      html: "<p>Segue</p>",
      recipientHint: { kind: "client_email", clientId },
      attachments: [
        { filename: "doc.pdf", uploadPath, contentType: "application/pdf" },
      ],
      now: new Date("2026-09-25T01:00:00.000Z"),
    });
  }

  it("enfileirado à noite, sai na reabertura com os bytes lidos do disco", async () => {
    const c = await novoCliente();
    const saved = await saveUpload(
      new File([Buffer.from("%PDF-1.7 teste")], "doc.pdf", {
        type: "application/pdf",
      }),
      "arquivos/teste",
    );
    const abertura = new Date("2026-09-29T11:00:00.000Z");
    fechadoAte(abertura);

    const r = await documentacao(c.id, c.email!, saved.filePath);
    expect(r.kind).toBe("QUEUED");
    if (r.kind !== "QUEUED") return;
    // Na fila só a referência — nunca os bytes.
    expect(JSON.stringify((await linha(r.queueId)).payload)).not.toContain(
      "%PDF",
    );

    aberto();
    expect((await varrer(abertura)).sent).toBe(1);
    const [opts] = vi.mocked(sendEmail).mock.calls[0];
    expect(opts.attachments).toEqual([
      {
        filename: "doc.pdf",
        content: Buffer.from("%PDF-1.7 teste"),
        contentType: "application/pdf",
      },
    ]);
  });

  it("arquivo sumiu do volume: não envia e conta a tentativa como falha", async () => {
    const c = await novoCliente();
    const abertura = new Date("2026-09-29T11:00:00.000Z");
    fechadoAte(abertura);
    const r = await documentacao(
      c.id,
      c.email!,
      "arquivos/teste/nao-existe.pdf",
    );
    if (r.kind !== "QUEUED") throw new Error("esperava QUEUED");

    aberto();
    expect(await processEmailDeliveryById(r.queueId, abertura)).toBe("failed");
    expect(sendEmail).not.toHaveBeenCalled();
    const row = await linha(r.queueId);
    expect(row.attempts).toBe(1);
    expect(row.status).toBe("WAITING");
  });
});
