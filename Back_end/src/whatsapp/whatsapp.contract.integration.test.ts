/**
 * Contrato Next ↔ Nest do domínio WhatsApp (Fase 9) — fumaça de 401.
 *
 * Handlers autenticados sem cookie respondem 401 pelo `AuthGuard` global.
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

const SEGREDO = "segredo-contrato-whatsapp-somente-local";
const BASE = "/api/painel/whatsapp";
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

describe("Nest whatsapp — autenticação", () => {
  it.each([
    ["get", `${BASE}/accounts`],
    ["get", `${BASE}/departments`],
    ["post", `${BASE}/departments`],
    ["patch", `${BASE}/departments/inexistente`],
    ["delete", `${BASE}/departments/inexistente`],
    ["get", `${BASE}/flows`],
    ["post", `${BASE}/flows`],
    ["patch", `${BASE}/flows/inexistente`],
    ["delete", `${BASE}/flows/inexistente`],
    ["get", `${BASE}/quick-replies`],
    ["post", `${BASE}/quick-replies`],
    ["patch", `${BASE}/quick-replies/inexistente`],
    ["delete", `${BASE}/quick-replies/inexistente`],
    ["get", `${BASE}/demo/status`],
    ["get", `${BASE}/demo/chats`],
    ["get", `${BASE}/demo/messages`],
    ["post", `${BASE}/demo/send`],
    ["get", `${BASE}/demo/stream`],
  ] as const)("%s %s sem cookie → 401", async (method, path) => {
    const res = await request(app.getHttpServer())[method](path);
    expect(res.status).toBe(401);
  });
});
