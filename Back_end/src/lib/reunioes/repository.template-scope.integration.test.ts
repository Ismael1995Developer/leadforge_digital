/**
 * Teste de INTEGRAÇÃO contra o Postgres real de desenvolvimento — mesma
 * exceção documentada em tarefas/repository.crud.integration.test.ts.
 *
 * Cobre o P2 conhecido fechado no hotfix pós-#290: `updateTemplate`/
 * `softDeleteTemplate` (MeetingTemplate) antes filtravam só `tenantId` —
 * qualquer usuário autenticado em QUALQUER espaço do tenant podia
 * editar/apagar um template de outro espaço. Agora exigem que o template
 * pertença ao espaço ATIVO ou seja global (`space: null`), e `updateTemplate`
 * rejeita `input.space` apontando pra um espaço arbitrário diferente do
 * ativo. Também cobre a remoção do `TENANT_ID` hardcoded (isolamento
 * multi-tenant) nas duas funções.
 *
 * Hotfix pós-#291 (P2 adicional): `createTemplate` recebia `input.space`
 * sem NENHUMA validação — mesma regra de `updateTemplate` passa a valer na
 * criação, ANTES do INSERT.
 *
 * Como rodar localmente:
 *   docker compose -f docker-compose.dev.yml up -d postgres
 *   npx prisma migrate deploy
 *   npm run test -- reunioes/repository.template-scope
 */

import { randomUUID } from "crypto";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("@backend/lib/tenant/context", () => ({
  getCurrentTenantId: vi.fn().mockResolvedValue("leadforge"),
}));

import { prisma } from "@backend/lib/prisma";
import { getSpace, type SpaceId } from "@backend/lib/spaces/config";
import * as spacesServer from "@backend/lib/spaces/server";
import { getCurrentTenantId } from "@backend/lib/tenant/context";
import {
  createTemplate,
  softDeleteTemplate,
  updateTemplate,
} from "./repository";

const TENANT_ID = "leadforge";
const SPACE: SpaceId = "marketing";
const OTHER_SPACE: SpaceId = "solar";

vi.spyOn(spacesServer, "getActiveSpaceId").mockResolvedValue(SPACE);
vi.spyOn(spacesServer, "getActiveSpace").mockResolvedValue(getSpace(SPACE));

const createdTemplateIds: string[] = [];
const createdTenantIds: string[] = [];

async function createTestTemplate(
  space: string | null,
  tenantId: string = TENANT_ID,
) {
  const template = await prisma.meetingTemplate.create({
    data: {
      tenantId,
      space,
      name: `Template de teste ${randomUUID()}`,
      questions: [],
      defaultItems: [],
    },
  });
  createdTemplateIds.push(template.id);
  return template;
}

async function createTestTenant() {
  const tenant = await prisma.tenant.create({
    data: {
      slug: `tenant-test-${randomUUID()}`,
      name: "Tenant de teste (template-scope)",
    },
  });
  createdTenantIds.push(tenant.id);
  return tenant;
}

const baseInput = {
  name: "Template atualizado",
  questions: [],
  defaultItems: [],
};

afterEach(async () => {
  vi.mocked(getCurrentTenantId).mockResolvedValue(TENANT_ID);
  const templateIds = createdTemplateIds.splice(0);
  const tenantIds = createdTenantIds.splice(0);
  if (templateIds.length) {
    await prisma.meetingTemplate.deleteMany({
      where: { id: { in: templateIds } },
    });
  }
  if (tenantIds.length) {
    await prisma.tenant.deleteMany({ where: { id: { in: tenantIds } } });
  }
});

describe("createTemplate — escopo por espaço (hotfix pós-#291, P2 adicional)", () => {
  it("active marketing + input.space marketing — cria normalmente", async () => {
    const created = await createTemplate({
      name: "Template do próprio espaço",
      questions: [],
      defaultItems: [],
      space: SPACE,
    });
    createdTemplateIds.push(created.ref);

    const row = await prisma.meetingTemplate.findUniqueOrThrow({
      where: { id: created.ref },
    });
    expect(row.space).toBe(SPACE);
  });

  it("active marketing + input.space null — cria global", async () => {
    const created = await createTemplate({
      name: "Template global",
      questions: [],
      defaultItems: [],
      space: null,
    });
    createdTemplateIds.push(created.ref);

    const row = await prisma.meetingTemplate.findUniqueOrThrow({
      where: { id: created.ref },
    });
    expect(row.space).toBeNull();
  });

  it("active marketing + input.space solar — rejeita, zero template criado", async () => {
    const before = await prisma.meetingTemplate.count({
      where: { tenantId: TENANT_ID },
    });

    await expect(
      createTemplate({
        name: "Tentativa de template de outro espaço",
        questions: [],
        defaultItems: [],
        space: OTHER_SPACE,
      }),
    ).rejects.toThrow(/Espaço inválido/);

    expect(
      await prisma.meetingTemplate.count({ where: { tenantId: TENANT_ID } }),
    ).toBe(before);
  });

  it("tenant B — template criado com tenant B (nunca leadforge)", async () => {
    const tenantB = await createTestTenant();
    vi.mocked(getCurrentTenantId).mockResolvedValue(tenantB.id);

    const created = await createTemplate({
      name: "Template do tenant B",
      questions: [],
      defaultItems: [],
    });
    createdTemplateIds.push(created.ref);

    const row = await prisma.meetingTemplate.findUniqueOrThrow({
      where: { id: created.ref },
    });
    expect(row.tenantId).toBe(tenantB.id);
    expect(row.tenantId).not.toBe(TENANT_ID);
  });
});

