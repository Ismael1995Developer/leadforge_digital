/**
 * Contrato Next ↔ Nest dos webhooks (Fase 9).
 *
 * Rotas públicas (@Public) — sem autenticação de sessão. Guard por segredo
 * compartilhado (header). Testa que o Nest responde como o Next para os
 * cenários de erro/validação.
 *
 *   npx vitest run Back_end/src/webhooks/webhooks.contract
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
import type { NestExpressApplication } from "@nestjs/platform-express";
import { configurarHttp } from "../http-config";
import { HttpErrorFilter } from "../platform/http-error.filter";
import { WebhooksModule } from "./webhooks.module";

let app: INestApplication;

beforeAll(async () => {
  const modulo = await Test.createTestingModule({
    imports: [WebhooksModule],
    providers: [{ provide: APP_FILTER, useClass: HttpErrorFilter }],
  }).compile();
  const nest = modulo.createNestApplication<NestExpressApplication>({
    logger: false,
  });
  configurarHttp(nest);
  app = nest;
  await app.init();
});

afterAll(async () => {
  await app?.close();
});

describe("Nest webhooks/n8n — smoke", () => {
  it("sem N8N_INGEST_SECRET → 503", async () => {
    const original = process.env.N8N_INGEST_SECRET;
    delete process.env.N8N_INGEST_SECRET;
    try {
      const r = await request(app.getHttpServer())
        .post("/api/webhooks/n8n")
        .send({ type: "test" });
      expect(r.status).toBe(503);
      expect(r.body.error).toBeTruthy();
    } finally {
      if (original !== undefined) process.env.N8N_INGEST_SECRET = original;
    }
  });

  it("segredo errado → 401", async () => {
    const original = process.env.N8N_INGEST_SECRET;
    process.env.N8N_INGEST_SECRET = "segredo-teste-n8n";
    try {
      const r = await request(app.getHttpServer())
        .post("/api/webhooks/n8n")
        .set("x-n8n-secret", "errado")
        .send({ type: "test" });
      expect(r.status).toBe(401);
    } finally {
      if (original !== undefined) {
        process.env.N8N_INGEST_SECRET = original;
      } else {
        delete process.env.N8N_INGEST_SECRET;
      }
    }
  });
});

describe("Nest webhooks/telegram — smoke", () => {
  it("sem TELEGRAM_WEBHOOK_SECRET → 503", async () => {
    const original = process.env.TELEGRAM_WEBHOOK_SECRET;
    delete process.env.TELEGRAM_WEBHOOK_SECRET;
    try {
      const r = await request(app.getHttpServer())
        .post("/api/webhooks/telegram")
        .send({ update_id: 1 });
      expect(r.status).toBe(503);
      expect(r.body.error).toBeTruthy();
    } finally {
      if (original !== undefined)
        process.env.TELEGRAM_WEBHOOK_SECRET = original;
    }
  });

  it("segredo errado → 401", async () => {
    const original = process.env.TELEGRAM_WEBHOOK_SECRET;
    process.env.TELEGRAM_WEBHOOK_SECRET = "segredo-teste-telegram";
    try {
      const r = await request(app.getHttpServer())
        .post("/api/webhooks/telegram")
        .set("x-telegram-bot-api-secret-token", "errado")
        .send({ update_id: 1 });
      expect(r.status).toBe(401);
    } finally {
      if (original !== undefined) {
        process.env.TELEGRAM_WEBHOOK_SECRET = original;
      } else {
        delete process.env.TELEGRAM_WEBHOOK_SECRET;
      }
    }
  });

  // Bug-011: o controller Nest tinha uma cópia do guard com `!==` e sem
  // checar o formato. Um segredo que o `setWebhook` recusaria passava como
  // configurado — agora é "desligado" (503), como no guard da lib.
  it("segredo fora do formato do Telegram → 503, mesmo com header igual", async () => {
    const original = process.env.TELEGRAM_WEBHOOK_SECRET;
    process.env.TELEGRAM_WEBHOOK_SECRET = "segredo com espaço!";
    try {
      const r = await request(app.getHttpServer())
        .post("/api/webhooks/telegram")
        .set("x-telegram-bot-api-secret-token", "segredo com espaço!")
        .send({ update_id: 1 });
      expect(r.status).toBe(503);
    } finally {
      if (original !== undefined) {
        process.env.TELEGRAM_WEBHOOK_SECRET = original;
      } else {
        delete process.env.TELEGRAM_WEBHOOK_SECRET;
      }
    }
  });

  it("segredo certo e update sem mensagem → 200 (ignorado)", async () => {
    const original = process.env.TELEGRAM_WEBHOOK_SECRET;
    process.env.TELEGRAM_WEBHOOK_SECRET = "segredo-teste-telegram";
    try {
      const r = await request(app.getHttpServer())
        .post("/api/webhooks/telegram")
        .set("x-telegram-bot-api-secret-token", "segredo-teste-telegram")
        .send({ update_id: 987_654 });
      expect(r.status).toBe(200);
      expect(r.body).toEqual({ ok: true });
    } finally {
      if (original !== undefined) {
        process.env.TELEGRAM_WEBHOOK_SECRET = original;
      } else {
        delete process.env.TELEGRAM_WEBHOOK_SECRET;
      }
    }
  });
});

describe("Nest whatsapp-webhooks/flow-message — smoke", () => {
  it("sem WPP_FLOW_WEBHOOK_SECRET → 503", async () => {
    const original = process.env.WPP_FLOW_WEBHOOK_SECRET;
    delete process.env.WPP_FLOW_WEBHOOK_SECRET;
    try {
      const r = await request(app.getHttpServer())
        .post("/api/whatsapp-webhooks/flow-message")
        .send({ account: "test", jid: "123" });
      expect(r.status).toBe(503);
      expect(r.body.error).toBeTruthy();
    } finally {
      if (original !== undefined)
        process.env.WPP_FLOW_WEBHOOK_SECRET = original;
    }
  });

  it("segredo errado → 401", async () => {
    const original = process.env.WPP_FLOW_WEBHOOK_SECRET;
    process.env.WPP_FLOW_WEBHOOK_SECRET = "segredo-teste-flow";
    try {
      const r = await request(app.getHttpServer())
        .post("/api/whatsapp-webhooks/flow-message")
        .set("x-wpp-flow-secret", "errado")
        .send({ account: "test", jid: "123" });
      expect(r.status).toBe(401);
    } finally {
      if (original !== undefined) {
        process.env.WPP_FLOW_WEBHOOK_SECRET = original;
      } else {
        delete process.env.WPP_FLOW_WEBHOOK_SECRET;
      }
    }
  });

  it("corpo incompleto (sem account) → 400", async () => {
    const original = process.env.WPP_FLOW_WEBHOOK_SECRET;
    process.env.WPP_FLOW_WEBHOOK_SECRET = "segredo-teste-flow";
    try {
      const r = await request(app.getHttpServer())
        .post("/api/whatsapp-webhooks/flow-message")
        .set("x-wpp-flow-secret", "segredo-teste-flow")
        .send({ jid: "123" });
      expect(r.status).toBe(400);
    } finally {
      if (original !== undefined) {
        process.env.WPP_FLOW_WEBHOOK_SECRET = original;
      } else {
        delete process.env.WPP_FLOW_WEBHOOK_SECRET;
      }
    }
  });
});

describe("Nest whatsapp-webhooks/wa-sync — smoke", () => {
  it("sem WPP_SYNC_WEBHOOK_SECRET → 503", async () => {
    const original = process.env.WPP_SYNC_WEBHOOK_SECRET;
    delete process.env.WPP_SYNC_WEBHOOK_SECRET;
    try {
      const r = await request(app.getHttpServer())
        .post("/api/whatsapp-webhooks/wa-sync")
        .send({ account: "test" });
      expect(r.status).toBe(503);
      expect(r.body.error).toBeTruthy();
    } finally {
      if (original !== undefined)
        process.env.WPP_SYNC_WEBHOOK_SECRET = original;
    }
  });

  it("segredo errado → 401", async () => {
    const original = process.env.WPP_SYNC_WEBHOOK_SECRET;
    process.env.WPP_SYNC_WEBHOOK_SECRET = "segredo-teste-sync";
    try {
      const r = await request(app.getHttpServer())
        .post("/api/whatsapp-webhooks/wa-sync")
        .set("x-wpp-sync-secret", "errado")
        .send({ account: "test" });
      expect(r.status).toBe(401);
    } finally {
      if (original !== undefined) {
        process.env.WPP_SYNC_WEBHOOK_SECRET = original;
      } else {
        delete process.env.WPP_SYNC_WEBHOOK_SECRET;
      }
    }
  });

  // Bug-005: o gateway manda lotes de até 300 itens com miniatura em base64;
  // no limite padrão do body-parser (100 kb) o lote voltava 413 para sempre.
  // Sem `account` a rota responde 400 sem gravar nada — o 400 prova que o
  // corpo grande foi lido.
  it("lote grande do gateway (~300 kb) é lido, não recusado com 413", async () => {
    const original = process.env.WPP_SYNC_WEBHOOK_SECRET;
    process.env.WPP_SYNC_WEBHOOK_SECRET = "segredo-teste-sync";
    try {
      const thumbnail = `data:image/jpeg;base64,${"A".repeat(1000)}`;
      const messages = Array.from({ length: 300 }, (_, i) => ({
        id: `m${i}`,
        thumbnail,
      }));
      const r = await request(app.getHttpServer())
        .post("/api/whatsapp-webhooks/wa-sync")
        .set("x-wpp-sync-secret", "segredo-teste-sync")
        .send({ messages });
      expect(r.status).toBe(400);
    } finally {
      if (original !== undefined) {
        process.env.WPP_SYNC_WEBHOOK_SECRET = original;
      } else {
        delete process.env.WPP_SYNC_WEBHOOK_SECRET;
      }
    }
  });

  it("corpo acima do teto (10 mb) continua recusado com 413", async () => {
    const r = await request(app.getHttpServer())
      .post("/api/whatsapp-webhooks/wa-sync")
      .set("content-type", "application/json")
      .send(
        JSON.stringify({ account: "test", pad: "A".repeat(11 * 1024 * 1024) }),
      );
    expect(r.status).toBe(413);
  });

  it("corpo sem account → 400", async () => {
    const original = process.env.WPP_SYNC_WEBHOOK_SECRET;
    process.env.WPP_SYNC_WEBHOOK_SECRET = "segredo-teste-sync";
    try {
      const r = await request(app.getHttpServer())
        .post("/api/whatsapp-webhooks/wa-sync")
        .set("x-wpp-sync-secret", "segredo-teste-sync")
        .send({});
      expect(r.status).toBe(400);
    } finally {
      if (original !== undefined) {
        process.env.WPP_SYNC_WEBHOOK_SECRET = original;
      } else {
        delete process.env.WPP_SYNC_WEBHOOK_SECRET;
      }
    }
  });
});
