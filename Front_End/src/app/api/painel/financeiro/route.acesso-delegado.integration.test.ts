/**
 * Acesso DELEGADO ao Financeiro — Postgres real, pelas rotas de verdade.
 *
 * Decisão do proprietário (2026-10-08): o dono concede, por usuário e espaço,
 * ver / lançar / salários-pró-labore-distribuição — a uma pessoa ou a um
 * agente de IA. A chave de API do agente só vale pela concessão e só nas
 * rotas de lançamento; nunca exclui.
 *
 * Como rodar localmente:
 *   set -a; . ./.env.prospect.test.local; set +a
 *   npm run test -- financeiro/route.acesso-delegado.integration
 */

import { randomUUID } from "crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

vi.mock("@/auth", () => ({ auth: vi.fn() }));
// A quitação passa por `afterInvoiceSettled`: nenhum e-mail sai em teste.
vi.mock("@backend/lib/email/sender", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@backend/lib/email/sender")>();
  return {
    ...actual,
    sendEmail: vi
      .fn()
      .mockResolvedValue({ success: false, error: "sem SMTP em teste" }),
  };
});
const cookieStore: Record<string, string> = {};
const headerStore: Record<string, string> = {};
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) =>
      cookieStore[name] ? { name, value: cookieStore[name] } : undefined,
    set: (name: string, value: string) => {
      cookieStore[name] = value;
    },
  }),
  headers: async () => ({
    get: (name: string) => headerStore[name.toLowerCase()] ?? null,
  }),
}));

import { auth } from "@/auth";
import { prisma } from "@backend/lib/prisma";
import { generateApiKey, hashApiKey } from "@backend/lib/auth/api-key-format";
import {
  listFinanceGrants,
  setFinanceGrants,
} from "@backend/lib/financeiro/access-grants";
import { GET as listar, POST as criar } from "./route";
import { GET as lucro } from "./distribuicao-lucro/route";
import { POST as recorrentes } from "./recorrentes/route";
import {
  GET as detalhar,
  PATCH as editar,
  DELETE as excluir,
} from "./[id]/route";
import { POST as pagar } from "./[id]/pagar/route";

const sufixo = randomUUID().slice(0, 8);
const TENANT = `fin-deleg-${sufixo}`;
const criados = {
  users: [] as string[],
  invoices: [] as string[],
};

async function usuario(opts: {
  role?: string;
  owner?: boolean;
  kind?: "HUMAN" | "AI";
  spaces?: string[];
}) {
  const user = await prisma.user.create({
    data: {
      email: `${randomUUID()}@delegado.test`,
      password: "x",
      name: opts.kind === "AI" ? "Agente financeiro" : "Pessoa",
      role: opts.role ?? "colaborador",
      kind: opts.kind ?? "HUMAN",
      spaces: opts.spaces ?? ["marketing", "solar"],
    },
  });
  criados.users.push(user.id);
  await prisma.tenantMembership.create({
    data: {
      tenantId: TENANT,
      userId: user.id,
      role: opts.owner ? "owner" : "member",
      active: true,
    },
  });
  return user;
}

async function lancamento(
  description: string,
  space = "marketing",
  status: "PENDING" | "PAID" = "PENDING",
) {
  const i = await prisma.invoice.create({
    data: {
      tenantId: TENANT,
      space,
      type: "PAYABLE",
      description,
      amount: 4000,
      dueDate: new Date("2026-02-05"),
      status,
      paidAt: status === "PAID" ? new Date("2026-02-05") : null,
    },
  });
  criados.invoices.push(i.id);
  return i;
}

function sessao(user: { id: string; role: string; spaces?: string[] } | null) {
  for (const k of Object.keys(headerStore)) delete headerStore[k];
  vi.mocked(auth).mockResolvedValue(
    (user
      ? {
          user: {
            id: user.id,
            role: user.role,
            name: "Teste",
            tenantId: TENANT,
            // Como o JWT carrega: sem isto o cookie de espaço de um
            // colaborador cairia no espaço padrão.
            spaces: user.spaces ?? [],
          },
        }
      : null) as unknown as Awaited<ReturnType<typeof auth>>,
  );
}

