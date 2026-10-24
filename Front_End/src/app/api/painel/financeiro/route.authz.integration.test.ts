/**
 * Autorização do Financeiro — Postgres real.
 *
 * Fecha a exposição que a auditoria G0 achou: as rotas eram protegidas só por
 * `requireAuth`, então qualquer usuário com acesso ao espaço lia e escrevia
 * lançamento e abria a distribuição de lucro com o percentual dos sócios.
 *
 * O que se prova aqui: colaborador fora, administrador operacional dentro do
 * caixa mas fora de salário/lucro, e nenhum espaço ou tenant enxergando o
 * outro.
 *
 * Como rodar localmente:
 *   npm run test -- financeiro/route.authz.integration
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
import { GET as listar, POST as criar } from "./route";
import { GET as lucro } from "./distribuicao-lucro/route";
import { POST as recorrentes } from "./recorrentes/route";
import { GET as detalhar } from "./[id]/route";
import { POST as pagar } from "./[id]/pagar/route";

const sufixo = randomUUID().slice(0, 8);
const TENANT = `fin-${sufixo}`;
/** Segundo inquilino: existe para provar que um não enxerga o outro. */
const OUTRO_TENANT = `fin-b-${sufixo}`;
const criados = {
  users: [] as string[],
  tenants: [] as string[],
  invoices: [] as string[],
};

async function tenant(id: string) {
  await prisma.tenant.create({ data: { id, slug: id, name: id } });
  criados.tenants.push(id);
}

async function lancamento(opts: {
  space?: string;
  category?: string | null;
  amount: number;
  description?: string;
  tenantId?: string;
}) {
  const i = await prisma.invoice.create({
    data: {
      tenantId: opts.tenantId ?? TENANT,
      space: opts.space ?? "marketing",
      type: "PAYABLE",
      description: opts.description ?? "lançamento de teste",
      amount: opts.amount,
      dueDate: new Date("2026-03-10"),
      category: opts.category ?? null,
    },
  });
  criados.invoices.push(i.id);
  return i;
}

async function usuario(opts: {
  role?: string;
  master?: boolean;
  owner?: boolean;
  spaces?: string[];
  /** Tenant onde o vínculo é criado. Ausente = o tenant principal do teste. */
  tenantId?: string;
}) {
  const user = await prisma.user.create({
    data: {
      email: `${randomUUID()}@exemplo.test`,
      password: "x",
      name: "Teste",
      role: opts.role ?? "colaborador",
      isMasterAdmin: opts.master ?? false,
      spaces: opts.spaces ?? ["marketing"],
    },
  });
  criados.users.push(user.id);
  await prisma.tenantMembership.create({
    data: {
      tenantId: opts.tenantId ?? TENANT,
      userId: user.id,
      role: opts.owner ? "owner" : "member",
      active: true,
    },
  });
  return user;
}

/**
 * `tenantClaim` imita o que o JWT carrega. Deixá-lo diferente do vínculo real
 * é justamente o ataque que os testes de isolamento exercitam: a sessão pode
 * AFIRMAR um tenant, mas quem decide é o vínculo no banco.
 */
function sessao(
  user: { id: string; role: string } | null,
  tenantClaim: string = TENANT,
) {
  vi.mocked(auth).mockResolvedValue(
    (user
      ? {
          user: {
            id: user.id,
            role: user.role,
            name: "Teste",
            tenantId: tenantClaim,
          },
        }
      : null) as unknown as Awaited<ReturnType<typeof auth>>,
  );
}

const get = (path = "") =>
  new NextRequest(`http://localhost/api/painel/financeiro${path}`);

const post = (body: Record<string, unknown>) =>
  new NextRequest("http://localhost/api/painel/financeiro", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });

beforeEach(async () => {
  for (const k of Object.keys(cookieStore)) delete cookieStore[k];
  cookieStore.lf_space = "marketing";
  await tenant(TENANT);
  await tenant(OUTRO_TENANT);
});

afterEach(async () => {
  const inv = criados.invoices.splice(0);
  if (inv.length) {
    await prisma.invoice.deleteMany({ where: { id: { in: inv } } });
  }
  const u = criados.users.splice(0);
  const t = criados.tenants.splice(0);
  if (u.length) {
    await prisma.userActivityEvent.deleteMany({ where: { userId: { in: u } } });
    await prisma.tenantMembership.deleteMany({ where: { userId: { in: u } } });
    await prisma.user.deleteMany({ where: { id: { in: u } } });
  }
  if (t.length) {
    await prisma.userActivityEvent.deleteMany({
      where: { tenantId: { in: t } },
    });
    await prisma.tenant.deleteMany({ where: { id: { in: t } } });
  }
  vi.restoreAllMocks();
});

