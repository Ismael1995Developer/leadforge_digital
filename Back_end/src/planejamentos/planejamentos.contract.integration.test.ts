/**
 * Contrato Next ↔ Nest do domínio planejamentos (PR 8.x) — fumaça de 401.
 *
 * Todo handler (os 22 arquivos de rota do Next) sem cookie responde 401 pelo `AuthGuard` global, antes de
 * qualquer guard fino (admin / admin do tenant) ou validação de corpo.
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

const SEGREDO = "segredo-contrato-planejamentos-somente-local";
const BASE = "/api/painel/planejamentos";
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

describe("Nest planejamentos — autenticação", () => {
  it.each([
    ["get", BASE],
    ["post", BASE],
    ["get", `${BASE}/opcoes`],
    ["get", `${BASE}/templates`],
    ["post", `${BASE}/templates`],
    ["get", `${BASE}/templates/inexistente`],
    ["put", `${BASE}/templates/inexistente`],
    ["delete", `${BASE}/templates/inexistente`],
    ["get", `${BASE}/inexistente`],
    ["delete", `${BASE}/inexistente`],
    ["post", `${BASE}/inexistente/aprovar`],
    ["post", `${BASE}/inexistente/avancar-etapa`],
    ["post", `${BASE}/inexistente/cancelar`],
    ["patch", `${BASE}/inexistente/cliente`],
    ["post", `${BASE}/inexistente/dependencias`],
    ["delete", `${BASE}/inexistente/dependencias/dep`],
    ["post", `${BASE}/inexistente/enviar-aprovacao-planejamento`],
    ["post", `${BASE}/inexistente/faltou-algo`],
    ["post", `${BASE}/inexistente/inicializar-etapas`],
    ["patch", `${BASE}/inexistente/planejamento`],
    ["patch", `${BASE}/inexistente/portal`],
    ["post", `${BASE}/inexistente/reativar`],
    ["get", `${BASE}/inexistente/reunioes`],
    ["post", `${BASE}/inexistente/reunioes`],
    ["post", `${BASE}/inexistente/riscos`],
    ["delete", `${BASE}/inexistente/riscos/risco`],
    ["patch", `${BASE}/inexistente/tarefas/tarefa`],
    ["post", `${BASE}/inexistente/voltar-etapa`],
  ] as const)("%s %s sem cookie → 401", async (method, path) => {
    const res = await request(app.getHttpServer())[method](path);
    expect(res.status).toBe(401);
  });
});
