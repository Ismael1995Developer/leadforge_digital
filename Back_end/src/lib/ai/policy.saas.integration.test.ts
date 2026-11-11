/**
 * Feature-017.4c: tenant de organização SaaS nunca tem IA; a agência segue
 * pela política de sempre.
 */
import { randomUUID } from "crypto";
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { requireTestDatabaseUrl } from "../../../../test/guard-database";

requireTestDatabaseUrl();

vi.mock("@/auth", () => ({ auth: vi.fn() }));

import { prisma } from "@backend/lib/prisma";
import { assertAiAllowed, getTenantAiPolicy } from "./policy";

const RUN = `ia${Date.now()}`;
const tenantIds: string[] = [];
const globalOriginal = process.env.AI_FEATURES_ENABLED;
const autoOriginal = process.env.AI_AUTO_REPLY_ENABLED;

let saas = "";
let agencia = "";

async function tenant(rotulo: string, saasOrg: boolean) {
  const id = `${RUN}-${rotulo}-${randomUUID().slice(0, 6)}`;
  // IA ligada à mão no próprio tenant: a política não pode confiar na flag.
  await prisma.tenant.create({
    data: {
      id,
      slug: id,
      name: id,
      aiEnabled: true,
      aiAutoReplyEnabled: true,
      aiMonthlyLimitCents: 5000,
    },
  });
  tenantIds.push(id);
  if (saasOrg) {
    await prisma.saasOrganization.create({
      data: { name: `org ${id}`, tenantId: id },
    });
  }
  return id;
}

beforeAll(async () => {
  saas = await tenant("saas", true);
  agencia = await tenant("agencia", false);
});

afterEach(() => {
  if (globalOriginal === undefined) delete process.env.AI_FEATURES_ENABLED;
  else process.env.AI_FEATURES_ENABLED = globalOriginal;
  if (autoOriginal === undefined) delete process.env.AI_AUTO_REPLY_ENABLED;
  else process.env.AI_AUTO_REPLY_ENABLED = autoOriginal;
});

afterAll(async () => {
  await prisma.saasOrganization.deleteMany({
    where: { tenantId: { in: tenantIds } },
  });
  await prisma.tenant.deleteMany({ where: { id: { in: tenantIds } } });
});

describe("IA × tenant SaaS (017.4c)", () => {
  it("com o kill switch e a auto-resposta ligados, o SaaS continua sem IA", async () => {
    process.env.AI_FEATURES_ENABLED = "true";
    process.env.AI_AUTO_REPLY_ENABLED = "true";
    expect(await getTenantAiPolicy(saas)).toEqual({
      enabled: false,
      autoReplyEnabled: false,
      monthlyLimitCents: null,
    });
  });

  it("a agência (tenant sem organização SaaS) segue a política de sempre", async () => {
    process.env.AI_FEATURES_ENABLED = "true";
    process.env.AI_AUTO_REPLY_ENABLED = "true";
    expect(await getTenantAiPolicy(agencia)).toEqual({
      enabled: true,
      autoReplyEnabled: true,
      monthlyLimitCents: 5000,
    });
    process.env.AI_AUTO_REPLY_ENABLED = "false";
    expect((await getTenantAiPolicy(agencia)).autoReplyEnabled).toBe(false);
  });

  it("kill switch desligado: ninguém tem IA, como antes", async () => {
    delete process.env.AI_FEATURES_ENABLED;
    expect((await getTenantAiPolicy(agencia)).enabled).toBe(false);
    expect((await getTenantAiPolicy(saas)).enabled).toBe(false);
  });

  it("assertAiAllowed: 403 para o SaaS e nada para a agência", async () => {
    await expect(assertAiAllowed(saas)).rejects.toMatchObject({ status: 403 });
    await expect(assertAiAllowed(agencia)).resolves.toBeUndefined();
  });
});
