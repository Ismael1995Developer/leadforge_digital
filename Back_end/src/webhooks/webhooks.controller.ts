/**
 * NestJS dos webhooks genéricos (Fase 9).
 *
 * Controllers finos sobre `lib/integracoes/ingest` (n8n) e
 * `lib/telegram/webhook` (Telegram). Fase 11: reservas Next removidas — Nest
 * é a única borda HTTP deste prefixo.
 *
 * Todas públicas — quem chama é o serviço externo, não um usuário logado.
 * Guard: segredo compartilhado (header) verificado no handler.
 */

import { Body, Controller, Headers, HttpCode, Post, Req } from "@nestjs/common";
import type { Request as ExpressRequest } from "express";
import {
  BadRequestError,
  ServiceUnavailableError,
  UnauthorizedError,
} from "@backend/lib/api-errors";
import { handleN8nIngest } from "@backend/lib/integracoes/ingest";
import { logError, logWarn } from "@backend/lib/observability/logger";
import { NotFoundError } from "@backend/lib/api-errors";
import { IngestScopeError } from "@backend/lib/channels/ingest";
import { normalizeBotUsername } from "@backend/lib/telegram/config";
import {
  handleTelegramAccountSync,
  requireTelegramAccountSyncSecret,
  TG_SYNC_HEADER,
} from "@backend/lib/telegram/account-sync";
import {
  handleTelegramUpdate,
  requireTelegramWebhookSecret,
  TELEGRAM_MAX_BODY_BYTES,
  TELEGRAM_SECRET_HEADER,
} from "@backend/lib/telegram/webhook";
import { Public } from "../platform/auth.guard";
import { secretMatches } from "@backend/lib/security/timing-safe";

@Public()
@Controller("api/webhooks")
export class WebhooksController {
  // ── POST /api/webhooks/n8n ──────────────────────────────────────────────

  @Post("n8n")
  @HttpCode(200)
  async n8n(@Body() body: unknown, @Headers("x-n8n-secret") provided?: string) {
    const secret = process.env.N8N_INGEST_SECRET;
    if (!secret) {
      throw new ServiceUnavailableError(
        "Ingestão desativada: N8N_INGEST_SECRET não configurado.",
      );
    }
    if (!secretMatches(provided, secret)) {
      throw new UnauthorizedError("Não autorizado.");
    }

    if (!body || typeof body !== "object") {
      throw new BadRequestError("Corpo JSON inválido.");
    }

    const result = await handleN8nIngest(body);
    return { ok: true, result };
  }

  // ── POST /api/webhooks/telegram-account ─────────────────────────────────
  // Gateway → Nest. Segredo próprio, diferente do bot de avisos.

  @Post("telegram-account")
  @HttpCode(200)
  async telegramAccount(@Req() req: ExpressRequest, @Body() body: unknown) {
    requireTelegramAccountSyncSecret(req.get(TG_SYNC_HEADER));
    try {
      return await handleTelegramAccountSync(body);
    } catch (error) {
      if (error instanceof IngestScopeError) {
        throw new NotFoundError("Conta do Telegram não encontrada.");
      }
      await logError({
        scope: "telegram",
        action: "account-sync",
        message: "Falha técnica ao gravar mensagens da conta Telegram.",
      });
      throw error;
    }
  }

  // ── POST /api/webhooks/telegram ─────────────────────────────────────────

  @Post("telegram")
  @HttpCode(200)
  async telegram(@Req() req: ExpressRequest, @Body() body: unknown) {
    // Guard: segredo do webhook, o mesmo da lib (tempo constante e formato
    // aceito pelo `setWebhook`) — Bug-011: aqui havia uma cópia com `!==`.
    const provided = req.get(TELEGRAM_SECRET_HEADER);
    const headers: Record<string, string> = provided
      ? { [TELEGRAM_SECRET_HEADER]: provided }
      : {};
    requireTelegramWebhookSecret(new Request("http://nest.local", { headers }));

    // O Express já parseou o body (json middleware). Precisamos checar o
    // tamanho só pelo content-length (o body já está em memória).
    const declared = Number(req.get("content-length"));
    if (Number.isFinite(declared) && declared > TELEGRAM_MAX_BODY_BYTES) {
      await logWarn({
        scope: "telegram",
        action: "webhook",
        message: "Update do Telegram acima do limite de tamanho; ignorado.",
      });
      return { ok: true };
    }

    if (!body || typeof body !== "object") {
      return { ok: true };
    }

    try {
      await handleTelegramUpdate(body, {
        botUsername: normalizeBotUsername(process.env.TELEGRAM_BOT_USERNAME),
      });
      return { ok: true };
    } catch (error) {
      await logError({
        scope: "telegram",
        action: "webhook",
        message: "Falha técnica ao processar update do Telegram.",
        error,
      });
      throw error;
    }
  }
}
