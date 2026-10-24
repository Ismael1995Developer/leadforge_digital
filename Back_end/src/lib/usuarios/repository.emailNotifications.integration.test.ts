/**
 * Permissão de notificação por e-mail no cadastro de usuário — Postgres real.
 *
 * O que só aparece com banco: a coluna `User.emailNotifications` existe (a
 * migration foi aplicada), nasce vazia, é gravada só pelo caminho do admin e
 * um usuário de IA nunca fica com chave nenhuma.
 */

import { randomUUID } from "crypto";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

// `usuarios/repository` importa `spaces/server`, que importa `@/auth`.
vi.mock("@/auth", () => ({ auth: vi.fn() }));

import { prisma } from "@backend/lib/prisma";
import { BadRequestError } from "@backend/lib/api";
import { requireTestDatabaseUrl } from "../../../../test/guard-database";
import { createUser, listUsers, updateUser } from "./repository";
import { createUserSchema } from "./validation";
import type { UserScope } from "./tenant-scope";

const TENANT = `usr-notif-${randomUUID().slice(0, 8)}`;
const emails: string[] = [];
const scope: UserScope = {
  tenantId: TENANT,
  actorId: "ator-de-teste",
  master: true,
};

beforeAll(async () => {
  requireTestDatabaseUrl();
  await prisma.tenant.create({
    data: { id: TENANT, slug: TENANT, name: TENANT },
  });
  return async () => {
    await prisma.tenant.deleteMany({ where: { id: TENANT } });
  };
});

afterEach(async () => {
  await prisma.user.deleteMany({ where: { email: { in: emails } } });
  emails.length = 0;
});

function input(patch: Record<string, unknown> = {}) {
  const email = `${randomUUID()}@exemplo.test`;
  emails.push(email);
  return createUserSchema.parse({
    name: "Pessoa de teste",
    email,
    role: "colaborador",
    spaces: ["marketing"],
    ...(patch.kind === "AI" ? {} : { password: "segredo-de-teste" }),
    ...patch,
  });
}

describe("createUser — notificações por e-mail", () => {
  it("conta nova nasce sem nenhuma notificação por e-mail", async () => {
    const user = await createUser(input(), { tenantId: TENANT });

    expect(user.emailNotifications).toEqual([]);
    const row = await prisma.user.findUniqueOrThrow({ where: { id: user.id } });
    expect(row.emailNotifications).toEqual([]);
  });

  it("grava as notificações que o admin marcou, sem repetir", async () => {
    const user = await createUser(
      input({
        emailNotifications: [
          "editorial.reminder",
          "editorial.reminder",
          "activity.missing_task",
        ],
      }),
      { tenantId: TENANT },
    );

    expect([...user.emailNotifications].sort()).toEqual([
      "activity.missing_task",
      "editorial.reminder",
    ]);
  });

  it("usuário de IA é gravado sem notificação, mesmo que a validação seja contornada", async () => {
    const parsed = input({ kind: "AI" });
    const user = await createUser(
      { ...parsed, emailNotifications: ["editorial.reminder"] },
      { tenantId: TENANT },
    );

    expect(user.emailNotifications).toEqual([]);
    const row = await prisma.user.findUniqueOrThrow({ where: { id: user.id } });
    expect(row.emailNotifications).toEqual([]);
  });
});

describe("updateUser — notificações por e-mail", () => {
  it("habilita e depois desabilita; outros campos não mexem na permissão", async () => {
    const user = await createUser(input(), { tenantId: TENANT });

    const enabled = await updateUser(
      user.id,
      { emailNotifications: ["activity.missing_task"] },
      scope,
    );
    expect(enabled.emailNotifications).toEqual(["activity.missing_task"]);

    const renamed = await updateUser(user.id, { name: "Outro nome" }, scope);
    expect(renamed.emailNotifications).toEqual(["activity.missing_task"]);

    const cleared = await updateUser(
      user.id,
      { emailNotifications: [] },
      scope,
    );
    expect(cleared.emailNotifications).toEqual([]);
  });

  it("recusa habilitar notificação em usuário de IA e não grava nada", async () => {
    const agent = await createUser(input({ kind: "AI" }), {
      tenantId: TENANT,
    });

    await expect(
      updateUser(
        agent.id,
        { emailNotifications: ["editorial.reminder"] },
        scope,
      ),
    ).rejects.toBeInstanceOf(BadRequestError);

    const row = await prisma.user.findUniqueOrThrow({
      where: { id: agent.id },
    });
    expect(row.emailNotifications).toEqual([]);
  });

  it("chave que saiu do catálogo, gravada no banco, não volta para a tela", async () => {
    const user = await createUser(input(), { tenantId: TENANT });
    await prisma.user.update({
      where: { id: user.id },
      data: { emailNotifications: ["chave.antiga", "editorial.reminder"] },
    });

    const listed = (await listUsers({ tenantId: TENANT })).find(
      (u) => u.id === user.id,
    );
    expect(listed?.emailNotifications).toEqual(["editorial.reminder"]);
  });
});