describe("colaborador não tem Financeiro", () => {
  it("não lista, não cria e não vê lucro", async () => {
    const user = await usuario({ role: "colaborador" });
    sessao({ id: user.id, role: "colaborador" });

    expect((await listar(get())).status).toBe(403);
    expect(
      (
        await criar(
          post({ description: "x", amount: 10, dueDate: "2026-01-01" }),
        )
      ).status,
    ).toBe(403);
    expect((await lucro()).status).toBe(403);
  });

  it("sem sessão: 401, não 403", async () => {
    sessao(null);
    expect((await listar(get())).status).toBe(401);
  });
});

describe("administrador operacional", () => {
  it("opera o caixa — a rotina dele continua funcionando", async () => {
    const user = await usuario({ role: "admin" });
    sessao({ id: user.id, role: "admin" });
    expect((await listar(get())).status).toBe(200);
  });

  it("NÃO vê distribuição de lucro nem os percentuais dos sócios", async () => {
    const user = await usuario({ role: "admin" });
    sessao({ id: user.id, role: "admin" });
    const res = await lucro();
    expect(res.status).toBe(403);
    const corpo = await res.text();
    // A recusa não pode vazar nada do que estava protegendo.
    expect(corpo).not.toContain("profitShare");
    expect(corpo).not.toContain("saldo");
  });
});

describe("dono da conta e Master", () => {
  it("dono vê o lucro do próprio tenant", async () => {
    const user = await usuario({ role: "admin", owner: true });
    sessao({ id: user.id, role: "admin" });
    expect((await lucro()).status).toBe(200);
  });

  it("Master vê, com o contexto de tenant que o guard resolveu", async () => {
    const user = await usuario({ role: "admin", master: true });
    sessao({ id: user.id, role: "admin" });
    expect((await lucro()).status).toBe(200);
  });
});

describe("escopo e IDOR", () => {
  it("a listagem traz UM espaço só — nunca mistura caixas", async () => {
    // Admin enxerga qualquer espaço por design (`spaces` vazio = todos), então
    // apontar o cookie para `solar` é legítimo para ele. O que NÃO pode é a
    // resposta misturar espaços: cada caixa é separado.
    const user = await usuario({ role: "admin" });
    sessao({ id: user.id, role: "admin" });

    cookieStore.lf_space = "solar";
    const solar = await (await listar(get())).json();
    const espacosSolar = new Set(
      (solar.invoices ?? []).map((i: { space: string }) => i.space),
    );
    expect([...espacosSolar].every((e) => e === "solar")).toBe(true);

    cookieStore.lf_space = "marketing";
    const mkt = await (await listar(get())).json();
    const espacosMkt = new Set(
      (mkt.invoices ?? []).map((i: { space: string }) => i.space),
    );
    expect([...espacosMkt].every((e) => e === "marketing")).toBe(true);
    expect(espacosMkt.has("solar")).toBe(false);
  });

  // "Espaço sem Financeiro habilitado não abre, nem para o dono" era provado
  // aqui apontando o cookie para `myfamily`, que tinha `showFinance: false`.
  // Desde que todo Space operacional passou a dispor dos módulos existentes,
  // nenhum Space real tem o Financeiro desligado — este teste ficaria sem
  // fixture e passaria por vacuidade, provando nada.
  //
  // O gate NÃO foi removido de `authz.ts`: ele segue recusando, e a prova
  // migrou para `Back_end/src/lib/financeiro/authz.showFinance.test.ts`, que exercita a
  // regra com um SpaceConfig stubado — independente de quais Spaces estejam
  // configurados com o módulo ligado, que é o que muda com o tempo.
});

