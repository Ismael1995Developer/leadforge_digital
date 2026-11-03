import Fastify, { type FastifyReply } from "fastify";
import { env } from "./env";
import { logger } from "./logger";
import { SessionManager } from "./session-manager";
import { sendFailure } from "./send-errors";
import { createTelegramManager } from "./telegram/manager";
import { registerTelegramRoutes } from "./telegram/routes";
import type { SessionConfig, SessionEvent, WaMessageSender } from "./types";

const app = Fastify({
  logger: false,
  trustProxy: true,
  bodyLimit: 64 * 1024 * 1024, // uploads de mídia (até ~64MB)
});
const manager = new SessionManager();
// Conta do Telegram via QR (Feature-010). Desligada sem TELEGRAM_*/TG_*; nesse
// caso o GramJS nem é carregado.
const telegram = createTelegramManager();

// Corpo binário (upload de mídia) → Buffer cru.
app.addContentTypeParser(
  "application/octet-stream",
  { parseAs: "buffer" },
  (_req, body, done) => done(null, body),
);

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

/** Responde a falha de um envio (pausa da conta = 423 com código próprio). */
function replySendFailure(reply: FastifyReply, err: unknown) {
  const { status, body } = sendFailure(err);
  return reply.code(status).send(body);
}

/** Decodifica um header enviado pelo Next (percent-encoded, para unicode). */
function decodeHeader(v: string | string[] | undefined): string | undefined {
  const s = Array.isArray(v) ? v[0] : v;
  if (!s) return undefined;
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

app.get("/health", async () => ({ ok: true, uptime: process.uptime() }));

app.get("/sessions", async () => ({ sessions: manager.states() }));

app.post<{ Params: { id: string } }>("/sessions/:id/start", async (req, reply) => {
  if (!ensureAllowed(req.params.id, reply)) return;
  const session = manager.get(req.params.id);
  try {
    return { state: await session.start() };
  } catch (err) {
    const state = session.state();
    return reply.code(409).send({
      error: state.error?.message ?? (err as Error).message,
      errorCode: state.error?.code,
      retryable: state.error?.retryable ?? true,
      state,
    });
  }
});

/**
 * Reset explícito: apaga as credenciais SÓ desta sessão e sobe um socket novo,
 * respondendo quando houver QR, conexão ou erro (nunca fica pendurado). É o
 * caminho de saída de um erro definitivo, como o 405 antes do QR.
 */
app.post<{ Params: { id: string } }>("/sessions/:id/reset", async (req, reply) => {
  if (!ensureAllowed(req.params.id, reply)) return;
  const session = manager.get(req.params.id);
  try {
    const state = await session.reset();
    if (state.status === "error") {
      return reply.code(409).send({
        error: state.error?.message ?? "Falha ao resetar a sessão.",
        errorCode: state.error?.code,
        retryable: state.error?.retryable ?? true,
        state,
      });
    }
    return { state };
  } catch (err) {
    const state = session.state();
    return reply.code(409).send({
      error: state.error?.message ?? (err as Error).message,
      errorCode: state.error?.code,
      retryable: state.error?.retryable ?? true,
      state,
    });
  }
});

app.post<{ Params: { id: string } }>("/sessions/:id/logout", async (req, reply) => {
  if (!ensureAllowed(req.params.id, reply)) return;
  await manager.get(req.params.id).logout();
  return { ok: true };
});

// Redispara o envio do snapshot local (conversas/contatos/mensagens) pro
// webhook de sync, sem exigir uma reconexão completa — útil pra fechar uma
// lacuna de sincronização sem derrubar a sessão ao vivo (o CD do gateway é
// manual justamente porque recriar o container derruba sessões conectadas).
app.post<{ Params: { id: string } }>("/sessions/:id/sync/resync", async (req, reply) => {
  if (!ensureAllowed(req.params.id, reply)) return;
  manager.get(req.params.id).resync();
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

app.post<{ Params: { id: string }; Body: { jid?: string } }>(
  "/sessions/:id/chats/mark-unread",
  async (req, reply) => {
    if (!ensureAllowed(req.params.id, reply)) return;
    const { jid } = req.body ?? {};
    if (!jid) return reply.code(400).send({ error: "jid obrigatório" });
    const chat = manager.get(req.params.id).markChatUnread(jid);
    if (!chat) return reply.code(404).send({ error: "conversa não encontrada" });
    return { chat };
  },
);

app.put<{
  Params: { id: string };
  Body: { jid?: string; muted?: boolean; pinned?: boolean; archived?: boolean };
}>("/sessions/:id/chats/flags", async (req, reply) => {
  if (!ensureAllowed(req.params.id, reply)) return;
  const { jid, muted, pinned, archived } = req.body ?? {};
  if (!jid) return reply.code(400).send({ error: "jid obrigatório" });
  const patch: { muted?: boolean; pinned?: boolean; archived?: boolean } = {};
  if (typeof muted === "boolean") patch.muted = muted;
  if (typeof pinned === "boolean") patch.pinned = pinned;
  if (typeof archived === "boolean") patch.archived = archived;
  const chat = manager.get(req.params.id).setChatFlags(jid, patch);
  if (!chat) return reply.code(404).send({ error: "conversa não encontrada" });
  return { chat };
});

app.put<{ Params: { id: string }; Body: { jid?: string; name?: string } }>(
  "/sessions/:id/chats/name",
  async (req, reply) => {
    if (!ensureAllowed(req.params.id, reply)) return;
    const { jid, name } = req.body ?? {};
    if (!jid || name === undefined) {
      return reply.code(400).send({ error: "jid e name obrigatórios" });
    }
    const chat = manager.get(req.params.id).setCustomName(jid, name);
    if (!chat) return reply.code(404).send({ error: "conversa não encontrada" });
    return { chat };
  },
);

app.post<{ Params: { id: string }; Body: { jid?: string } }>(
  "/sessions/:id/chats/delete",
  async (req, reply) => {
    if (!ensureAllowed(req.params.id, reply)) return;
    const { jid } = req.body ?? {};
    if (!jid) return reply.code(400).send({ error: "jid obrigatório" });
    manager.get(req.params.id).deleteChat(jid);
    return { ok: true };
  },
);

app.post<{
  Params: { id: string };
  Body: { jid?: string; presence?: "composing" | "paused" };
}>("/sessions/:id/presence", async (req, reply) => {
  if (!ensureAllowed(req.params.id, reply)) return;
  const { jid, presence } = req.body ?? {};
  if (!jid || !presence) {
    return reply.code(400).send({ error: "jid e presence obrigatórios" });
  }
  await manager.get(req.params.id).sendPresence(jid, presence);
  return { ok: true };
});

app.post<{
  Params: { id: string };
  Body: {
    jid?: string;
    text?: string;
    quotedId?: string;
    sender?: WaMessageSender;
  };
}>("/sessions/:id/send", async (req, reply) => {
  if (!ensureAllowed(req.params.id, reply)) return;
  const { jid, text, quotedId, sender } = req.body ?? {};
  if (!jid || !text) return reply.code(400).send({ error: "jid e text obrigatórios" });
  try {
    return {
      message: await manager.get(req.params.id).send(jid, text, quotedId, sender),
    };
  } catch (err) {
    return replySendFailure(reply, err);
  }
});

app.post<{
  Params: { id: string };
  Body: { jid?: string; mid?: string; toJid?: string };
}>("/sessions/:id/forward", async (req, reply) => {
  if (!ensureAllowed(req.params.id, reply)) return;
  const { mid, toJid } = req.body ?? {};
  if (!mid || !toJid) {
    return reply.code(400).send({ error: "mid e toJid obrigatórios" });
  }
  try {
    const message = await manager.get(req.params.id).forwardMessage(mid, toJid);
    return { message };
  } catch (err) {
    return replySendFailure(reply, err);
  }
});

app.post<{
  Params: { id: string };
  Body: { jid?: string; mid?: string; mode?: "me" | "everyone" };
}>("/sessions/:id/delete-message", async (req, reply) => {
  if (!ensureAllowed(req.params.id, reply)) return;
  const { jid, mid, mode } = req.body ?? {};
  if (!jid || !mid || (mode !== "me" && mode !== "everyone")) {
    return reply
      .code(400)
      .send({ error: "jid, mid e mode ('me'|'everyone') obrigatórios" });
  }
  try {
    const message = await manager.get(req.params.id).deleteMessage(jid, mid, mode);
    return { message };
  } catch (err) {
    return replySendFailure(reply, err);
  }
});

app.post<{
  Params: { id: string };
  Body: { jid?: string; mid?: string; emoji?: string };
}>("/sessions/:id/react", async (req, reply) => {
  if (!ensureAllowed(req.params.id, reply)) return;
  const { jid, mid, emoji } = req.body ?? {};
  if (!jid || !mid || emoji === undefined) {
    return reply.code(400).send({ error: "jid, mid e emoji obrigatórios" });
  }
  try {
    const message = await manager.get(req.params.id).react(jid, mid, emoji);
    return { message };
  } catch (err) {
    return replySendFailure(reply, err);
  }
});

app.get<{ Params: { id: string }; Querystring: { jid?: string } }>(
  "/sessions/:id/avatar",
  async (req, reply) => {
    if (!ensureAllowed(req.params.id, reply)) return;
    const jid = req.query.jid;
    if (!jid) return reply.code(400).send({ error: "jid obrigatório" });
    const url = await manager.get(req.params.id).getAvatarUrl(jid);
    return { url };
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
    notify?: boolean;
    sendPaused?: boolean;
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
  if (typeof body.notify === "boolean") patch.notify = body.notify;
  if (typeof body.sendPaused === "boolean") {
    patch.sendPaused = body.sendPaused;
    logger.warn(
      { session: req.params.id, sendPaused: body.sendPaused },
      body.sendPaused ? "envio pausado nesta conta" : "envio retomado nesta conta",
    );
  }
  return { config: manager.get(req.params.id).setConfig(patch) };
});

// Baixa a mídia de uma mensagem sob demanda (stream direto do WhatsApp).
app.get<{ Params: { id: string }; Querystring: { mid?: string } }>(
  "/sessions/:id/media",
  async (req, reply) => {
    if (!ensureAllowed(req.params.id, reply)) return;
    const mid = req.query.mid;
    if (!mid) return reply.code(400).send({ error: "mid obrigatório" });
    const media = await manager.get(req.params.id).downloadMedia(mid);
    if (!media) return reply.code(404).send({ error: "mídia indisponível" });
    reply.header("Content-Type", media.mimetype);
    reply.header("Cache-Control", "private, max-age=3600");
    if (media.fileName) {
      reply.header(
        "Content-Disposition",
        `inline; filename*=UTF-8''${encodeURIComponent(media.fileName)}`,
      );
    }
    return reply.send(media.buffer);
  },
);

// Envia um arquivo. Corpo = bytes; metadados nos headers x-wa-*.
app.post<{ Params: { id: string } }>(
  "/sessions/:id/send-media",
  async (req, reply) => {
    if (!ensureAllowed(req.params.id, reply)) return;
    const buffer = req.body as Buffer;
    if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
      return reply.code(400).send({ error: "arquivo vazio" });
    }
    const jid = decodeHeader(req.headers["x-wa-jid"]);
    if (!jid) return reply.code(400).send({ error: "jid obrigatório" });
    const mimetype =
      decodeHeader(req.headers["x-wa-mime"]) || "application/octet-stream";
    const fileName = decodeHeader(req.headers["x-wa-filename"]);
    const caption = decodeHeader(req.headers["x-wa-caption"]);
    const quotedId = decodeHeader(req.headers["x-wa-quoted-id"]);
    try {
      const message = await manager
        .get(req.params.id)
        .sendMedia(jid, { buffer, mimetype, fileName, caption, quotedId });
      return { message };
    } catch (err) {
      return replySendFailure(reply, err);
    }
  },
);

// Envia uma nota de voz. Corpo = bytes crus (webm/mp4); metadados no header x-wa-jid.
app.post<{ Params: { id: string } }>(
  "/sessions/:id/send-voice",
  async (req, reply) => {
    if (!ensureAllowed(req.params.id, reply)) return;
    const buffer = req.body as Buffer;
    if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
      return reply.code(400).send({ error: "áudio vazio" });
    }
    const jid = decodeHeader(req.headers["x-wa-jid"]);
    if (!jid) return reply.code(400).send({ error: "jid obrigatório" });
    const quotedId = decodeHeader(req.headers["x-wa-quoted-id"]);
    try {
      const message = await manager
        .get(req.params.id)
        .sendVoice(jid, buffer, quotedId);
      return { message };
    } catch (err) {
      return replySendFailure(reply, err);
    }
  },
);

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

registerTelegramRoutes(app, telegram);

async function main(): Promise<void> {
  await manager.resume();
  // Em segundo plano: o Telegram nunca atrasa nem derruba a subida do WhatsApp.
  void telegram.resume();
  await app.listen({ port: env.port, host: "0.0.0.0" });
  logger.info(
    { port: env.port, sessions: env.allowedSessions },
    "wpp-gateway no ar",
  );
  // O painel lê conversas e histórico do Postgres, alimentado por este
  // webhook. Sem ele configurado nada aparece lá — e antes isso acontecia em
  // silêncio absoluto, parecendo bug do painel.
  if (!env.syncWebhookUrl || !env.syncWebhookSecret) {
    logger.warn(
      "WPP_SYNC_WEBHOOK_URL/WPP_SYNC_WEBHOOK_SECRET ausentes — sincronização com o Postgres DESLIGADA; o painel não vai mostrar conversas nem histórico",
    );
  }
}

for (const signal of ["SIGTERM", "SIGINT"] as const) {
  process.on(signal, () => {
    logger.info({ signal }, "encerrando wpp-gateway");
    // Cancela timers de reconexão e solta os sockets antes de sair — senão um
    // retry agendado disparava no meio do desligamento.
    manager.shutdown();
    telegram.shutdown();
    void app.close().finally(() => process.exit(0));
  });
}

main().catch((err) => {
  logger.error({ err }, "falha ao subir o gateway");
  process.exit(1);
});
