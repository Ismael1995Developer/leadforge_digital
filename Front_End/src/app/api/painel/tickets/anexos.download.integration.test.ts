/**
 * Download de anexo — autorização e isolamento, contra Postgres real.
 *
 * O anexo é evidência enviada por alguém de fora. O que se prova aqui é que
 * ele só é alcançável PELO TICKET certo, no tenant e no espaço certos, e que
 * a resposta não transforma o upload em execução nem entrega o caminho do
 * disco.
 *
 * Como rodar localmente:
 *   npm run test -- tickets/anexos.download
 */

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

import { auth } from "@/auth";
import { prisma } from "@backend/lib/prisma";
import { saveUpload } from "@backend/lib/uploads/storage";
import { GET as baixar } from "./[id]/anexos/[attachmentId]/download/route";

const TENANT = "leadforge";
const criados = { tickets: [] as string[], users: [] as string[] };
let seq = 0;

/** Um arquivo de verdade no volume — `readUpload` precisa achar bytes. */
async function arquivo(nome: string, conteudo = "conteudo") {
  const file = new File([conteudo], nome, { type: "image/png" });
  return saveUpload(file, "tickets/teste");
}

async function ticketCom(
  anexoNome: string,
  opts: { space?: string; tenantId?: string } = {},
) {
  seq++;
  const salvo = await arquivo(anexoNome);
  const t = await prisma.ticket.create({
    data: {
      tenantId: opts.tenantId ?? TENANT,
      space: opts.space ?? "myfamily",
      number: 900000 + seq,
      code: `MF-TST${seq}`,
      type: "suporte",
      requesterName: "Fulano",
      requesterEmail: "fulano@exemplo.test",
      attachments: {
        create: {
          fileName: salvo.fileName,
          filePath: salvo.filePath,
          mimeType: salvo.mimeType,
          size: salvo.size,
        },
      },
    },
    include: { attachments: true },
  });
  criados.tickets.push(t.id);
  return { ticket: t, anexo: t.attachments[0] };
}

async function logar() {
  const user = await prisma.user.create({
    data: {
      email: `${randomUUID()}@exemplo.test`,
      password: "x",
      name: "Interno",
      role: "admin",
      spaces: ["myfamily"],
    },
  });
  criados.users.push(user.id);
  vi.mocked(auth).mockResolvedValue({
    user: { id: user.id, role: "admin", name: "Interno", tenantId: TENANT },
  } as unknown as Awaited<ReturnType<typeof auth>>);
  return user;
}

const req = () => new NextRequest("http://localhost/download");
const params = (id: string, attachmentId: string) => ({
  params: Promise.resolve({ id, attachmentId }),
});

beforeEach(() => {
  cookieStore.lf_space = "myfamily";
});

afterEach(async () => {
  const ids = criados.tickets.splice(0);
  if (ids.length) {
    await prisma.ticketAttachment.deleteMany({
      where: { ticketId: { in: ids } },
    });
    await prisma.ticket.deleteMany({ where: { id: { in: ids } } });
  }
  const u = criados.users.splice(0);
  if (u.length) await prisma.user.deleteMany({ where: { id: { in: u } } });
  // O tenant criado para o teste de isolamento sai junto. Teste que deixa
  // inquilino órfão no banco é exatamente o que entulhou o ambiente antes.
  await prisma.tenant.deleteMany({ where: { id: "outro-inquilino" } });
  vi.mocked(auth).mockReset();
});

describe("acesso", () => {
  it("sem sessão: 401, e nenhum byte do arquivo sai", async () => {
    const { ticket, anexo } = await ticketCom("print.png");
    vi.mocked(auth).mockResolvedValue(null as never);

    const res = await baixar(req(), params(ticket.id, anexo.id));
    expect(res.status).toBe(401);
    expect(await res.text()).not.toContain("conteudo");
  });

  it("autenticado no espaço certo: baixa", async () => {
    await logar();
    const { ticket, anexo } = await ticketCom("print.png");

    const res = await baixar(req(), params(ticket.id, anexo.id));
    expect(res.status).toBe(200);
    expect(await res.text()).toBe("conteudo");
  });
});

