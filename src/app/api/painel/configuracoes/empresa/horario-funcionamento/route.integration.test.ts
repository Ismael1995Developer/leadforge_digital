/**
 * GET/PUT /api/painel/configuracoes/empresa/horario-funcionamento — contra
 * rotas reais, Postgres de teste (Tickets 2C, etapa 3).
 *
 * Cobre: guard (`requireTicketsOwner`, mais forte que o `requireTenantAdmin`
 * do PATCH de `/empresa`), persistência (linha existente preservada,
 * defaults sem linha), e que o PATCH antigo de `/empresa` não aceita campo
 * de horário nenhum — a prova de que os dois guards não se confundem.
 *
 * Como rodar localmente:
 *   set -a; . ./.env.prospect.test.local; set +a
 *   npm run test -- horario-funcionamento/route.integration
 */

import { randomUUID } from "crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

vi.mock("@/auth", () => ({ auth: vi.fn() }));
const cookieStore: Record<string, string> = {};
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
import { GET, PUT } from "./route";
import { PATCH as patchEmpresa } from "../route";

const sfx = randomUUID().slice(0, 8);
const T_OUTRO = `horario-b-${sfx}`;

const criados = { users: [] as string[] };

type Vinculo = [tenantId: string, role: "owner" | "member", active?: boolean];

async function usuario(
  opts: { role?: string; master?: boolean; tenants?: Vinculo[] } = {},
) {
  const u = await prisma.user.create({
    data: {
      email: `${randomUUID()}@horario.test`,
      password: "x",
      name: "Fixture Horário",
      role: opts.role ?? "admin",
      isMasterAdmin: opts.master ?? false,
      spaces: ["myfamily"],
    },
  });
  criados.users.push(u.id);
  for (const [tenantId, role, active] of opts.tenants ?? []) {
    await prisma.tenantMembership.create({
      data: { tenantId, userId: u.id, role, active: active ?? true },
    });
  }
  return u;
}

function sessao(u: { id: string; role: string } | null, tenantClaim?: string) {
  vi.mocked(auth).mockResolvedValue(
    (u
      ? {
          user: {
            id: u.id,
            role: u.role,
            spaces: ["myfamily"],
            tenantId: tenantClaim,
          },
        }
      : null) as unknown as Awaited<ReturnType<typeof auth>>,
  );
}