/** Chamada pela chave do agente: sem sessão, header Bearer + espaço. */
async function chave(agentId: string, space: string) {
  vi.mocked(auth).mockResolvedValue(
    null as unknown as Awaited<ReturnType<typeof auth>>,
  );
  const { key, prefix } = generateApiKey();
  await prisma.userApiKey.create({
    data: {
      tenantId: TENANT,
      userId: agentId,
      name: "teste",
      prefix,
      keyHash: hashApiKey(key),
    },
  });
  headerStore.authorization = `Bearer ${key}`;
  headerStore["x-leadforge-space"] = space;
}

async function dono() {
  const owner = await usuario({ role: "admin", owner: true });
  return { tenantId: TENANT, actorId: owner.id, master: false };
}

const url = "http://localhost/api/painel/financeiro";
const get = () => new NextRequest(url);
const req = (path: string, method: string, body?: unknown) =>
  new NextRequest(`${url}${path}`, {
    method,
    headers: { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
const params = (id: string) => ({ params: Promise.resolve({ id }) });
const descricoes = async (res: Response) =>
  ((await res.json()).invoices as { description: string }[]).map(
    (i) => i.description,
  );

beforeEach(async () => {
  for (const k of Object.keys(cookieStore)) delete cookieStore[k];
  for (const k of Object.keys(headerStore)) delete headerStore[k];
  cookieStore.lf_space = "marketing";
  await prisma.tenant.create({
    data: { id: TENANT, slug: TENANT, name: TENANT },
  });
});

afterEach(async () => {
  const inv = criados.invoices.splice(0);
  await prisma.invoice.deleteMany({
    where: { OR: [{ id: { in: inv } }, { tenantId: TENANT }] },
  });
  const u = criados.users.splice(0);
  await prisma.financeAccessGrant.deleteMany({ where: { tenantId: TENANT } });
  await prisma.userApiKey.deleteMany({ where: { userId: { in: u } } });
  await prisma.userActivityEvent.deleteMany({ where: { tenantId: TENANT } });
  await prisma.tenantMembership.deleteMany({ where: { userId: { in: u } } });
  await prisma.user.deleteMany({ where: { id: { in: u } } });
  await prisma.tenant.deleteMany({ where: { id: TENANT } });
  vi.restoreAllMocks();
});

describe("salários e pró-labore — pessoa", () => {
  it("sem a permissão não vê pró-labore; com ela no espaço, vê e cancela só ali", async () => {
    const escopo = await dono();
    const suporte = await usuario({ role: "admin" });
    const proLabore = await lancamento(
      "Pró-labore janeiro",
      "marketing",
      "PAID",
    );
    const proLaboreSolar = await lancamento(
      "Pró-labore janeiro",
      "solar",
      "PAID",
    );
    await lancamento("Aluguel", "marketing");

    // Hoje: admin operacional não vê, e o modal explica o porquê.
    sessao({ id: suporte.id, role: "admin" });
    expect(await descricoes(await listar(get()))).toEqual(["Aluguel"]);
    expect((await detalhar(get(), params(proLabore.id))).status).toBe(404);
    const negado = await lucro();
    expect(negado.status).toBe(403);
    expect((await negado.json()).error).toMatch(/quem ele liberar/);

    // O dono libera salários no LeadForge Digital (marketing).
    await setFinanceGrants(
      suporte.id,
      "marketing",
      ["READ", "SENSITIVE"],
      escopo,
    );

    sessao({ id: suporte.id, role: "admin" });
    expect(await descricoes(await listar(get()))).toContain(
      "Pró-labore janeiro",
    );
    expect((await lucro()).status).toBe(200);
    const cancelado = await editar(
      req(`/${proLabore.id}`, "PATCH", {
        canceled: true,
        cancelReason: "Empresa não vai pagar",
      }),
      params(proLabore.id),
    );
    expect(cancelado.status).toBe(200);
    expect((await cancelado.json()).invoice.status).toBe("CANCELLED");

    // Só naquele espaço: na Ultratech (solar) continua escondido.
    cookieStore.lf_space = "solar";
    expect(await descricoes(await listar(get()))).not.toContain(
      "Pró-labore janeiro",
    );
    expect((await detalhar(get(), params(proLaboreSolar.id))).status).toBe(404);
  });

  it("colaborador com 'ver e lançar' opera só o espaço concedido", async () => {
    const escopo = await dono();
    const pessoa = await usuario({ role: "colaborador" });
    await setFinanceGrants(pessoa.id, "marketing", ["WRITE"], escopo);

    sessao({ id: pessoa.id, role: "colaborador", spaces: pessoa.spaces });
    const criado = await criar(
      req("", "POST", {
        description: "Material",
        amount: 10,
        dueDate: "2026-03-01",
        type: "PAYABLE",
      }),
    );
    expect(criado.status).toBe(201);
    criados.invoices.push((await criado.json()).invoice.id);

    cookieStore.lf_space = "solar";
    expect((await listar(get())).status).toBe(403);
  });
});

describe("concessão e revogação", () => {
  it("vão para a trilha com quem, quando e o quê; revogar mantém o histórico", async () => {
    const escopo = await dono();
    const pessoa = await usuario({});

    await setFinanceGrants(
      pessoa.id,
      "marketing",
      ["WRITE", "SENSITIVE"],
      escopo,
    );
    await setFinanceGrants(pessoa.id, "marketing", ["READ"], escopo);
    // Repetir o mesmo conjunto não grava nem gera trilha.
    await setFinanceGrants(pessoa.id, "marketing", ["READ"], escopo);

    const eventos = await prisma.userActivityEvent.findMany({
      where: {
        tenantId: TENANT,
        type: "PERMISSION_CHANGED",
        entityId: pessoa.id,
      },
      orderBy: { createdAt: "asc" },
    });
    expect(eventos).toHaveLength(2);
    expect(eventos.every((e) => e.userId === escopo.actorId)).toBe(true);
    expect(eventos[0].changes).toEqual([
      { field: "financeiro:marketing", from: null, to: "READ,WRITE,SENSITIVE" },
    ]);
    expect(eventos[1].changes).toEqual([
      {
        field: "financeiro:marketing",
        from: "READ,WRITE,SENSITIVE",
        to: "READ",
      },
    ]);

    const revogadas = await prisma.financeAccessGrant.findMany({
      where: { tenantId: TENANT, userId: pessoa.id, revokedAt: { not: null } },
    });
    expect(revogadas.map((g) => g.capability).sort()).toEqual([
      "SENSITIVE",
      "WRITE",
    ]);
    expect(revogadas.every((g) => g.revokedById === escopo.actorId)).toBe(true);

    const [mkt] = await listFinanceGrants(pessoa.id, escopo);
    expect(mkt.capabilities).toEqual(["READ"]);
  });

  it("recusa salário sem leitura e espaço que a pessoa não tem no cadastro", async () => {
    const escopo = await dono();
    const pessoa = await usuario({ spaces: ["marketing"] });
    await expect(
      setFinanceGrants(pessoa.id, "marketing", ["SENSITIVE"], escopo),
    ).rejects.toThrow(/ver os lançamentos/);
    await expect(
      setFinanceGrants(pessoa.id, "particular", ["READ"], escopo),
    ).rejects.toThrow(/não tem o espaço/);
  });
});

describe("chave de API do agente", () => {
  it("sem concessão: 403 — o papel nunca vale pela chave", async () => {
    const agente = await usuario({ kind: "AI" });
    await chave(agente.id, "marketing");
    const res = await listar(get());
    expect(res.status).toBe(403);
    expect((await res.json()).error).toMatch(/Esta chave não tem acesso/);
  });

  it("com escrita no espaço: lê, lança, paga e cancela com motivo — 200 no escopo", async () => {
    const escopo = await dono();
    const agente = await usuario({
      kind: "AI",
      spaces: ["marketing", "solar", "particular"],
    });
    await setFinanceGrants(agente.id, "marketing", ["WRITE"], escopo);
    const conta = await lancamento("Conta de luz");
    await chave(agente.id, "marketing");

    expect((await listar(get())).status).toBe(200);
    const criado = await criar(
      req("", "POST", {
        description: "Tarifa bancária",
        amount: 12.5,
        dueDate: "2026-03-01",
        type: "PAYABLE",
      }),
    );
    expect(criado.status).toBe(201);
    const novo = (await criado.json()).invoice;
    criados.invoices.push(novo.id);

    const pago = await pagar(
      req(`/${conta.id}/pagar`, "POST", {
        paidAt: "2026-03-01",
        paidAmount: 4000,
        paymentMethod: "pix",
      }),
      params(conta.id),
    );
    expect(pago.status).toBe(200);

    const semMotivo = await editar(
      req(`/${novo.id}`, "PATCH", { cancel: true }),
      params(novo.id),
    );
    expect(semMotivo.status).toBe(400);
    const comMotivo = await editar(
      req(`/${novo.id}`, "PATCH", {
        canceled: true,
        cancelReason: "Lançado em duplicidade",
      }),
      params(novo.id),
    );
    expect(comMotivo.status).toBe(200);

    // A escrita fica na trilha em nome do agente.
    const trilha = await prisma.userActivityEvent.findMany({
      where: {
        tenantId: TENANT,
        userId: agente.id,
        module: "financeiro",
        result: "OK",
      },
      select: { type: true },
    });
    expect(trilha.map((t) => t.type).sort()).toEqual([
      "INVOICE_CANCELLED",
      "INVOICE_CREATED",
      "INVOICE_PAID",
    ]);
  });

  it("403 fora do escopo: outro espaço, leitura sem escrita, exclusão e rotas que não aceitam chave", async () => {
    const escopo = await dono();
    const agente = await usuario({
      kind: "AI",
      spaces: ["marketing", "solar"],
    });
    await setFinanceGrants(
      agente.id,
      "marketing",
      ["WRITE", "SENSITIVE"],
      escopo,
    );
    await setFinanceGrants(agente.id, "solar", ["READ"], escopo);
    const conta = await lancamento("Duplicado");

    await chave(agente.id, "marketing");
    expect((await excluir(get(), params(conta.id))).status).toBe(403);
    expect((await recorrentes()).status).toBe(403);
    const dist = await lucro();
    expect(dist.status).toBe(403);
    expect((await dist.json()).error).toMatch(/não aceita chave/);

    // Solar: só leitura.
    headerStore["x-leadforge-space"] = "solar";
    expect((await listar(get())).status).toBe(200);
    expect(
      (
        await criar(
          req("", "POST", {
            description: "x",
            amount: 1,
            dueDate: "2026-03-01",
          }),
        )
      ).status,
    ).toBe(403);

    // Espaço que o agente não tem no cadastro: recusado antes do Financeiro.
    headerStore["x-leadforge-space"] = "myfamily";
    expect((await listar(get())).status).toBe(403);

    const row = await prisma.invoice.findUniqueOrThrow({
      where: { id: conta.id },
    });
    expect(row.deletedAt).toBeNull();
  });

  it("salários pela chave só com a permissão concedida àquele agente", async () => {
    const escopo = await dono();
    const agente = await usuario({ kind: "AI" });
    await lancamento("Pró-labore fevereiro", "marketing", "PAID");
    await setFinanceGrants(agente.id, "marketing", ["READ"], escopo);

    await chave(agente.id, "marketing");
    expect(await descricoes(await listar(get()))).not.toContain(
      "Pró-labore fevereiro",
    );

    await setFinanceGrants(
      agente.id,
      "marketing",
      ["READ", "SENSITIVE"],
      escopo,
    );
    expect(await descricoes(await listar(get()))).toContain(
      "Pró-labore fevereiro",
    );
  });
});