describe("isolamento", () => {
  it("anexo de OUTRO ticket não é alcançável trocando o id na URL", async () => {
    await logar();
    const a = await ticketCom("a.png");
    const b = await ticketCom("b.png");

    // id do ticket A + id do anexo de B: o par não existe.
    const res = await baixar(req(), params(a.ticket.id, b.anexo.id));
    expect(res.status).toBe(404);
  });

  it("anexo de outro ESPAÇO não sai, mesmo com o par correto", async () => {
    await logar();
    const outro = await ticketCom("solar.png", { space: "solar" });

    cookieStore.lf_space = "myfamily";
    const res = await baixar(req(), params(outro.ticket.id, outro.anexo.id));
    expect(res.status).toBe(404);
  });

  it("anexo de outro TENANT não sai", async () => {
    await logar();
    await prisma.tenant.upsert({
      where: { id: "outro-inquilino" },
      update: {},
      create: {
        id: "outro-inquilino",
        slug: "outro-inquilino",
        name: "Outro",
      },
    });
    const alheio = await ticketCom("alheio.png", {
      tenantId: "outro-inquilino",
    });

    const res = await baixar(req(), params(alheio.ticket.id, alheio.anexo.id));
    expect(res.status).toBe(404);
  });

  it("id inexistente é 404 — nunca 403, que confirmaria a existência", async () => {
    await logar();
    const { ticket } = await ticketCom("print.png");
    const res = await baixar(req(), params(ticket.id, "nao-existe"));
    expect(res.status).toBe(404);
  });
});

describe("a resposta não vira execução nem mapa do disco", () => {
  it("imagem desce com nosniff, CSP e sem cache compartilhado", async () => {
    await logar();
    const { ticket, anexo } = await ticketCom("print.png");

    const res = await baixar(req(), params(ticket.id, anexo.id));
    expect(res.headers.get("X-Content-Type-Options")).toBe("nosniff");
    expect(res.headers.get("Content-Security-Policy")).toContain("sandbox");
    expect(res.headers.get("Cache-Control")).toContain("no-store");
  });

  it("nenhum cabeçalho revela o caminho no volume", async () => {
    await logar();
    const { ticket, anexo } = await ticketCom("print.png");

    const res = await baixar(req(), params(ticket.id, anexo.id));
    const cabecalhos = JSON.stringify([...res.headers.entries()]);
    expect(cabecalhos).not.toContain("uploads");
    expect(cabecalhos).not.toContain("tickets/teste");
  });

  it("arquivo perigoso BAIXA, não abre — mesmo se gravado como image/png", async () => {
    await logar();
    seq++;
    // O upload declarou `image/png`; o nome diz `.svg`. Quem manda é o NOSSO
    // tipo, derivado da extensão — e SVG nunca abre na página.
    const salvo = await saveUpload(
      new File(["<svg onload=alert(1)>"], "vetor.svg", { type: "image/png" }),
      "tickets/teste",
    );
    const t = await prisma.ticket.create({
      data: {
        tenantId: TENANT,
        space: "myfamily",
        number: 900000 + seq,
        code: `MF-SVG${seq}`,
        type: "suporte",
        requesterName: "F",
        requesterEmail: "f@exemplo.test",
        attachments: { create: { ...salvo } },
      },
      include: { attachments: true },
    });
    criados.tickets.push(t.id);

    const res = await baixar(req(), params(t.id, t.attachments[0].id));
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Disposition")).toMatch(/^attachment;/);
    expect(res.headers.get("Content-Type")).not.toContain("image");
    expect(res.headers.get("Content-Type")).not.toContain("svg");
  });
});
