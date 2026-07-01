import Fastify, { type FastifyReply } from "fastify";
import { env } from "./env";
import { logger } from "./logger";
import { SessionManager } from "./session-manager";
import type { SessionConfig, SessionEvent } from "./types";

const app = Fastify({ logger: false, trustProxy: true });
const manager = new SessionManager();

// --- Auth: todas as rotas exigem o token, exceto o healthcheck. ---
app.addHook("onRequest", async (req, reply) => {
  if (req.raw.url?.startsWith("/health")) return;
  const token = req.headers["x-gateway-token"];
  if (!token || token !== env.token) {
    await reply.code(401).send({ error: "unauthorized" });
  }
});

/** Rejeita ids fora de WPP_ALLOWED_SESSIONS. Retorna false se já respondeu. */
function ensureAllowed(id: string, reply: FastifyReply): boolean {
  if (!manager.isAllowed(id)) {
    void reply.code(404).send({ error: "unknown session" });
    return false;
  }
  return true;
}

app.get("/health", async () => ({ ok: true, uptime: process.uptime() }));

app.get("/sessions", async () => ({ sessions: manager.states() }));

app.post<{ Params: { id: string } }>("/sessions/:id/start", async (req, reply) => {
  if (!ensureAllowed(req.params.id, reply)) return;
  return { state: await manager.get(req.params.id).start() };
});

app.post<{ Params: { id: string } }>("/sessions/:id/logout", async (req, reply) => {
  if (!ensureAllowed(req.params.id, reply)) return;
  await manager.get(req.params.id).logout();
  return { ok: true };
});

app.get<{ Params: { id: string } }>("/sessions/:id/status", async (req, reply) => {
  if (!ensureAllowed(req.params.id, reply)) return;
  return { state: manager.get(req.params.id).state() };
});

app.get<{ Params: { id: string } }>("/sessions/:id/chats", async (req, reply) => {
  if (!ensureAllowed(req.params.id, reply)) return;
  return { chats: manager.get(req.params.id).getStore().getChats() };
});

app.get<{ Params: { id: string }; Querystring: { jid?: string; limit?: string } }>(
  "/sessions/:id/messages",
  async (req, reply) => {
    if (!ensureAllowed(req.params.id, reply)) return;
    const { jid, limit } = req.query;
    if (!jid) return reply.code(400).send({ error: "jid obrigatório" });
    const messages = manager
      .get(req.params.id)
      .getStore()
      .getMessages(jid, limit ? Number(limit) : 50);
    return { messages };
  },
);

app.post<{ Params: { id: string }; Body: { jid?: string } }>(
  "/sessions/:id/read",
  async (req, reply) => {
    if (!ensureAllowed(req.params.id, reply)) return;
    const { jid } = req.body ?? {};
    if (!jid) return reply.code(400).send({ error: "jid obrigatório" });
    manager.get(req.params.id).markRead(jid);
    return { ok: true };
  },
);

app.post<{ Params: { id: string }; Body: { jid?: string; text?: string } }>(
  "/sessions/:id/send",
  async (req, reply) => {
    if (!ensureAllowed(req.params.id, reply)) return;
    const { jid, text } = req.body ?? {};
    if (!jid || !text) return reply.code(400).send({ error: "jid e text obrigatórios" });
    try {
      return { message: await manager.get(req.params.id).send(jid, text) };
    } catch (err) {
      return reply.code(409).send({ error: (err as Error).message });
    }
  },
);

app.get<{ Params: { id: string } }>(
  "/sessions/:id/contacts",
  async (req, reply) => {
    if (!ensureAllowed(req.params.id, reply)) return;
    return { contacts: manager.get(req.params.id).getStore().getContacts() };
  },
);

app.get<{ Params: { id: string }; Querystring: { number?: string } }>(
  "/sessions/:id/check",
  async (req, reply) => {
    if (!ensureAllowed(req.params.id, reply)) return;
    const number = req.query.number;
    if (!number) return reply.code(400).send({ error: "number obrigatório" });
    try {
      return await manager.get(req.params.id).checkNumber(number);
    } catch (err) {
      return reply.code(409).send({ error: (err as Error).message });
    }
  },
);

app.get<{ Params: { id: string } }>(
  "/sessions/:id/config",
  async (req, reply) => {
    if (!ensureAllowed(req.params.id, reply)) return;
    return { config: manager.get(req.params.id).getConfig() };
  },
);

app.put<{
  Params: { id: string };
  Body: {
    displayName?: string | null;
    autoReply?: boolean;
    autoReplyText?: string | null;
  };
}>("/sessions/:id/config", async (req, reply) => {
  if (!ensureAllowed(req.params.id, reply)) return;
  const body = req.body ?? {};
  const patch: Partial<SessionConfig> = {};
  if ("displayName" in body) {
    patch.displayName = body.displayName?.trim() || undefined;
  }
  if (typeof body.autoReply === "boolean") patch.autoReply = body.autoReply;
  if ("autoReplyText" in body) {
    patch.autoReplyText = body.autoReplyText?.trim() || undefined;
  }
  return { config: manager.get(req.params.id).setConfig(patch) };
});

// --- SSE: stream de eventos da sessão (qr | status | message | chat). ---
app.get<{ Params: { id: string } }>("/sessions/:id/events", async (req, reply) => {
  if (!ensureAllowed(req.params.id, reply)) return;
  const session = manager.get(req.params.id);

  reply.hijack();
  const raw = reply.raw;
  raw.writeHead(200, {
    "Content-Type": "text/event-stream",
    "Cache-Control": "no-cache, no-transform",
    Connection: "keep-alive",
    "X-Accel-Buffering": "no",
  });

  const send = (event: SessionEvent) => {
    raw.write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`);
  };

  // Estado inicial imediato. NÃO inicia a sessão aqui: o stream é passivo (só
  // espelha o estado). Sessões já pareadas voltam via manager.resume() no boot;
  // conectar uma conta nova é sempre explícito (POST /sessions/:id/start).
  send({ type: "status", state: session.state() });

  const onEvent = (event: SessionEvent) => send(event);
  session.emitter.on("event", onEvent);
  const ping = setInterval(() => raw.write(`: ping\n\n`), 25000);

  req.raw.on("close", () => {
    clearInterval(ping);
    session.emitter.off("event", onEvent);
  });
});

async function main(): Promise<void> {
  await manager.resume();
  await app.listen({ port: env.port, host: "0.0.0.0" });
  logger.info(
    { port: env.port, sessions: env.allowedSessions },
    "wpp-gateway no ar",
  );
}

for (const signal of ["SIGTERM", "SIGINT"] as const) {
  process.on(signal, () => {
    logger.info({ signal }, "encerrando wpp-gateway");
    void app.close().finally(() => process.exit(0));
  });
}

main().catch((err) => {
  logger.error({ err }, "falha ao subir o gateway");
  process.exit(1);
});
