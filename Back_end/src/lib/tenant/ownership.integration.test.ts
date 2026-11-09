/**
 * Gate de Configurações — Postgres real.
 *
 * É o teste que precisa ser lido com desconfiança: aqui se prova quem NÃO
 * entra. Colaborador e admin operacional sem propriedade são recusados; dono
 * da conta e Master entram; e o cookie de tenant nunca promove ninguém — ele
 * só escolhe alvo para quem JÁ é Master pelo banco.
 *
 * Como rodar localmente:
 *   npm run test -- tenant/ownership.integration
 */

import { randomUUID } from "crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/auth", () => ({ auth: vi.fn() }));
const cookieStore = { value: undefined as string | undefined };
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) =>
      name === "lf_admin_tenant" && cookieStore.value
        ? { name, value: cookieStore.value }
        : undefined,
  }),
}));

import { auth } from "@/auth";
import { prisma } from "@backend/lib/prisma";
import { ForbiddenError, UnauthorizedError } from "@backend/lib/api";
import { getAdminAccess, isTenantOwner, requireTenantAdmin } from "./ownership";
import { installAgencyTenant } from "../../../../test/agency-tenant";

const sufixo = randomUUID().slice(0, 8);
const TENANT_A = `own-a-${sufixo}`;
const TENANT_B = `own-b-${sufixo}`;
installAgencyTenant(TENANT_A);

const criados = { users: [] as string[], tenants: [] as string[] };

async function tenant(id: string, active = true) {
  await prisma.tenant.create({
    data: { id, slug: id, name: id, active },
  });
  criados.tenants.push(id);
  return id;
}

async function usuario(opts: {
  role?: string;
  master?: boolean;
  active?: boolean;
  membership?: { tenantId: string; role: string; active?: boolean };
}) {
  const user = await prisma.user.create({
    data: {
      email: `${randomUUID()}@exemplo.test`,
      password: "x",
      name: "Teste",
      role: opts.role ?? "admin",
      isMasterAdmin: opts.master ?? false,
      active: opts.active ?? true,
    },
  });
  criados.users.push(user.id);
  if (opts.membership) {
    await prisma.tenantMembership.create({
      data: {
        tenantId: opts.membership.tenantId,
        userId: user.id,
        role: opts.membership.role,
        active: opts.membership.active ?? true,
      },
    });
  }
  return user;
}

function sessao(user: { id: string; role: string } | null, tenantId?: string) {
  vi.mocked(auth).mockResolvedValue(
    (user
      ? { user: { id: user.id, role: user.role, tenantId } }
      : null) as unknown as Awaited<ReturnType<typeof auth>>,
  );
}

beforeEach(async () => {
  cookieStore.value = undefined;
  await tenant(TENANT_A);
  await tenant(TENANT_B);
});

afterEach(async () => {
  const users = criados.users.splice(0);
  const tenants = criados.tenants.splice(0);
  if (users.length) {
    await prisma.tenantMembership.deleteMany({
      where: { userId: { in: users } },
    });
    await prisma.user.deleteMany({ where: { id: { in: users } } });
  }
  if (tenants.length) {
    await prisma.tenantMembership.deleteMany({
      where: { tenantId: { in: tenants } },
    });
    await prisma.tenant.deleteMany({ where: { id: { in: tenants } } });
  }
  vi.restoreAllMocks();
});

describe("quem NÃO entra em Configurações", () => {
  it("sem sessão: 401, não 403 — é 'quem é você', não 'você não pode'", async () => {
    sessao(null);
    await expect(requireTenantAdmin()).rejects.toBeInstanceOf(
      UnauthorizedError,
    );
  });

  it("colaborador é recusado", async () => {
    const user = await usuario({
      role: "colaborador",
      membership: { tenantId: TENANT_A, role: "member" },
    });
    sessao({ id: user.id, role: "colaborador" }, TENANT_A);
    await expect(requireTenantAdmin()).rejects.toBeInstanceOf(ForbiddenError);
  });

  it("administrador operacional SEM propriedade é recusado", async () => {
    // O caso que o briefing separa: ser admin do painel não faz ninguém dono
    // da conta.
    const user = await usuario({
      role: "admin",
      membership: { tenantId: TENANT_A, role: "member" },
    });
    sessao({ id: user.id, role: "admin" }, TENANT_A);
    await expect(requireTenantAdmin()).rejects.toBeInstanceOf(ForbiddenError);
  });

  it("dono com membership INATIVA é recusado", async () => {
    const user = await usuario({
      membership: { tenantId: TENANT_A, role: "owner", active: false },
    });
    sessao({ id: user.id, role: "admin" }, TENANT_A);
    await expect(requireTenantAdmin()).rejects.toBeInstanceOf(ForbiddenError);
  });

  it("dono de OUTRO tenant não administra este", async () => {
    const user = await usuario({
      membership: { tenantId: TENANT_B, role: "owner" },
    });
    sessao({ id: user.id, role: "admin" }, TENANT_A);
    await expect(requireTenantAdmin()).rejects.toBeInstanceOf(ForbiddenError);
  });

  it("usuário desativado não entra, mesmo sendo dono", async () => {
    const user = await usuario({
      active: false,
      membership: { tenantId: TENANT_A, role: "owner" },
    });
    sessao({ id: user.id, role: "admin" }, TENANT_A);
    await expect(requireTenantAdmin()).rejects.toBeInstanceOf(ForbiddenError);
  });
});

