/**
 * Teste de INTEGRAÇÃO contra o Postgres real de desenvolvimento (mesma
 * exceção deliberada de Back_end/src/lib/whatsapp/sync/repository.dual-write-failure.integration.test.ts)
 * — a lógica que importa aqui (exclusividade do `isDefault`, promoção do
 * próximo padrão ao arquivar) depende de transação real do Prisma, não faz
 * sentido mockar.
 *
 * Como rodar localmente:
 *   docker compose -f docker-compose.dev.yml up -d postgres
 *   npx prisma migrate deploy
 *   npm run test -- departments/repository.integration
 */

import { afterEach, describe, expect, it } from "vitest";
import { prisma } from "@backend/lib/prisma";
import { BadRequestError, NotFoundError } from "@backend/lib/api";
import {
  archiveDepartment,
  createDepartment,
  getDefaultDepartment,
  listDepartments,
  reactivateDepartment,
  updateDepartment,
} from "./repository";

const TEST_SPACE = "test-departments-space";

afterEach(async () => {
  await prisma.waDepartment.deleteMany({ where: { space: TEST_SPACE } });
});

describe("createDepartment", () => {
  it("cria com slug derivado do nome e aparece em listDepartments", async () => {
    const created = await createDepartment(TEST_SPACE, { name: "Comercial" });
    expect(created.slug).toBe("comercial");
    expect(created.active).toBe(true);

    const list = await listDepartments(TEST_SPACE);
    expect(list.map((d) => d.id)).toContain(created.id);
  });

  it("nomes que colidem no mesmo slug viram erro de validação, não 500", async () => {
    await createDepartment(TEST_SPACE, { name: "Suporte" });
    await expect(
      createDepartment(TEST_SPACE, { name: "suporte" }),
    ).rejects.toBeInstanceOf(BadRequestError);
  });

  it("só um departamento pode ser padrão por espaço", async () => {
    const first = await createDepartment(TEST_SPACE, {
      name: "Comercial",
      isDefault: true,
    });
    const second = await createDepartment(TEST_SPACE, {
      name: "Financeiro",
      isDefault: true,
    });

    const list = await listDepartments(TEST_SPACE);
    const refreshedFirst = list.find((d) => d.id === first.id);
    expect(refreshedFirst?.isDefault).toBe(false);
    expect(second.isDefault).toBe(true);
  });
});

describe("updateDepartment", () => {
  it("nunca muda o slug — é o vínculo com WaInboxConversation.department já gravado", async () => {
    const created = await createDepartment(TEST_SPACE, { name: "Comercial" });
    const updated = await updateDepartment(TEST_SPACE, created.id, {
      name: "Vendas",
    });
    expect(updated.name).toBe("Vendas");
    expect(updated.slug).toBe("comercial");
  });

  it("departamento de outro espaço não é encontrado (evita vazar entre espaços)", async () => {
    const created = await createDepartment(TEST_SPACE, { name: "Comercial" });
    await expect(
      updateDepartment("outro-espaco-qualquer", created.id, { name: "X" }),
    ).rejects.toBeInstanceOf(NotFoundError);
  });
});

describe("archiveDepartment / reactivateDepartment", () => {
  it("nunca apaga — só marca active:false", async () => {
    const created = await createDepartment(TEST_SPACE, { name: "Comercial" });
    await archiveDepartment(TEST_SPACE, created.id);

    const stillThere = await prisma.waDepartment.findUnique({
      where: { id: created.id },
    });
    expect(stillThere).not.toBeNull();
    expect(stillThere?.active).toBe(false);

    const activeOnly = await listDepartments(TEST_SPACE);
    expect(activeOnly.map((d) => d.id)).not.toContain(created.id);

    const withInactive = await listDepartments(TEST_SPACE, {
      includeInactive: true,
    });
    expect(withInactive.map((d) => d.id)).toContain(created.id);
  });

  it("arquivar o padrão promove o próximo ativo por ordem", async () => {
    const first = await createDepartment(TEST_SPACE, {
      name: "Comercial",
      order: 0,
      isDefault: true,
    });
    const second = await createDepartment(TEST_SPACE, {
      name: "Suporte",
      order: 1,
    });

    await archiveDepartment(TEST_SPACE, first.id);

    const promoted = await prisma.waDepartment.findUnique({
      where: { id: second.id },
    });
    expect(promoted?.isDefault).toBe(true);
  });

  it("reativar não reatribui o padrão sozinho", async () => {
    const created = await createDepartment(TEST_SPACE, {
      name: "Comercial",
      isDefault: true,
    });
    await archiveDepartment(TEST_SPACE, created.id);
    const reactivated = await reactivateDepartment(TEST_SPACE, created.id);
    expect(reactivated.active).toBe(true);
    expect(reactivated.isDefault).toBe(false);
  });
});

describe("getDefaultDepartment", () => {
  it("sem nenhum departamento ativo, devolve null (quem chama decide o fallback)", async () => {
    expect(await getDefaultDepartment(TEST_SPACE)).toBeNull();
  });

  it("sem isDefault explícito, cai no primeiro ativo por ordem", async () => {
    await createDepartment(TEST_SPACE, { name: "Suporte", order: 1 });
    const first = await createDepartment(TEST_SPACE, {
      name: "Comercial",
      order: 0,
    });

    const result = await getDefaultDepartment(TEST_SPACE);
    expect(result?.id).toBe(first.id);
  });

  it("prioriza isDefault mesmo se não for o primeiro por ordem", async () => {
    await createDepartment(TEST_SPACE, { name: "Comercial", order: 0 });
    const marked = await createDepartment(TEST_SPACE, {
      name: "Financeiro",
      order: 1,
      isDefault: true,
    });

    const result = await getDefaultDepartment(TEST_SPACE);
    expect(result?.id).toBe(marked.id);
  });
});
