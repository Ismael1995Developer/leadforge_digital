/**
 * Contrato Next ↔ Nest do domínio financeiro (Fase 9) — fumaça de 401.
 *
 * Todo handler sem cookie responde 401 pelo `AuthGuard` global, antes de
 * qualquer guard fino (`requireFinance`).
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

const SEGREDO = "segredo-contrato-financeiro-somente-local";
const FINANCEIRO = "/api/painel/financeiro";
const FATURAMENTO = "/api/painel/financeiro/faturamento-horas";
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

describe("Nest financeiro — autenticação", () => {
  it.each([
    ["get", FINANCEIRO],
    ["post", FINANCEIRO],
    ["get", `${FINANCEIRO}/consolidado?year=2030`],
    ["get", `${FINANCEIRO}/consolidado/metas`],
    ["get", `${FINANCEIRO}/distribuicao-lucro`],
    ["post", `${FINANCEIRO}/distribuicao-lucro`],
    ["post", `${FINANCEIRO}/recorrentes`],
    ["get", `${FINANCEIRO}/gastos-variaveis`],
    ["get", `${FINANCEIRO}/orcamentos`],
    ["put", `${FINANCEIRO}/orcamentos`],
    ["get", `${FINANCEIRO}/inexistente`],
    ["patch", `${FINANCEIRO}/inexistente`],
    ["delete", `${FINANCEIRO}/inexistente`],
    ["post", `${FINANCEIRO}/inexistente/pagar`],
    ["post", `${FINANCEIRO}/inexistente/adiar`],
    ["post", `${FINANCEIRO}/inexistente/cobranca`],
    ["get", FATURAMENTO],
    ["post", FATURAMENTO],
    ["get", `${FATURAMENTO}/configuracao`],
    ["put", `${FATURAMENTO}/configuracao`],
    ["post", `${FATURAMENTO}/previa`],
    ["get", `${FATURAMENTO}/projetos`],
    ["patch", `${FATURAMENTO}/projetos/inexistente`],
    ["patch", `${FATURAMENTO}/projetos/inexistente/tarefas/inexistente`],
    ["get", `${FATURAMENTO}/relatorios`],
    ["get", `${FATURAMENTO}/relatorios/exportar`],
    ["get", `${FATURAMENTO}/resumo`],
    ["get", `${FATURAMENTO}/inexistente`],
    ["post", `${FATURAMENTO}/inexistente/cancelar`],
    ["post", `${FATURAMENTO}/inexistente/cobranca`],
    ["get", `${FATURAMENTO}/inexistente/exportar`],
    ["post", `${FATURAMENTO}/inexistente/finalizar`],
    ["post", `${FATURAMENTO}/inexistente/recalcular`],
    ["get", `${FATURAMENTO}/inexistente/relatorio`],
    ["post", `${FATURAMENTO}/inexistente/relatorio`],
  ] as const)("%s %s sem cookie → 401", async (method, path) => {
    const res = await request(app.getHttpServer())[method](path);
    expect(res.status).toBe(401);
  });
});