const url = (caminho: string) => `http://localhost/api/painel${caminho}`;
const req = (method: string, body?: unknown) =>
  new NextRequest(url("/configuracoes/empresa/horario-funcionamento"), {
    method,
    headers: { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });

const VALID_HOURS = {
  businessDays: [1, 2, 3, 4, 5],
  businessStart: "09:00",
  businessEnd: "17:00",
  timezone: "America/Sao_Paulo",
};

beforeEach(async () => {
  for (const k of Object.keys(cookieStore)) delete cookieStore[k];
  await prisma.tenant.create({
    data: { id: T_OUTRO, slug: T_OUTRO, name: T_OUTRO },
  });
});

afterEach(async () => {
  await prisma.user.deleteMany({
    where: { id: { in: criados.users.splice(0) } },
  });
  await prisma.tenant.deleteMany({ where: { id: T_OUTRO } });
  // Devolve o horário do leadforge ao default do schema — a linha de
  // CompanyInfo é singleton e compartilhada por outras suítes.
  await prisma.companyInfo.updateMany({
    where: { tenantId: "leadforge" },
    data: {
      businessDays: [1, 2, 3, 4, 5],
      businessStart: "08:00",
      businessEnd: "18:00",
      timezone: "America/Sao_Paulo",
    },
  });
  vi.restoreAllMocks();
});

describe("guard — mesma matriz de tickets/aprovadores (requireTicketsOwner)", () => {
  it("sem sessão: 401 em GET e PUT", async () => {
    sessao(null);
    expect((await GET()).status).toBe(401);
    expect((await PUT(req("PUT", VALID_HOURS))).status).toBe(401);
  });

  it("colaborador do leadforge: 403 (papel insuficiente)", async () => {
    sessao(
      await usuario({
        role: "colaborador",
        tenants: [["leadforge", "member"]],
      }),
      "leadforge",
    );
    expect((await GET()).status).toBe(403);
    expect((await PUT(req("PUT", VALID_HOURS))).status).toBe(403);
  });

  it("admin do leadforge que NÃO é dono da conta: 403", async () => {
    sessao(await usuario({ tenants: [["leadforge", "member"]] }), "leadforge");
    expect((await GET()).status).toBe(403);
    expect((await PUT(req("PUT", VALID_HOURS))).status).toBe(403);
  });

  it("Master com o cookie apontando para OUTRO tenant: 403 (escolher administrar outro tenant não abre a porta do leadforge)", async () => {
    // Home tenant do Master é o leadforge (não precisa nem de membership —
    // Master passa pelo `access.master` de requireTenantAdmin); o COOKIE é
    // quem decide qual tenant ele está administrando AGORA.
    sessao(await usuario({ master: true, tenants: [] }), "leadforge");
    cookieStore["lf_admin_tenant"] = T_OUTRO;

    expect((await GET()).status).toBe(403);
    expect((await PUT(req("PUT", VALID_HOURS))).status).toBe(403);
  });

  it("dono da conta do leadforge: 200 em GET e PUT", async () => {
    sessao(await usuario({ tenants: [["leadforge", "owner"]] }), "leadforge");
    expect((await GET()).status).toBe(200);
    expect((await PUT(req("PUT", VALID_HOURS))).status).toBe(200);
  });

  it("Master SEM cookie de tenant nenhum, agindo no próprio leadforge (inclusive legado, zero vínculos): 200", async () => {
    sessao(await usuario({ master: true, tenants: [] }), "leadforge");
    expect((await GET()).status).toBe(200);
  });
});

describe("persistência", () => {
  it("grava e relê o horário — round-trip exato", async () => {
    sessao(await usuario({ tenants: [["leadforge", "owner"]] }), "leadforge");

    const put = await PUT(req("PUT", VALID_HOURS));
    expect(put.status).toBe(200);
    const putJson = await put.json();
    expect(putJson.businessHours).toEqual(VALID_HOURS);

    const get = await GET();
    const getJson = await get.json();
    expect(getJson.businessHours).toEqual(VALID_HOURS);
  });

  it("gravar horário preserva telefone/e-mail/razão social/CNPJ já cadastrados", async () => {
    await prisma.companyInfo.upsert({
      where: { tenantId: "leadforge" },
      create: {
        tenantId: "leadforge",
        phone: "5411999998888",
        email: "contato@leadforge.test",
        legalName: "LeadForge Digital LTDA",
        cpfCnpj: "12345678000199",
      },
      update: {
        phone: "5411999998888",
        email: "contato@leadforge.test",
        legalName: "LeadForge Digital LTDA",
        cpfCnpj: "12345678000199",
      },
    });

    sessao(await usuario({ tenants: [["leadforge", "owner"]] }), "leadforge");
    await PUT(req("PUT", VALID_HOURS));

    const row = await prisma.companyInfo.findUnique({
      where: { tenantId: "leadforge" },
    });
    expect(row?.phone).toBe("5411999998888");
    expect(row?.email).toBe("contato@leadforge.test");
    expect(row?.legalName).toBe("LeadForge Digital LTDA");
    expect(row?.cpfCnpj).toBe("12345678000199");
    expect(row?.businessStart).toBe("09:00");
  });

  it("PUT com corpo inválido: 400, nada é gravado", async () => {
    sessao(await usuario({ tenants: [["leadforge", "owner"]] }), "leadforge");
    const antes = await prisma.companyInfo.findUnique({
      where: { tenantId: "leadforge" },
    });

    const res = await PUT(
      req("PUT", { ...VALID_HOURS, businessStart: "25:00" }),
    );

    expect(res.status).toBe(400);
    const depois = await prisma.companyInfo.findUnique({
      where: { tenantId: "leadforge" },
    });
    expect(depois?.businessStart).toBe(antes?.businessStart ?? "08:00");
  });

  it("não altera a configuração de outro tenant", async () => {
    await prisma.companyInfo.create({
      data: {
        tenantId: T_OUTRO,
        businessStart: "10:00",
        businessEnd: "14:00",
        timezone: "America/Manaus",
      },
    });

    sessao(await usuario({ tenants: [["leadforge", "owner"]] }), "leadforge");
    await PUT(req("PUT", VALID_HOURS));

    const outro = await prisma.companyInfo.findUnique({
      where: { tenantId: T_OUTRO },
    });
    expect(outro?.businessStart).toBe("10:00");
    expect(outro?.businessEnd).toBe("14:00");
    expect(outro?.timezone).toBe("America/Manaus");

    await prisma.companyInfo.deleteMany({ where: { tenantId: T_OUTRO } });
  });
});

describe("os dois guards não se confundem", () => {
  it("o PATCH atual de /empresa não aceita campos de horário — Zod só reconhece os próprios campos", async () => {
    // O mesmo dono que passa nas duas rotas — o ponto aqui não é a
    // autorização (já coberta acima), é o ISOLAMENTO DE CAMPOS: nem uma
    // chamada legitimamente autorizada ao PATCH antigo consegue alterar o
    // horário, porque o schema dele não declara esses campos.
    sessao(await usuario({ tenants: [["leadforge", "owner"]] }), "leadforge");
    const antes = await prisma.companyInfo.findUnique({
      where: { tenantId: "leadforge" },
    });

    const patchReq = new NextRequest(url("/configuracoes/empresa"), {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        phone: "",
        email: "",
        location: "",
        legalName: "",
        cpfCnpj: "",
        fullAddress: "",
        // Campos de horário — o schema de /empresa não os declara, então o
        // Zod descarta silenciosamente (não é erro, é ignorado).
        businessStart: "05:00",
        businessEnd: "06:00",
      }),
    });
    const res = await patchEmpresa(patchReq);

    // A chamada passa normalmente (o dono também é autorizado no PATCH
    // antigo) — o que este teste prova é que MESMO passando, o horário
    // não muda: o isolamento é por CAMPO (Zod), não só por rota.
    expect(res.status).toBe(200);
    const depois = await prisma.companyInfo.findUnique({
      where: { tenantId: "leadforge" },
    });
    expect(depois?.businessStart).toBe(antes?.businessStart ?? "08:00");
    expect(depois?.businessEnd).toBe(antes?.businessEnd ?? "18:00");
  });
});
