/**
 * Chat da conta Telegram no espaço (Feature-010.3). Ler e responder usam a
 * permissão de atendimento; o tenant sai da sessão, nunca do corpo.
 * O stream só repassa `message` e `sync` — o evento `status` carrega o QR.
 */

import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  Query,
  Res,
} from "@nestjs/common";
import type { Response } from "express";
import { TooManyRequestsError } from "@backend/lib/api-errors";
import { rateLimit } from "@backend/lib/rate-limit";
import { assertTelegramAttendance } from "@backend/lib/telegram/account/access";
import { tgEventStream } from "@backend/lib/telegram/account/gateway";
import {
  listTelegramConversations,
  listTelegramMessages,
  sendTelegramText,
  telegramAccountConnected,
} from "@backend/lib/telegram/account/inbox";
import { telegramSendSchema } from "@backend/lib/telegram/account/validation";
import { GatewayError } from "@backend/lib/whatsapp/gateway";

const MINUTO = 60_000;

@Controller("api/painel/canais/telegram")
export class TelegramInboxController {
  @Get(":account/attendance")
  async attendance(@Param("account") account: string) {
    const ctx = await assertTelegramAttendance(account);
    return {
      connected: await telegramAccountConnected(ctx.tenantId, ctx.account),
    };
  }

  @Get(":account/conversations")
  async conversations(@Param("account") account: string) {
    const ctx = await assertTelegramAttendance(account);
    return {
      connected: await telegramAccountConnected(ctx.tenantId, ctx.account),
      conversations: await listTelegramConversations(ctx.tenantId, ctx.account),
    };
  }

  @Get(":account/conversations/:peer/messages")
  async messages(
    @Param("account") account: string,
    @Param("peer") peer: string,
    @Query("cursor") cursor?: string,
  ) {
    const ctx = await assertTelegramAttendance(account);
    return listTelegramMessages(ctx.tenantId, ctx.account, peer, cursor);
  }

  @Post(":account/conversations/:peer/messages")
  @HttpCode(200)
  async send(
    @Param("account") account: string,
    @Param("peer") peer: string,
    @Body() body: unknown,
    @Res({ passthrough: true }) res: Response,
  ) {
    const ctx = await assertTelegramAttendance(account);
    const input = telegramSendSchema.parse(body ?? {});
    const limit = rateLimit(
      `tg-send:${ctx.tenantId}:${ctx.account}:${ctx.user.id}`,
      30,
      MINUTO,
    );
    if (!limit.ok) {
      throw new TooManyRequestsError(
        `Muitos envios. Tente de novo em ${limit.retryAfterSeconds} s.`,
      );
    }
    try {
      const message = await sendTelegramText({
        tenantId: ctx.tenantId,
        space: ctx.account,
        peerId: peer,
        text: input.text,
        idempotencyKey: input.idempotencyKey,
        userId: ctx.user.id,
        userName: ctx.user.name ?? null,
      });
      return { message };
    } catch (error) {
      if (!(error instanceof GatewayError)) throw error;
      const status =
        error.status === 429 || error.status === 409 ? error.status : 502;
      res.status(status);
      return {
        error:
          status === 502
            ? "Não foi possível enviar. Tente de novo em instantes."
            : error.message,
        ...(error.code ? { errorCode: error.code } : {}),
        ...(error.retryAfterSeconds
          ? { retryAfterSeconds: error.retryAfterSeconds }
          : {}),
      };
    }
  }

  /** SSE só de mensagem nova. O QR fica no stream de Configurações. */
  @Get(":account/live")
  async live(
    @Param("account") account: string,
    @Res({ passthrough: false }) res: Response,
  ) {
    let ctx: Awaited<ReturnType<typeof assertTelegramAttendance>>;
    try {
      ctx = await assertTelegramAttendance(account);
    } catch (error) {
      const status =
        error && typeof error === "object" && "status" in error
          ? Number((error as { status: number }).status) || 401
          : 401;
      res.status(status).json({
        error: (error as { message?: string })?.message ?? "Não autorizado",
      });
      return;
    }
    const abort = new AbortController();
    res.on("close", () => abort.abort());
    let upstream: globalThis.Response;
    try {
      upstream = await tgEventStream(ctx.tenantId, ctx.account, abort.signal);
    } catch {
      res.status(502).json({ error: "Gateway indisponível." });
      return;
    }
    if (!upstream.ok || !upstream.body) {
      res.status(502).json({ error: "Gateway indisponível." });
      return;
    }
    res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
    res.setHeader("Cache-Control", "no-cache, no-transform");
    res.setHeader("Connection", "keep-alive");
    res.setHeader("X-Accel-Buffering", "no");
    res.flushHeaders();
    const reader = upstream.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const frames = buffer.split("\n\n");
        buffer = frames.pop() ?? "";
        for (const frame of frames) {
          if (
            frame.includes("event: message") ||
            frame.includes("event: sync")
          ) {
            res.write(`${frame}\n\n`);
          }
        }
      }
    } catch {
      /* o navegador fechou o stream */
    } finally {
      reader.releaseLock();
      if (!res.writableEnded) res.end();
    }
  }
}
