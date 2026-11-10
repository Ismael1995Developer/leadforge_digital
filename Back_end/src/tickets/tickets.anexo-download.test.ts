/**
 * Download de anexo de chamado pela rota REAL do Nest (controller + guard de
 * erro), com sessão e repositório simulados e um volume temporário de verdade.
 *
 * Cobre: PDF abre na aba, Word/Excel baixam com tipo correto, arquivo ausente
 * no volume vira 404 com mensagem clara (não 500), cabeçalhos de proteção
 * presentes e anexo de outro chamado/tenant não é servido.
 */
import "reflect-metadata";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { promises as fs } from "fs";
import os from "os";
import path from "path";

const getAttachment = vi.fn();
const requireUser = vi.fn();

vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("@backend/lib/tickets/scope", async (orig) => ({
  ...(await orig<object>()),
  requireTicketsUser: () => requireUser(),
}));
vi.mock("@backend/lib/tickets/repository", async (orig) => ({
  ...(await orig<object>()),
  getTicketAttachmentForDownload: (...a: unknown[]) => getAttachment(...a),
}));

import { type INestApplication } from "@nestjs/common";
import { APP_FILTER } from "@nestjs/core";
import { Test } from "@nestjs/testing";
import request from "supertest";
import { ForbiddenError } from "@backend/lib/api";
import { HttpErrorFilter } from "../platform/http-error.filter";
import { TicketsController } from "./tickets.controller";

let app: INestApplication;
let dir: string;
const anteriorUploadDir = process.env.UPLOAD_DIR;

const PDF = Buffer.from("%PDF-1.4\n%conteudo de teste\n");
const ZIP = Buffer.concat([
  Buffer.from([0x50, 0x4b, 0x03, 0x04]),
  Buffer.from("conteudo de teste"),
]);

async function gravar(rel: string, conteudo: Buffer) {
  const abs = path.join(dir, rel);
  await fs.mkdir(path.dirname(abs), { recursive: true });
  await fs.writeFile(abs, conteudo);
}

beforeAll(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), "anexos-ticket-"));
  process.env.UPLOAD_DIR = dir;
  await gravar("tickets/suporte/a1-nota.pdf", PDF);
  await gravar("tickets/suporte/a2-contrato.docx", ZIP);
  await gravar("tickets/suporte/a3-planilha.xlsx", ZIP);
  await gravar("tickets/suporte/a4-falso.pdf", Buffer.from("<html>oi</html>"));

  const modulo = await Test.createTestingModule({
    controllers: [TicketsController],
    providers: [{ provide: APP_FILTER, useClass: HttpErrorFilter }],
  }).compile();
  app = modulo.createNestApplication({ logger: false });
  await app.init();
});

afterAll(async () => {
  await app?.close();
  if (anteriorUploadDir === undefined) delete process.env.UPLOAD_DIR;
  else process.env.UPLOAD_DIR = anteriorUploadDir;
  await fs.rm(dir, { recursive: true, force: true });
});

beforeEach(() => {
  getAttachment.mockReset();
  requireUser.mockReset();
  requireUser.mockResolvedValue({ id: "u1" });
});

const url = "/api/painel/tickets/t1/anexos/a/download";

/** Corpo binário como Buffer, qualquer que seja o Content-Type. */
function baixar() {
  return request(app.getHttpServer())
    .get(url)
    .buffer(true)
    .parse((res, cb) => {
      const partes: Buffer[] = [];
      res.on("data", (c: Buffer) => partes.push(c));
      res.on("end", () => cb(null, Buffer.concat(partes)));
    });
}

function anexo(fileName: string, filePath: string) {
  getAttachment.mockResolvedValue({ fileName, filePath });
}

describe("GET anexo de chamado", () => {
  it("PDF verdadeiro abre na aba (inline) com application/pdf", async () => {
    anexo("nota.pdf", "tickets/suporte/a1-nota.pdf");
    const res = await baixar();
    expect(res.status).toBe(200);
    expect(res.headers["content-type"]).toContain("application/pdf");
    expect(res.headers["content-disposition"]).toMatch(/^inline;/);
    expect(res.headers["x-content-type-options"]).toBe("nosniff");
    expect(res.headers["cache-control"]).toContain("no-store");
    expect(Buffer.from(res.body).equals(PDF)).toBe(true);
  });

  it("PDF falso (conteúdo HTML) baixa, nunca abre", async () => {
    anexo("falso.pdf", "tickets/suporte/a4-falso.pdf");
    const res = await baixar();
    expect(res.status).toBe(200);
    expect(res.headers["content-disposition"]).toMatch(/^attachment;/);
    expect(res.headers["content-security-policy"]).toContain("sandbox");
  });

  it("DOCX baixa com o tipo do Word e os bytes íntegros", async () => {
    anexo("contrato.docx", "tickets/suporte/a2-contrato.docx");
    const res = await baixar();
    expect(res.status).toBe(200);
    expect(res.headers["content-type"]).toContain(
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    );
    expect(res.headers["content-disposition"]).toMatch(/^attachment;/);
    expect(res.headers["x-content-type-options"]).toBe("nosniff");
    expect(Buffer.from(res.body).equals(ZIP)).toBe(true);
  });

  it("XLSX baixa com o tipo do Excel", async () => {
    anexo("planilha.xlsx", "tickets/suporte/a3-planilha.xlsx");
    const res = await baixar();
    expect(res.status).toBe(200);
    expect(res.headers["content-type"]).toContain(
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    );
    expect(res.headers["content-disposition"]).toMatch(/^attachment;/);
  });

  it("anexo inexistente no banco (outro chamado/tenant) → 404", async () => {
    getAttachment.mockResolvedValue(null);
    const res = await baixar();
    expect(res.status).toBe(404);
  });

  it("arquivo sumiu do volume → 404 com mensagem clara, não 500", async () => {
    anexo("sumiu.pdf", "tickets/suporte/nao-existe.pdf");
    const res = await baixar();
    expect(res.status).toBe(404);
    expect(Buffer.from(res.body).toString("utf8")).toMatch(/arquivo/i);
    expect(Buffer.from(res.body).toString("utf8")).not.toContain(dir);
  });

  it("caminho com path traversal gravado no banco nunca é lido", async () => {
    anexo("x.pdf", "../../etc/passwd");
    const res = await baixar();
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(res.status).toBeLessThan(500);
    expect(Buffer.from(res.body).toString("utf8")).not.toContain("root:");
  });

  it("sem permissão nos Tickets → 403 e o repositório nem é consultado", async () => {
    requireUser.mockRejectedValue(new ForbiddenError("Sem acesso"));
    const res = await baixar();
    expect(res.status).toBe(403);
    expect(getAttachment).not.toHaveBeenCalled();
  });
});