describe("trilha de auditoria", () => {
  it("registra a tentativa NEGADA, sem valor nem dado bancário", async () => {
    const user = await usuario({ role: "colaborador" });
    sessao({ id: user.id, role: "colaborador" });
    await listar(get());

    const eventos = await prisma.userActivityEvent.findMany({
      where: { userId: user.id, result: "DENIED" },
    });
    expect(eventos.length).toBeGreaterThan(0);
    const trilha = JSON.stringify(eventos[0]);
    expect(trilha).toContain("capacidade");
    expect(trilha).toContain("Financeiro");
    // Nada de valor, conta ou documento na trilha de uma recusa.
    for (const proibido of ["amount", "iban", "agencia", "conta", "pix"]) {
      expect(trilha.toLowerCase()).not.toContain(proibido);
    }
  });

  it("escrita negada também é registrada", async () => {
    const user = await usuario({ role: "colaborador" });
    sessao({ id: user.id, role: "colaborador" });
    await recorrentes();

    const negadas = await prisma.userActivityEvent.count({
      where: { userId: user.id, result: "DENIED" },
    });
    expect(negadas).toBeGreaterThan(0);
  });
});

describe("dados sensíveis — salário e distribuição de lucro", () => {
  const SALARIO = 7321.55;
  const OPERACIONAL = 100;

  beforeEach(async () => {
    await lancamento({
      category: "Folha de pagamento",
      amount: SALARIO,
      description: "Pagar colaborador — Fulano de Tal",
    });
    await lancamento({ category: "Internet", amount: OPERACIONAL });
  });

  it("admin vê o operacional e NÃO vê o salário", async () => {
    const user = await usuario({ role: "admin" });
    sessao({ id: user.id, role: "admin" });

    const res = await listar(get());
    expect(res.status).toBe(200);
    const body = await res.json();
    const descricoes = (body.invoices ?? []).map(
      (i: { description: string }) => i.description,
    );
    expect(descricoes).toContain("lançamento de teste");
    // Nem a linha, nem o nome da pessoa, nem o valor.
    expect(descricoes.join(" ")).not.toContain("Fulano");
    expect(JSON.stringify(body.invoices)).not.toContain(String(SALARIO));
  });

  it("o TOTAL do admin não deixa deduzir a folha por diferença", async () => {
    const user = await usuario({ role: "admin" });
    sessao({ id: user.id, role: "admin" });

    const body = await (await listar(get())).json();
    // O agregado tem que excluir a folha também — senão bastava subtrair a
    // soma da lista do total para achar o salário.
    expect(JSON.stringify(body.stats)).not.toContain(String(SALARIO));
    expect(body.stats.partial).toBe(true);
  });

  it("proprietário vê tudo, e o total dele NÃO é parcial", async () => {
    const user = await usuario({ role: "admin", owner: true });
    sessao({ id: user.id, role: "admin" });

    const body = await (await listar(get())).json();
    const descricoes = (body.invoices ?? []).map(
      (i: { description: string }) => i.description,
    );
    expect(descricoes.join(" ")).toContain("Fulano");
    expect(body.stats.partial).toBe(false);
  });

  it("admin não alcança o salário nem sabendo o ID (nem lê, nem paga)", async () => {
    const folha = await lancamento({
      category: "Folha de pagamento",
      amount: 999.99,
      description: "Pagar colaborador — Sicrana",
    });
    const user = await usuario({ role: "admin" });
    sessao({ id: user.id, role: "admin" });

    // Responde como INEXISTENTE: um 403 já contaria que há folha nesse id.
    const detalhe = await detalhar(get(), {
      params: Promise.resolve({ id: folha.id }),
    });
    expect(detalhe.status).toBe(404);

    const pagamento = await pagar(get(), {
      params: Promise.resolve({ id: folha.id }),
    });
    expect(pagamento.status).toBe(404);

    // E o lançamento continua intacto: nada foi pago nem alterado.
    const depois = await prisma.invoice.findUniqueOrThrow({
      where: { id: folha.id },
    });
    expect(depois.status).toBe("PENDING");
    expect(depois.paidAt).toBeNull();
  });

  it("distribuição de lucro também é invisível para o admin", async () => {
    await lancamento({
      category: "Distribuição de lucro",
      amount: 12345.67,
      description: "Lucro 2026-02 (40%)",
    });
    const user = await usuario({ role: "admin" });
    sessao({ id: user.id, role: "admin" });

    const body = await (await listar(get())).json();
    expect(JSON.stringify(body)).not.toContain("12345.67");
    expect(JSON.stringify(body)).not.toContain("(40%)");
  });
});

/**
 * Isolamento entre inquilinos.
 *
 * Antes deste hotfix o módulo inteiro consultava uma constante
 * `TENANT_ID = "leadforge"`: com um cliente só isso nunca doeu, mas o segundo
 * inquilino leria o caixa do primeiro. O que se prova aqui é que o tenant vem
 * do vínculo conferido no banco — e que nenhuma coisa vinda do navegador
 * (cookie) nem da sessão (claim do JWT) consegue alargá-lo.
 */
