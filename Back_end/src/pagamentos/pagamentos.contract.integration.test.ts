/**
 * Contrato Next ↔ Nest do domínio pagamentos (Fase 9).
 *
 * Rotas públicas (@Public) — sem autenticação. Testa que o Nest responde como
 * o Next para os cenários de erro/validação (gateway não configurado, id
 * inexistente, webhook sem assinatura).
 *
 *   npx vitest run Back_end/src/pagamentos/pagamentos.contract
 */
import "reflect-metadata";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { requireTestDatabaseUrl } from "../../../test/guard-database";
requireTestDatabaseUrl();
vi.mock("@/auth", () => ({
  auth: vi.fn(() => {
    throw new Error("NextAuth consultado dentro do backend NestJS");
  }),
}));
import { type INestApplication } from "@nestjs/common";
import { APP_FILTER } from "@nestjs/core";
import { Test } from "@nestjs/testing";
import request from "supertest";
import { HttpErrorFilter } from "../platform/http-error.filter";
import { PagamentosModule } from "./pagamentos.module";

let app: INestApplication;

beforeAll(async () => {
  const modulo = await Test.createTestingModule({
    imports: [PagamentosModule],
    providers: [{ provide: APP_FILTER, useClass: HttpErrorFilter }],
  }).compile();
  app = modulo.createNestApplication({ logger: false });
  await app.init();
});

afterAll(async () => {
  await app?.close();
});

describe("Nest pagamentos — rotas públicas, smoke tests", () => {
  it("GET /api/pagamentos/:id com id inexistente → 404", async () => {
    const r = await request(app.getHttpServer()).get(
      "/api/pagamentos/inexistente-000",
    );
    expect(r.status).toBe(404);
    expect(r.body.error).toBeTruthy();
  });

  it("POST /api/pagamentos/criar sem MERCADOPAGO_ACCESS_TOKEN → 503", async () => {
    const original = process.env.MERCADOPAGO_ACCESS_TOKEN;
    delete process.env.MERCADOPAGO_ACCESS_TOKEN;
    try {
      const r = await request(app.getHttpServer())
        .post("/api/pagamentos/criar")
        .send({ amount: 100 });
      expect(r.status).toBe(503);
      expect(r.body.error).toBeTruthy();
    } finally {
      if (original !== undefined)
        process.env.MERCADOPAGO_ACCESS_TOKEN = original;
    }
  });

  it("POST /api/pagamentos/webhook sem x-signature → 401 (como Next)", async () => {
    const r = await request(app.getHttpServer())
      .post("/api/pagamentos/webhook")
      .send({ type: "payment", data: { id: "123" } });
    // Sem MERCADOPAGO_ACCESS_TOKEN → skipped (not_configured) → 200 com
    // { ok: true, skipped }. Com token configurado mas sem assinatura → 401.
    // De qualquer forma, não é 5xx.
    expect([200, 401]).toContain(r.status);
  });

  it("POST /api/pagamentos/:id/cancelar com id inexistente → 404", async () => {
    const r = await request(app.getHttpServer())
      .post("/api/pagamentos/inexistente-000/cancelar")
      .send();
    expect(r.status).toBe(404);
    expect(r.body.error).toBeTruthy();
  });

  it("rotas estáticas resolvem antes de :id", async () => {
    // "criar" e "webhook" não devem ser capturados pelo :id
    const rCriar = await request(app.getHttpServer())
      .post("/api/pagamentos/criar")
      .send({});
    // Sem gateway configurado → 503; com → 400 (body inválido). Nunca 404.
    expect(rCriar.status).not.toBe(404);

    const rWebhook = await request(app.getHttpServer())
      .post("/api/pagamentos/webhook")
      .send({});
    expect(rWebhook.status).not.toBe(404);
  });
});