describe("quem entra", () => {
  it("dono da conta entra no próprio tenant", async () => {
    const user = await usuario({
      membership: { tenantId: TENANT_A, role: "owner" },
    });
    sessao({ id: user.id, role: "admin" }, TENANT_A);
    const acesso = await requireTenantAdmin();
    expect(acesso).toMatchObject({
      tenantId: TENANT_A,
      owner: true,
      master: false,
      crossTenant: false,
    });
  });

  it("Master entra sem precisar de membership nenhuma", async () => {
    // É o caso real que evitou o bloqueio acidental: existe Master sem
    // TenantMembership gravada.
    const user = await usuario({ master: true });
    sessao({ id: user.id, role: "admin" }, TENANT_A);
    const acesso = await requireTenantAdmin();
    expect(acesso).toMatchObject({ master: true, owner: false });
  });
});

describe("contexto de tenant do Master — o cookie escolhe alvo, nunca promove", () => {
  it("Master com cookie administra o outro tenant, marcado como crossTenant", async () => {
    const user = await usuario({ master: true });
    sessao({ id: user.id, role: "admin" }, TENANT_A);
    cookieStore.value = TENANT_B;
    const acesso = await requireTenantAdmin();
    expect(acesso.tenantId).toBe(TENANT_B);
    expect(acesso.crossTenant).toBe(true);
  });

  it("NÃO-master com o mesmo cookie continua no próprio tenant", async () => {
    const user = await usuario({
      membership: { tenantId: TENANT_A, role: "owner" },
    });
    sessao({ id: user.id, role: "admin" }, TENANT_A);
    cookieStore.value = TENANT_B; // tentativa de trocar de tenant pelo navegador
    const acesso = await requireTenantAdmin();
    expect(acesso.tenantId).toBe(TENANT_A);
    expect(acesso.crossTenant).toBe(false);
  });

  it("cookie apontando para tenant inexistente ou inativo cai no próprio", async () => {
    const user = await usuario({ master: true });
    sessao({ id: user.id, role: "admin" }, TENANT_A);

    cookieStore.value = `nao-existe-${randomUUID()}`;
    expect((await requireTenantAdmin()).tenantId).toBe(TENANT_A);

    const inativo = await tenant(`own-off-${sufixo}`, false);
    cookieStore.value = inativo;
    expect((await requireTenantAdmin()).tenantId).toBe(TENANT_A);
  });
});

describe("isTenantOwner", () => {
  it("responde por tenant, não globalmente", async () => {
    const user = await usuario({
      membership: { tenantId: TENANT_A, role: "owner" },
    });
    expect(await isTenantOwner(user.id, TENANT_A)).toBe(true);
    expect(await isTenantOwner(user.id, TENANT_B)).toBe(false);
  });
});

describe("getAdminAccess — para a UI, sem lançar", () => {
  it("devolve null sem sessão e o retrato do acesso com sessão", async () => {
    sessao(null);
    expect(await getAdminAccess()).toBeNull();

    const user = await usuario({
      role: "colaborador",
      membership: { tenantId: TENANT_A, role: "member" },
    });
    sessao({ id: user.id, role: "colaborador" }, TENANT_A);
    // Colaborador recebe o retrato (owner/master false) em vez de exceção —
    // é a UI decidindo o que mostrar, não o controle de acesso.
    expect(await getAdminAccess()).toMatchObject({
      owner: false,
      master: false,
    });
  });
});
