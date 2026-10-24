/** Destinatários internos × externos de relatório (Postgres real). */
import { randomUUID } from "crypto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@backend/lib/prisma";
import { externalRecipients, isInternalOnlyReport } from "./recipients";

let tenant = "";
let userIds: string[] = [];
const staff = `equipe-${randomUUID()}@exemplo.test`;
const agent = `agente-${randomUUID()}@exemplo.test`;
const outsider = `cliente-${randomUUID()}@exemplo.test`;

beforeEach(async () => {
  tenant = `rc-${randomUUID().slice(0, 8)}`;
  await prisma.tenant.create({
    data: { id: tenant, slug: tenant, name: tenant },
  });
  const a = await prisma.user.create({
    data: { email: staff, password: "x", name: "Equipe", role: "admin" },
  });
  const b = await prisma.user.create({
    data: { email: agent, password: "x", name: "Agente", kind: "AI" },
  });
  userIds = [a.id, b.id];
  for (const id of userIds) {
    await prisma.tenantMembership.create({
      data: { tenantId: tenant, userId: id },
    });
  }
});

afterEach(async () => {
  await prisma.tenantMembership.deleteMany({ where: { tenantId: tenant } });
  await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  await prisma.tenant.deleteMany({ where: { id: tenant } });
});

describe("destinatários de relatório com dado interno", () => {
  it("jornada e tarefas são só-equipe; os agregados não", () => {
    expect(isInternalOnlyReport("jornada")).toBe(true);
    expect(isInternalOnlyReport("tarefas")).toBe(true);
    expect(isInternalOnlyReport("projetos")).toBe(false);
    expect(isInternalOnlyReport("tickets")).toBe(false);
  });

  it("usuário humano do tenant é interno (sem diferenciar caixa)", async () => {
    expect(await externalRecipients(tenant, [staff.toUpperCase()])).toEqual([]);
  });

  it("e-mail fora do tenant, de agente de IA ou de outro tenant é externo", async () => {
    const out = await externalRecipients(tenant, [staff, outsider, agent]);
    expect(out.sort()).toEqual([agent, outsider].sort());
    expect(await externalRecipients("outro-tenant", [staff])).toEqual([staff]);
  });
});