describe("isolamento entre tenants", () => {
  const VALOR_A = 111.11;
  const VALOR_B = 222.22;

  async function cenarioDoisTenants() {
    const a = await lancamento({
      amount: VALOR_A,
      description: "caixa do tenant A",
    });
    const b = await lancamento({
      amount: VALOR_B,
      description: "caixa do tenant B",
      tenantId: OUTRO_TENANT,
    });
    return { a, b };
  }

  it("o dono do tenant A não lê o caixa do tenant B", async () => {
    const { b } = await cenarioDoisTenants();
    const user = await usuario({ role: "admin", owner: true });
    sessao({ id: user.id, role: "admin" });

    const body = await (await listar(get())).json();
    const texto = JSON.stringify(body.invoices);
    expect(texto).toContain("caixa do tenant A");
    expect(texto).not.toContain("caixa do tenant B");
    // Nem pelo id direto: é 404, não 403 — o outro caixa não existe para ele.
    const detalhe = await detalhar(get(), {
      params: Promise.resolve({ id: b.id }),
    });
    expect(detalhe.status).toBe(404);
  });

  it("o dono do tenant A não ALTERA lançamento do tenant B", async () => {
    const { b } = await cenarioDoisTenants();
    const user = await usuario({ role: "admin", owner: true });
    sessao({ id: user.id, role: "admin" });

    const pagamento = await pagar(get(), {
      params: Promise.resolve({ id: b.id }),
    });
    expect(pagamento.status).toBe(404);

    // O dado do outro inquilino continua exatamente como estava.
    const depois = await prisma.invoice.findUniqueOrThrow({
      where: { id: b.id },
    });
    expect(depois.status).toBe("PENDING");
    expect(depois.paidAt).toBeNull();
    expect(depois.tenantId).toBe(OUTRO_TENANT);
  });

  it("cookie forjado não alarga o alcance de quem não é Master", async () => {
    await cenarioDoisTenants();
    const user = await usuario({ role: "admin", owner: true });
    sessao({ id: user.id, role: "admin" });
    // O cookie escolhe DESTINO para o Master; para os demais é ignorado.
    cookieStore.lf_admin_tenant = OUTRO_TENANT;

    const body = await (await listar(get())).json();
    const texto = JSON.stringify(body.invoices);
    expect(texto).toContain("caixa do tenant A");
    expect(texto).not.toContain("caixa do tenant B");
  });

  it("sessão que AFIRMA outro tenant sem vínculo é recusada", async () => {
    await cenarioDoisTenants();
    // Vínculo ativo só no tenant A; a sessão alega o tenant B.
    const user = await usuario({ role: "admin", owner: true });
    sessao({ id: user.id, role: "admin" }, OUTRO_TENANT);

    const res = await listar(get());
    // Recusa explícita — nunca servir o tenant alegado, nem cair no "padrão".
    expect(res.status).toBe(403);
    const corpo = await res.text();
    expect(corpo).not.toContain("caixa do tenant B");
    // Fixa o MOTIVO: tem que ser a falta de vínculo, não um 403 genérico
    // vindo de papel ou de espaço — senão o teste passaria por acidente
    // mesmo se a checagem de tenant sumisse.
    expect(corpo).toContain("vínculo");
  });

  it("Master alcança o tenant B, mas só com o alvo declarado", async () => {
    await cenarioDoisTenants();
    const master = await usuario({ role: "admin", master: true });
    sessao({ id: master.id, role: "admin" });

    // Sem declarar alvo, continua no próprio tenant.
    const proprio = await (await listar(get())).json();
    expect(JSON.stringify(proprio.invoices)).not.toContain("caixa do tenant B");

    // Declarando o alvo, alcança — e passa a ver SÓ o alvo.
    cookieStore.lf_admin_tenant = OUTRO_TENANT;
    const alvo = await (await listar(get())).json();
    const texto = JSON.stringify(alvo.invoices);
    expect(texto).toContain("caixa do tenant B");
    expect(texto).not.toContain("caixa do tenant A");
  });

  it("tenant inativo não é servido, nem para o dono", async () => {
    await cenarioDoisTenants();
    const user = await usuario({ role: "admin", owner: true });
    sessao({ id: user.id, role: "admin" });
    await prisma.tenant.update({
      where: { id: TENANT },
      data: { active: false },
    });

    expect((await listar(get())).status).toBe(403);
  });
});
