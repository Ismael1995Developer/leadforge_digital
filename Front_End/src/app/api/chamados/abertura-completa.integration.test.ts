/**
 * Abertura de ticket ponta a ponta — Postgres real (`leadforge_test`).
 *
 * Os testes de Playwright interceptam o POST de propósito, porque o servidor
 * de desenvolvimento aponta para `leadforge_dev`. Este aqui faz o caminho
 * INTEIRO de verdade, no banco de teste: multipart com anexo → rota pública →
 * OS gerada → ticket persistido → anexo no volume → leitura pelo detalhe
 * interno → download autorizado.
 *
 * É o teste que prova que as peças se encaixam. Cada uma tem a sua suíte; o
 * que nenhuma delas cobre é a costura entre elas.
 *
 * Como rodar localmente:
 *   npm run test -- chamados/abertura-completa
 */

import { promises as fs } from "fs";
import path from "path";
import { randomUUID } from "crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

vi.mock("@/auth", () => ({ auth: vi.fn() }));
const cookieStore: Record<string, string> = { lf_space: "myfamily" };
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) =>
      cookieStore[name] ? { name, value: cookieStore[name] } : undefined,
    set: (name: string, value: string) => {
      cookieStore[name] = value;
    },
  }),
}));
// O e-mail de abertura não é o objeto deste teste, e o SMTP não existe aqui —
// um teste jamais pode alcançar um servidor real. O mock é do módulo `sender`
// (de onde TODOS importam; o índice `@backend/lib/email` só o reexporta): mockar só o
// índice deixaria o aviso de abertura, que importa do `sender`, falando com o
// SMTP de verdade.
vi.mock("@backend/lib/email/sender", async (importOriginal) => {
  const real =
    await importOriginal<typeof import("@backend/lib/email/sender")>();
  return { ...real, sendEmail: vi.fn().mockResolvedValue({ success: true }) };
});

import { auth } from "@/auth";
import { prisma } from "@backend/lib/prisma";
import { uploadRoot } from "@backend/lib/uploads/storage";
import { parseProtocol } from "@backend/lib/tickets/protocol";
import { getTicket } from "@backend/lib/tickets/repository";
import { POST as abrirTicket } from "./route";
import { getTicketAttachmentForDownload } from "@backend/lib/tickets/repository";
import { readUpload } from "@backend/lib/uploads/storage";
import { attachmentHeaders } from "@backend/lib/tickets/attachment-serving";
import {
  isVerifiedRasterImage,
  SIGNATURE_HEAD_BYTES,
} from "@backend/lib/tickets/file-signature";
import { grantAgencyMembership } from "../../../../../test/agency-tenant";

/**
 * PNG mínimo de verdade — a rota confere a ASSINATURA dos bytes, então um
 * conteúdo inventado seria recusado antes de chegar ao banco.
 *
 * `Buffer` em vez de `Uint8Array` só por tipagem: `BlobPart` exige um
 * `ArrayBufferView<ArrayBuffer>`, e o `Uint8Array` genérico do TS não casa.
 */
const PNG_REAL = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49,
  0x48, 0x44, 0x52,
]);

const criados = { tickets: [] as string[], users: [] as string[] };
const arquivosGravados: string[] = [];

function pedidoComAnexo(nome: string, bytes: Buffer, assunto: string) {
  const form = new FormData();
  form.append(
    "dados",
    JSON.stringify({
      space: "myfamily",
      type: "suporte",
      category: "impressora",
      subject: assunto,
      description: "A impressora do setor parou de responder.",
      requesterName: "Fulano de Tal",
      requesterEmail: "fulano@exemplo.test",
      priority: "MEDIUM",
      workImpact: "BLOCKED",
      consent: true,
    }),
  );
  // `new Uint8Array(bytes)` reembala num ArrayBuffer concreto: o tipo
  // genérico de Buffer/Uint8Array no TS não satisfaz `BlobPart`.
  form.append(
    "anexos",
    new File([new Uint8Array(bytes)], nome, { type: "image/png" }),
  );
  return new NextRequest("http://localhost/api/chamados", {
    method: "POST",
    body: form,
  });
}

async function logarInterno() {
  const user = await prisma.user.create({
    data: {
      email: `${randomUUID()}@exemplo.test`,
      password: "x",
      name: "Interno",
      role: "admin",
      spaces: ["myfamily"],
    },
  });
  await grantAgencyMembership(user.id);
  criados.users.push(user.id);
  vi.mocked(auth).mockResolvedValue({
    user: {
      id: user.id,
      role: "admin",
      name: "Interno",
      tenantId: "leadforge",
    },
  } as unknown as Awaited<ReturnType<typeof auth>>);
  return user;
}

beforeEach(() => {
  cookieStore.lf_space = "myfamily";
  vi.mocked(auth).mockResolvedValue(null as never);
});