describe("updateTemplate — escopo por espaço (hotfix pós-#290, P2 conhecido)", () => {
  it("template de OUTRO espaço específico — rejeita (404, não encontrado)", async () => {
    const otherSpaceTemplate = await createTestTemplate(OTHER_SPACE);

    await expect(
      updateTemplate(otherSpaceTemplate.id, { ...baseInput, space: null }),
    ).rejects.toThrow(/não encontrado/);
  });

  it("template global (space: null) — pode ser editado a partir de qualquer espaço", async () => {
    const globalTemplate = await createTestTemplate(null);

    const result = await updateTemplate(globalTemplate.id, {
      ...baseInput,
      name: "Nome global atualizado",
    });

    expect(result.name).toBe("Nome global atualizado");
  });

  it("template do espaço ATIVO — edita normalmente", async () => {
    const ownTemplate = await createTestTemplate(SPACE);

    const result = await updateTemplate(ownTemplate.id, {
      ...baseInput,
      name: "Nome do próprio espaço atualizado",
    });

    expect(result.name).toBe("Nome do próprio espaço atualizado");
  });

  it("input.space apontando pra um espaço arbitrário diferente do ativo — rejeita (400)", async () => {
    const ownTemplate = await createTestTemplate(SPACE);

    await expect(
      updateTemplate(ownTemplate.id, { ...baseInput, space: OTHER_SPACE }),
    ).rejects.toThrow(/Espaço inválido/);

    const row = await prisma.meetingTemplate.findUniqueOrThrow({
      where: { id: ownTemplate.id },
    });
    expect(row.space).toBe(SPACE); // intocado
  });

  it("input.space = null (tornar global) a partir do espaço ativo — aceita", async () => {
    const ownTemplate = await createTestTemplate(SPACE);

    const result = await updateTemplate(ownTemplate.id, {
      ...baseInput,
      space: null,
    });

    expect(result.space).toBeNull();
  });

  it("cross-tenant: template de OUTRO tenant no MESMO espaço — rejeita (404)", async () => {
    const tenantB = await createTestTenant();
    const templateB = await createTestTemplate(SPACE, tenantB.id);

    await expect(
      updateTemplate(templateB.id, { ...baseInput, space: null }),
    ).rejects.toThrow(/não encontrado/);
  });
});

describe("softDeleteTemplate — escopo por espaço (hotfix pós-#290, P2 conhecido)", () => {
  it("template de OUTRO espaço específico — rejeita (404)", async () => {
    const otherSpaceTemplate = await createTestTemplate(OTHER_SPACE);

    await expect(softDeleteTemplate(otherSpaceTemplate.id)).rejects.toThrow(
      /não encontrado/,
    );

    const row = await prisma.meetingTemplate.findUniqueOrThrow({
      where: { id: otherSpaceTemplate.id },
    });
    expect(row.deletedAt).toBeNull(); // intocado
  });

  it("template global (space: null) — pode ser apagado a partir de qualquer espaço", async () => {
    const globalTemplate = await createTestTemplate(null);

    await softDeleteTemplate(globalTemplate.id);

    const row = await prisma.meetingTemplate.findUniqueOrThrow({
      where: { id: globalTemplate.id },
    });
    expect(row.deletedAt).not.toBeNull();
    expect(row.active).toBe(false);
  });

  it("cross-tenant: template de OUTRO tenant — rejeita (404)", async () => {
    const tenantB = await createTestTenant();
    const templateB = await createTestTemplate(null, tenantB.id);

    await expect(softDeleteTemplate(templateB.id)).rejects.toThrow(
      /não encontrado/,
    );
  });
});
