import type { FastifyInstance, FastifyReply } from "fastify";
import {
  NotWaitingPasswordError,
  TenantMismatchError,
  type TelegramAccount,
} from "./account";
import { TgClientError } from "./client-port";
import type { TelegramManager } from "./manager";
import type { TgEvent } from "./types";

/**
 * Rotas internas da conta do Telegram (`/telegram/sessions/...`). O token do
 * gateway já é exigido pelo hook global de `server.ts`. Toda rota recebe o
 * tenant do app (Nest) e só enxerga a conta desse tenant: conta de outro
 * tenant responde 404, como se não existisse.
 */

const tenant = {
  type: "string",
  minLength: 1,
  maxLength: 64,
  pattern: "^[A-Za-z0-9_-]+$",
} as const;

const tenantQuery = {
  type: "object",
  required: ["tenant"],
  properties: { tenant },
} as const;

const tenantBody = {
  type: "object",
  required: ["tenantId"],
  additionalProperties: false,
  properties: { tenantId: tenant },
} as const;

const sendBody = {
  type: "object",
  required: ["tenantId", "peerId", "text"],
  additionalProperties: false,
  properties: {
    tenantId: tenant,
    peerId: { type: "string", pattern: "^[0-9]{1,20}$" },
    text: { type: "string", minLength: 1, maxLength: 4096 },
  },
} as const;

const passwordBody = {
  type: "object",
  required: ["tenantId", "password"],
  additionalProperties: false,
  properties: {
    tenantId: tenant,
    password: { type: "string", minLength: 1, maxLength: 256 },
  },
} as const;

type IdParams = { Params: { id: string } };

export function registerTelegramRoutes(
  app: FastifyInstance,
  telegram: TelegramManager,
): void {
  /** Conta do pedido, ou responde 503/404 e devolve `null`. */
  function account(
    id: string,
    tenantId: string,
    reply: FastifyReply,
  ): TelegramAccount | null {
    if (!telegram.enabled) {
      void reply.code(503).send({
        error: "Integração com o Telegram desligada no gateway.",
        errorCode: "TELEGRAM_DISABLED",
      });
      return null;
    }
    if (!telegram.isAllowed(id) || !telegram.get(id).canAccess(tenantId)) {
      void reply.code(404).send({ error: "unknown session" });
      return null;
    }
    return telegram.get(id);
  }

  function requestError(reply: FastifyReply, err: unknown) {
    if (err instanceof TenantMismatchError) {
      return reply.code(404).send({ error: "unknown session" });
    }
    if (err instanceof NotWaitingPasswordError) {
      return reply.code(409).send({
        error: err.message,
        errorCode: "TG_NOT_WAITING_PASSWORD",
      });
    }
    if (err instanceof TgClientError && err.code === "FLOOD_WAIT") {
      return reply.code(429).send({
        error: "O Telegram pediu para esperar antes de enviar.",
        errorCode: "FLOOD_WAIT",
        ...(err.retryAfterSeconds
          ? { retryAfterSeconds: err.retryAfterSeconds }
          : {}),
      });
    }
    return reply.code(500).send({ error: "Falha no módulo Telegram." });
  }

  app.get<{ Querystring: { tenant: string } }>(
    "/telegram/sessions",
    { schema: { querystring: tenantQuery } },
    async (req) => ({
      enabled: telegram.enabled,
      sessions: telegram.states(req.query.tenant),
    }),
  );

  app.get<IdParams & { Querystring: { tenant: string } }>(
    "/telegram/sessions/:id/status",
    { schema: { querystring: tenantQuery } },
    async (req, reply) => {
      const acc = account(req.params.id, req.query.tenant, reply);
      if (!acc) return;
      return { state: acc.state() };
    },
  );

  app.post<IdParams & { Body: { tenantId: string } }>(
    "/telegram/sessions/:id/start",
    { schema: { body: tenantBody } },
    async (req, reply) => {
      const acc = account(req.params.id, req.body.tenantId, reply);
      if (!acc) return;
      try {
        return { state: await acc.start(req.body.tenantId) };
      } catch (err) {
        return requestError(reply, err);
      }
    },
  );

  app.post<IdParams & { Body: { tenantId: string; password: string } }>(
    "/telegram/sessions/:id/password",
    { schema: { body: passwordBody } },
    async (req, reply) => {
      const acc = account(req.params.id, req.body.tenantId, reply);
      if (!acc) return;
      try {
        return {
          state: await acc.submitPassword(req.body.tenantId, req.body.password),
        };
      } catch (err) {
        return requestError(reply, err);
      }
    },
  );

  app.post<IdParams & { Body: { tenantId: string } }>(
    "/telegram/sessions/:id/logout",
    { schema: { body: tenantBody } },
    async (req, reply) => {
      const acc = account(req.params.id, req.body.tenantId, reply);
      if (!acc) return;
      try {
        return { ok: true, ...(await acc.logout(req.body.tenantId)) };
      } catch (err) {
        return requestError(reply, err);
      }
    },
  );

  app.post<
    IdParams & { Body: { tenantId: string; peerId: string; text: string } }
  >(
    "/telegram/sessions/:id/send",
    { schema: { body: sendBody } },
    async (req, reply) => {
      const acc = account(req.params.id, req.body.tenantId, reply);
      if (!acc) return;
      if (acc.state().status !== "connected") {
        return reply.code(409).send({
          error: "Conta do Telegram desconectada.",
          errorCode: "TG_NOT_CONNECTED",
        });
      }
      try {
        const sent = await acc.sendPrivateText(
          req.body.tenantId,
          req.body.peerId,
          req.body.text,
        );
        return { message: { id: sent.id, sentAt: sent.sentAt } };
      } catch (err) {
        if (err instanceof TgClientError && err.code === "NETWORK") {
          return reply.code(502).send({
            error: "Não foi possível enviar. Tente de novo em instantes.",
            errorCode: "NETWORK",
          });
        }
        return requestError(reply, err);
      }
    },
  );

  // SSE passivo, como o do WhatsApp: só espelha o estado, nunca inicia login.
  app.get<IdParams & { Querystring: { tenant: string } }>(
    "/telegram/sessions/:id/events",
    { schema: { querystring: tenantQuery } },
    async (req, reply) => {
      const acc = account(req.params.id, req.query.tenant, reply);
      if (!acc) return;

      reply.hijack();
      const raw = reply.raw;
      raw.writeHead(200, {
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-cache, no-transform",
        Connection: "keep-alive",
        "X-Accel-Buffering": "no",
      });
      const tenantId = req.query.tenant;
      let ping: NodeJS.Timeout | undefined;
      const stop = () => {
        clearInterval(ping);
        acc.emitter.off("event", send);
      };
      const send = (event: TgEvent) => {
        // A conta passou a outro tenant com o stream aberto: corta, não vaza.
        if (!acc.canAccess(tenantId)) {
          stop();
          raw.end();
          return;
        }
        raw.write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`);
      };
      send({ type: "status", state: acc.state() });
      acc.emitter.on("event", send);
      ping = setInterval(() => raw.write(`: ping\n\n`), 25000);
      req.raw.on("close", stop);
    },
  );
}
