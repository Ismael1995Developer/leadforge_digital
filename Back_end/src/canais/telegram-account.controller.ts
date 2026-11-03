/**
 * Conta do Telegram via QR (Feature-010.1): listar, conectar, senha de duas
 * etapas, desconectar e o stream de estado. Borda fina sobre
 * `lib/telegram/account/*`; quem fala MTProto é o gateway.
 *
 * Tudo só dono do tenant (ou Master): é o gate de Configurações
 * (`requireTenantAdmin`), mais restrito que o "admin" do WhatsApp. O tenant
 * vem do mesmo guard e vai em toda chamada ao gateway, que esconde (404) a
 * conta de outro tenant. Permissão de atendimento (ler/responder) chega na
 * 010.3, com a regra de espaço do WhatsApp.
 *
 * Prefixo: `api/painel/canais/telegram` (desviado para o Nest em
 * `Back_end/infra/nest-api-prefixos.txt`).
 */

import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  Res,
} from "@nestjs/common";
import type { Response } from "express";
import { Readable } from "stream";
import { NotFoundError, TooManyRequestsError } from "@backend/lib/api-errors";
import type { AuthUser } from "@backend/lib/auth-guard";
import { recordActivity } from "@backend/lib/auditoria/repository";
import { rateLimit } from "@backend/lib/rate-limit";
import { isSpaceId } from "@backend/lib/spaces/config";
import {
  tgConnect,
  tgEventStream,
  tgListAccounts,
  tgLogout,
  tgStatus,
  tgSubmitPassword,
} from "@backend/lib/telegram/account/gateway";
import { telegramPasswordSchema } from "@backend/lib/telegram/account/validation";
import { requireTenantAdmin } from "@backend/lib/tenant/ownership";
import { GatewayError } from "@backend/lib/whatsapp/gateway";

interface TelegramContext {
  user: AuthUser;
  tenantId: string;
  account: string;
}

/** Dono/Master + espaço válido; o tenant é o do guard. Conta inexistente é 404. */
async function contaTelegram(account: string): Promise<TelegramContext> {
  const { user, tenantId } = await requireTenantAdmin();
  if (!isSpaceId(account)) {
    throw new NotFoundError("Conta do Telegram não encontrada.");
  }
  return { user, tenantId, account };
}

function limitar(key: string, max: number, windowMs: number): void {
  const result = rateLimit(key, max, windowMs);
  if (!result.ok) {
    throw new TooManyRequestsError(
      `Muitas tentativas. Tente de novo em ${result.retryAfterSeconds} s.`,
    );
  }
}

/**
 * Repassa o status e o `errorCode` do gateway (503 desligado, 404 conta de
 * outro tenant, 409 fora de hora). O resto vai para o filtro global.
 */
async function viaGateway<T>(res: Response, run: () => Promise<T>) {
  try {
    return await run();
  } catch (error) {
    if (!(error instanceof GatewayError)) throw error;
    res.status(error.status);
    if (error.status === 404) {
      return { error: "Conta do Telegram não encontrada." };
    }
    // O cliente HTTP é o do WhatsApp; a mensagem de rede dele cita o WhatsApp.
    if (error.status === 502) {
      return { error: "Gateway indisponível. Tente de novo em instantes." };
    }
    return {
      error: error.message,
      ...(error.code ? { errorCode: error.code } : {}),
    };
  }
}

const MINUTO = 60_000;

@Controller("api/painel/canais/telegram")
export class TelegramAccountController {
  @Get()
  async listar(@Res({ passthrough: true }) res: Response) {
    const { tenantId } = await requireTenantAdmin();
    return viaGateway(res, () => tgListAccounts(tenantId));
  }

  @Get(":account/status")
  async status(
    @Param("account") account: string,
    @Res({ passthrough: true }) res: Response,
  ) {
    const ctx = await contaTelegram(account);
    return viaGateway(res, () => tgStatus(ctx.tenantId, ctx.account));
  }

  @Post(":account/connect")
  @HttpCode(200)
  async conectar(
    @Param("account") account: string,
    @Res({ passthrough: true }) res: Response,
  ) {
    const ctx = await contaTelegram(account);
    limitar(`tg-connect:${ctx.tenantId}:${ctx.account}`, 10, 10 * MINUTO);
    const result = await viaGateway(res, () =>
      tgConnect(ctx.tenantId, ctx.account),
    );
    await recordActivity({
      tenantId: ctx.tenantId,
      userId: ctx.user.id,
      actorName: ctx.user.name ?? null,
      space: ctx.account,
      type: "CHANNEL_CONNECT_STARTED",
      module: "configuracoes",
      entity: "TelegramAccount",
      entityId: ctx.account,
      result: res.statusCode < 400 ? "OK" : "ERROR",
    });
    return result;
  }

  @Post(":account/password")
  @HttpCode(200)
  async senha(
    @Param("account") account: string,
    @Body() body: unknown,
    @Res({ passthrough: true }) res: Response,
  ) {
    const ctx = await contaTelegram(account);
    // Antes de validar: tentativa de adivinhar a senha conta mesmo malformada.
    limitar(`tg-password:${ctx.tenantId}:${ctx.account}`, 5, 15 * MINUTO);
    const { password } = telegramPasswordSchema.parse(body ?? {});
    return viaGateway(res, () =>
      tgSubmitPassword(ctx.tenantId, ctx.account, password),
    );
  }

  @Post(":account/logout")
  @HttpCode(200)
  async desconectar(
    @Param("account") account: string,
    @Res({ passthrough: true }) res: Response,
  ) {
    const ctx = await contaTelegram(account);
    const result = await viaGateway(res, () =>
      tgLogout(ctx.tenantId, ctx.account),
    );
    if (res.statusCode < 400 && "revoked" in result) {
      await recordActivity({
        tenantId: ctx.tenantId,
        userId: ctx.user.id,
        actorName: ctx.user.name ?? null,
        space: ctx.account,
        type: "CHANNEL_DISCONNECTED",
        module: "configuracoes",
        entity: "TelegramAccount",
        entityId: ctx.account,
        changes: [
          { field: "revogadaNoTelegram", from: null, to: result.revoked },
        ],
      });
    }
    return result;
  }

  /** Proxy SSE do estado da conta (mesmo desenho do stream do WhatsApp). */
  @Get(":account/stream")
  async stream(
    @Param("account") account: string,
    @Res({ passthrough: false }) res: Response,
  ) {
    let ctx: TelegramContext;
    try {
      ctx = await contaTelegram(account);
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
      const status =
        upstream.status === 404 || upstream.status === 503
          ? upstream.status
          : 502;
      res.status(status).json({
        error:
          status === 404
            ? "Conta do Telegram não encontrada."
            : status === 503
              ? "Integração com o Telegram desligada no gateway."
              : "Gateway indisponível.",
      });
      return;
    }

    res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
    res.setHeader("Cache-Control", "no-cache, no-transform");
    res.setHeader("Connection", "keep-alive");
    res.setHeader("X-Accel-Buffering", "no");
    res.flushHeaders();

    const nodeStream = Readable.fromWeb(
      upstream.body as import("stream/web").ReadableStream,
    );
    nodeStream.pipe(res);
    nodeStream.on("error", () => {
      if (!res.writableEnded) res.end();
    });
  }
}
