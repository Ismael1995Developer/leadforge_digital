/**
 * Bug-021 (I.2): as rotas atuais só atendem identidade da AGÊNCIA, e a agência
 * é o tenant `DEFAULT_TENANT_ID`. Suítes que simulam "o tenant da instalação"
 * com um tenant próprio (`TA`, `TENANT`...) declaram aqui qual tenant faz esse
 * papel; sem isso as pessoas dele seriam classificadas como tenant SaaS (403).
 *
 * Só para teste. O ambiente é restaurado ao fim da suíte.
 */
import { afterAll, beforeEach, vi } from "vitest";

export function installAgencyTenant(tenantId: string): void {
  // A cada teste: suítes com `vi.unstubAllEnvs()` no afterEach apagariam um
  // stub feito só uma vez.
  beforeEach(() => {
    vi.stubEnv("DEFAULT_TENANT_ID", tenantId);
  });
  afterAll(() => {
    vi.unstubAllEnvs();
  });
}

/**
 * Dá à pessoa criada pela suíte o vínculo ativo com a agência (`leadforge`),
 * que é o que as rotas atuais exigem (D38: sem vínculo não há acesso por data
 * de criação). O vínculo some junto com o usuário (cascata).
 */
export async function grantAgencyMembership(
  userId: string,
  role: "owner" | "member" = "member",
): Promise<void> {
  const { prisma } = await import("@backend/lib/prisma");
  const { getDefaultTenantId } = await import("@backend/lib/tenant/default");
  await prisma.tenantMembership.create({
    data: { tenantId: getDefaultTenantId(), userId, role, active: true },
  });
}

/**
 * Para suítes que simulam a sessão com um id fixo (mock de `auth`): cria a
 * pessoa de verdade, com vínculo ativo com a agência, porque o classificador
 * lê o banco e não confia no que a sessão afirma.
 */
export async function seedAgencyUsers(
  users: Array<{ id: string; role?: string }>,
): Promise<void> {
  const { prisma } = await import("@backend/lib/prisma");
  const { getDefaultTenantId } = await import("@backend/lib/tenant/default");
  for (const u of users) {
    await prisma.user.upsert({
      where: { id: u.id },
      update: { active: true },
      create: {
        id: u.id,
        email: `${u.id}@agency-seed.test`,
        password: "x",
        name: `Seed ${u.id}`,
        role: (u.role ?? "colaborador") as "admin" | "colaborador",
        kind: "HUMAN",
      },
    });
    await prisma.tenantMembership.upsert({
      where: {
        tenantId_userId: { tenantId: getDefaultTenantId(), userId: u.id },
      },
      update: { active: true },
      create: {
        tenantId: getDefaultTenantId(),
        userId: u.id,
        role: "member",
        active: true,
      },
    });
  }
}

export async function removeSeededUsers(ids: string[]): Promise<void> {
  const { prisma } = await import("@backend/lib/prisma");
  await prisma.user.deleteMany({ where: { id: { in: ids } } });
}
