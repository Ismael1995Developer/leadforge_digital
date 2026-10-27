/**
 * Contrato Next ↔ Nest do domínio prospect (Fase 9) — fumaça de 401.
 *
 * Todo handler sem cookie responde 401 pelo `AuthGuard` global, antes de
 * qualquer guard fino (admin) ou validação de corpo.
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
import { Test } from "@nestjs/testing";
import request from "supertest";
import { AppModule } from "../app.module";

const SEGREDO = "segredo-contrato-prospect-somente-local";
const BASE = "/api/painel/prospect";
let app: INestApplication;
const segredoOriginal = process.env.AUTH_SECRET;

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
});

describe("Nest prospect — autenticação", () => {
  it.each([
    ["get", `${BASE}/searches`],
    ["post", `${BASE}/searches/excluir-falhas`],
    ["delete", `${BASE}/searches/inexistente`],
    ["post", `${BASE}/searches/inexistente/archive`],
    ["post", `${BASE}/searches/inexistente/restore`],
    ["get", `${BASE}/scrape-jobs`],
    ["post", `${BASE}/scrape-jobs`],
    ["get", `${BASE}/scrape-jobs/inexistente`],
    ["post", `${BASE}/scrape-jobs/inexistente/cancel`],
    ["get", `${BASE}/companies`],
    ["post", `${BASE}/companies/import`],
  ] as const)("%s %s sem cookie → 401", async (method, path) => {
    const res = await request(app.getHttpServer())[method](path);
    expect(res.status).toBe(401);
  });
});
