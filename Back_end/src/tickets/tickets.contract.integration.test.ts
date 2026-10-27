/**
 * Contrato Next ↔ Nest do domínio Tickets (Fase 9): 401 smoke em toda rota
 * protegida — standalone TicketsModule + AuthGuard + HttpErrorFilter
 * (AppModule não está cabeado ainda).
 *
 *   npx vitest run Back_end/src/tickets/tickets.contract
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
import { APP_FILTER, APP_GUARD } from "@nestjs/core";
import { Test } from "@nestjs/testing";
import request from "supertest";
import { AuthGuard } from "../platform/auth.guard";
import { HttpErrorFilter } from "../platform/http-error.filter";
import { requestContextMiddleware } from "../platform/request-context.middleware";
import { TicketsModule } from "./tickets.module";

const BASE = "/api/painel/tickets";
let app: INestApplication;

beforeAll(async () => {
  const modulo = await Test.createTestingModule({
    imports: [TicketsModule],
    providers: [
      { provide: APP_GUARD, useClass: AuthGuard },
      { provide: APP_FILTER, useClass: HttpErrorFilter },
    ],
  }).compile();
  app = modulo.createNestApplication({ logger: false });
  app.use(requestContextMiddleware);
  await app.init();
});

afterAll(async () => {
  await app?.close();
});

describe("Nest tickets — sem credencial: 401", () => {
  const rotas: Array<["get" | "post" | "put" | "patch" | "delete", string]> = [
    // Lista
    ["get", BASE],
    // Config estáticas
    ["get", `${BASE}/fila`],
    ["get", `${BASE}/aprovadores`],
    ["put", `${BASE}/aprovadores`],
    ["get", `${BASE}/avisos`],
    ["put", `${BASE}/avisos`],
    ["get", `${BASE}/encerramento-automatico`],
    ["put", `${BASE}/encerramento-automatico`],
    ["get", `${BASE}/sla`],
    ["put", `${BASE}/sla`],
    // :id e sub-recursos
    ["get", `${BASE}/x`],
    ["patch", `${BASE}/x`],
    ["delete", `${BASE}/x`],
    ["get", `${BASE}/x/historico`],
    ["get", `${BASE}/x/anexos/a/download`],
    ["get", `${BASE}/x/comunicacao`],
    ["post", `${BASE}/x/comunicacao`],
    ["get", `${BASE}/x/cliente`],
    ["put", `${BASE}/x/cliente`],
    ["post", `${BASE}/x/converter-projeto`],
    ["post", `${BASE}/x/encerramento`],
    ["get", `${BASE}/x/projetos-elegiveis`],
    ["post", `${BASE}/x/reenviar-abertura`],
    ["post", `${BASE}/x/tarefa`],
    ["get", `${BASE}/x/triagem`],
    ["post", `${BASE}/x/triagem`],
    ["post", `${BASE}/x/vinculo-projeto`],
  ];

  it.each(rotas)("%s %s", async (metodo, caminho) => {
    const r = await request(app.getHttpServer())[metodo](caminho);
    expect(r.status).toBe(401);
  });
});

describe("Nest tickets — ordem de rota: estáticas antes de :id", () => {
  it("fila não casa com :id", async () => {
    // Sem sessão → 401 (não 404 nem outra coisa)
    const r = await request(app.getHttpServer()).get(`${BASE}/fila`);
    expect(r.status).toBe(401);
  });

  it("aprovadores não casa com :id", async () => {
    const r = await request(app.getHttpServer()).get(`${BASE}/aprovadores`);
    expect(r.status).toBe(401);
  });

  it("encerramento-automatico não casa com :id", async () => {
    const r = await request(app.getHttpServer()).get(
      `${BASE}/encerramento-automatico`,
    );
    expect(r.status).toBe(401);
  });

  it("sla não casa com :id", async () => {
    const r = await request(app.getHttpServer()).get(`${BASE}/sla`);
    expect(r.status).toBe(401);
  });
});