afterEach(async () => {
  const ids = criados.tickets.splice(0);
  if (ids.length) {
    await prisma.ticketEmailDelivery.deleteMany({
      where: { ticketId: { in: ids } },
    });
    await prisma.notification.deleteMany({
      where: { entityType: "ticket", entityId: { in: ids } },
    });
    await prisma.ticketAttachment.deleteMany({
      where: { ticketId: { in: ids } },
    });
    await prisma.task.deleteMany({ where: { ticketId: { in: ids } } });
    await prisma.ticket.deleteMany({ where: { id: { in: ids } } });
  }
  const u = criados.users.splice(0);
  if (u.length) await prisma.user.deleteMany({ where: { id: { in: u } } });
  for (const rel of arquivosGravados.splice(0)) {
    await fs.unlink(path.join(uploadRoot(), rel)).catch(() => {});
  }
});

describe("abertura real com anexo, do portal ao download", () => {
  it("percorre o caminho inteiro", async () => {
    const assunto = `Impressora ${randomUUID().slice(0, 6)}`;

    // 1. ABERTURA — multipart, como o portal envia quando há anexo.
    const res = await abrirTicket(
      pedidoComAnexo("print.png", PNG_REAL, assunto),
    );
    expect(res.status).toBe(200);
    const body = await res.json();

    // 2. OS — no formato pedido, e distinta do id interno.
    const protocolo: string = body.ticket.protocol;
    expect(parseProtocol(protocolo)).not.toBeNull();
    expect(protocolo).toMatch(/^OS-\d{4}-\d{6}$/);
    expect(protocolo).not.toBe(body.ticket.id);
    expect(protocolo).not.toBe(body.ticket.code);

    // 3. PERSISTÊNCIA — o ticket existe mesmo, com o que foi enviado.
    const ticketId: string = body.ticket.id;
    criados.tickets.push(ticketId);
    const persistido = await prisma.ticket.findUniqueOrThrow({
      where: { id: ticketId },
      include: { attachments: true },
    });
    expect(persistido.subject).toBe(assunto);
    expect(persistido.protocol).toBe(protocolo);
    // A resposta do solicitante a "consegue continuar trabalhando?".
    expect(persistido.workImpact).toBe("BLOCKED");
    expect(persistido.category).toBe("impressora");

    // 4. ANEXO — linha no banco e bytes no volume.
    expect(persistido.attachments).toHaveLength(1);
    const anexo = persistido.attachments[0];
    arquivosGravados.push(anexo.filePath);
    expect(anexo.fileName).toBe("print.png");
    const noDisco = await fs.readFile(path.join(uploadRoot(), anexo.filePath));
    expect(noDisco.equals(PNG_REAL)).toBe(true);

    // 5. TRIAGEM — o detalhe interno entrega o anexo para a tela, com a
    //    prévia decidida pelo servidor e SEM o caminho físico.
    await logarInterno();
    const detalhe = await getTicket(ticketId);
    expect(detalhe?.attachments).toHaveLength(1);
    const daTela = detalhe!.attachments[0];
    expect(daTela.fileName).toBe("print.png");
    expect(daTela.canPreview).toBe(true);
    expect(JSON.stringify(daTela)).not.toContain("uploads");
    expect(JSON.stringify(daTela)).not.toContain(anexo.filePath);

    // 6. DOWNLOAD — mesma regra da borda Nest (lib + bytes + cabeçalhos).
    const meta = await getTicketAttachmentForDownload(ticketId, anexo.id);
    expect(meta).not.toBeNull();
    const buf = await readUpload(meta!.filePath);
    expect(buf.equals(PNG_REAL)).toBe(true);
    const raster = isVerifiedRasterImage(
      meta!.fileName,
      new Uint8Array(buf.subarray(0, SIGNATURE_HEAD_BYTES)),
    );
    const headers = attachmentHeaders(meta!.fileName, buf.length, raster);
    expect(headers["Content-Disposition"]).toMatch(/^inline;/);
    expect(headers["X-Content-Type-Options"]).toBe("nosniff");
  });

  it("conteúdo falso é recusado ANTES de gravar qualquer coisa", async () => {
    // Extensão e MIME dizem PNG; os bytes são de executável.
    const executavel = Buffer.from([0x4d, 0x5a, 0x90, 0x00]);
    const antes = await prisma.ticket.count();

    const res = await abrirTicket(
      pedidoComAnexo("print.png", executavel, "Tentativa"),
    );
    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(/executável/i);

    // Nenhum ticket criado, nenhum arquivo no volume.
    expect(await prisma.ticket.count()).toBe(antes);
  });

  it("abertura SEM anexo continua funcionando, e gera OS igual", async () => {
    const res = await abrirTicket(
      new NextRequest("http://localhost/api/chamados", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          space: "myfamily",
          type: "duvida",
          requesterName: "Sicrana",
          requesterEmail: "sicrana@exemplo.test",
          consent: true,
        }),
      }),
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    criados.tickets.push(body.ticket.id);
    expect(parseProtocol(body.ticket.protocol)).not.toBeNull();

    const t = await prisma.ticket.findUniqueOrThrow({
      where: { id: body.ticket.id },
      include: { attachments: true },
    });
    expect(t.attachments).toHaveLength(0);
  });
});
