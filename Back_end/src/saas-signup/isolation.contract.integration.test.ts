/**
 * A conta do cadastro não lê o tenant da agência.
 * Mora fora de `Back_end/src/lib` porque sobe o Nest de propósito.
 *
 * node scripts/run-with-test-env.mjs npx vitest run Back_end/src/saas-signup/isolation.contract.integration.test.ts --maxWorkers=1
 */

import "reflect-metadata";
import { randomUUID } from "crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("@/auth", () => ({
  auth: vi.fn(() => {
    throw new Error("NextAuth consultado dentro do backend NestJS");
  }),
}));

import { type INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import request from "supertest";
import { encode } from "next-auth/jwt";
import { ForbiddenError } from "@backend/lib/api-errors";
import { runWithRequestContext } from "@backend/lib/auth/request-context";
import { prisma } from "@backend/lib/prisma";
import { registerPublicSignup } from "@backend/lib/saas-signup/repository";
import { getCurrentTenantId } from "@backend/lib/tenant/context";
import { requireTestDatabaseUrl } from "../../../test/guard-database";
import { AppModule } from "../app.module";

requireTestDatabaseUrl();

const SEGREDO = "segredo-cadastro-free-somente-local";
const ids: string[] = [];
let app: INestApplication;
const segredoOriginal = process.env.AUTH_SECRET;

function contexto(userId: string) {
  return {
    session: async () => ({
      user: { id: userId, role: "colaborador" as const },
    }),
    header: () => null,
    cookie: () => null,
    setCookie: () => undefined,
  };
}

beforeAll(async () => {
  process.env.AUTH_SECRET = SEGREDO;
  const modulo = await Test.createTestingModule({
    imports: [AppModule],
  }).compile();
  app = modulo.createNestApplication({ logger: false });
  await app.init();
});

afterAll(async () => {
  await app?.close();
  process.env.AUTH_SECRET = segredoOriginal;
  if (ids.length === 0) return;
  await prisma.notification.deleteMany({ where: { userId: { in: ids } } });
  await prisma.saasSignupDraft.deleteMany({ where: { userId: { in: ids } } });
  await prisma.user.deleteMany({ where: { id: { in: ids } } });
});

describe("isolamento do cadastro Free", () => {
  it("conta sem rascunho continua no tenant padrão", async () => {
    const legacy = await prisma.user.create({
      data: {
        email: `${randomUUID()}@legado.test`,
        password: "x",
        name: "Legado",
        role: "colaborador",
      },
    });
    ids.push(legacy.id);
    const tenantId = await runWithRequestContext(contexto(legacy.id), () =>
      getCurrentTenantId(),
    );
    expect(tenantId).toBe("leadforge");
  });

  it("conta do cadastro recebe 403 e não vê notificação da agência", async () => {
    const email = `${randomUUID()}@cadastro-iso.test`;
    const registered = await registerPublicSignup({
      organizationName: "Oficina Isolada",
      email,
      password: "senha-longa",
    });
    expect(registered.outcome).toBe("created");
    if (registered.outcome !== "created") return;
    ids.push(registered.userId);
    const marker = `agencia-sigilosa-${randomUUID()}`;
    await prisma.notification.create({
      data: {
        tenantId: "leadforge",
        space: "solar",
        userId: registered.userId,
        type: "saas.isolation",
        title: marker,
        message: marker,
      },
    });

    await expect(
      runWithRequestContext(contexto(registered.userId), () =>
        getCurrentTenantId(),
      ),
    ).rejects.toBeInstanceOf(ForbiddenError);

    const valor = await encode({
      token: { id: registered.userId, tenantId: "leadforge" },
      secret: SEGREDO,
      salt: "authjs.session-token",
    });
    const res = await request(app.getHttpServer())
      .get("/api/painel/notificacoes")
      .set("Cookie", `authjs.session-token=${valor}`);
    expect(res.status).toBe(403);
    expect(JSON.stringify(res.body)).not.toContain(marker);
    expect(
      await prisma.notification.count({ where: { message: marker } }),
    ).toBe(1);
  });
});
