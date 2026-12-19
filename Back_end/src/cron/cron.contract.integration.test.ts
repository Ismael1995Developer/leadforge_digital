/**
 * Contrato Next ↔ Nest das rotinas cron (Fase 9) — fumaça de 503/401.
 *
 * Rotas públicas (`@Public`) — sem autenticação de sessão. Guard por segredo
 * compartilhado (`x-cron-secret` = CRON_SECRET). Testa que o Nest responde
 * como o Next para os cenários de erro/validação:
 *
 * - Sem CRON_SECRET configurado → 503 com `{ error }`.
 * - Segredo errado → 401.
 *
 *   npx vitest run Back_end/src/cron/cron.contract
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
import { CronModule } from "./cron.module";

const CRON_JOBS = [
  "auth-social-tickets-limpeza",
  "bolten-apuracao",
  "checkout-abandono",
  "ciclo-vida",
  "cobrancas",
  "comercial-expiracao",
  "comercial-reconciliacao",
  "contratos-renovacao",
  "crm-inatividade",
  "distribuicao-socios",
  "email-horario-comercial",
  "fechamento-horas",
  "financeiro-recorrentes",
  "lembretes-editorial",
  "metas-fechamento",
  "notificacoes-email",
  "notificacoes-telegram",
  "pagamentos-reconciliacao",
  "postiz-dispatch",
  "precos-recalculo",
  "provedores-operacoes",
  "prospect-scrape-reaper",
  "retencao",
  "saas-assinaturas",
  "saas-comunicados",
  "saas-conciliacao",
  "saas-crm-sincronizar",
  "saas-fidelidade-processar",
  "saas-indicacao-processar",
  "saas-legispro-sincronizar",
  "saas-lista-espera-retencao",
  "saas-registro-teste-retencao",
  "saas-recuperacao",
  "saas-risco-alertar",
  "saas-suporte-materializar",
  "tarefas-atividade",
  "tickets-aprovacao-escalonamento",
  "tickets-fila-sla",
  "wa-flows",
] as const;

let app: INestApplication;

beforeAll(async () => {
  const modulo = await Test.createTestingModule({
    imports: [CronModule],
    providers: [{ provide: APP_FILTER, useClass: HttpErrorFilter }],
  }).compile();
  app = modulo.createNestApplication({ logger: false });
  await app.init();
});

afterAll(async () => {
  await app?.close();
});

describe("Nest cron — sem CRON_SECRET → 503", () => {
  it.each(CRON_JOBS.map((job) => [job]))("%s", async (job) => {
    const original = process.env.CRON_SECRET;
    delete process.env.CRON_SECRET;
    try {
      const r = await request(app.getHttpServer())
        .post(`/api/cron/${job}`)
        .send({});
      expect(r.status).toBe(503);
      expect(r.body.error).toBeTruthy();
    } finally {
      if (original !== undefined) {
        process.env.CRON_SECRET = original;
      }
    }
  });
});

describe("Nest cron — segredo errado → 401", () => {
  it.each(CRON_JOBS.map((job) => [job]))("%s", async (job) => {
    const original = process.env.CRON_SECRET;
    process.env.CRON_SECRET = "segredo-teste-cron";
    try {
      const r = await request(app.getHttpServer())
        .post(`/api/cron/${job}`)
        .set("x-cron-secret", "errado")
        .send({});
      expect(r.status).toBe(401);
    } finally {
      if (original !== undefined) {
        process.env.CRON_SECRET = original;
      } else {
        delete process.env.CRON_SECRET;
      }
    }
  });
});

describe("Nest cron — sem header x-cron-secret → 401", () => {
  it.each(CRON_JOBS.map((job) => [job]))("%s", async (job) => {
    const original = process.env.CRON_SECRET;
    process.env.CRON_SECRET = "segredo-teste-cron";
    try {
      const r = await request(app.getHttpServer())
        .post(`/api/cron/${job}`)
        .send({});
      expect(r.status).toBe(401);
    } finally {
      if (original !== undefined) {
        process.env.CRON_SECRET = original;
      } else {
        delete process.env.CRON_SECRET;
      }
    }
  });
});
