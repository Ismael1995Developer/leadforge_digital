/**
 * NestJS do domínio WhatsApp — rotas de conta/account (fase 9).
 *
 * Controller fino sobre `lib/whatsapp/*`. Cobre todas as 30 rotas sob
 * `/api/painel/whatsapp/:account/...`.
 *
 * Prefixo: `api/painel/whatsapp/:account`.
 * Registrado DEPOIS de `WhatsappMetaController` para que `accounts`,
 * `departments`, `flows`, `quick-replies` (caminhos estáticos) sejam
 * resolvidos antes do `:account` dinâmico.
 *
 * Rotas com sub-caminhos estáticos (`chats/delete`, `inbox/notes`,
 * `sync/resync`, etc.) são registradas como literais explícitos para que
 * o Express não tente interpretar `delete` como `:id`.
 *
 * ── Casos especiais ────────────────────────────────────────────────────
 * • SSE stream (GET stream): usa `@Res({ passthrough: false })` e envia
 *   os bytes do upstream diretamente, configurando headers SSE manualmente.
 * • Multipart send-media / send-voice: `FileInterceptor` (multer) recebe
 *   o arquivo em memória, repassa os bytes ao gateway via `gwSendMedia`/
 *   `gwSendVoice`.
 * • GET media: proxy binário com pipe no response — repassa content-type e
 *   content-disposition do gateway. `StreamableFile` saía como JSON (Bug-026).
 */

import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Put,
  Query,
  Res,
  UploadedFile,
  UseInterceptors,
} from "@nestjs/common";
import { FileInterceptor } from "@nestjs/platform-express";
import type { Response } from "express";
import { Readable } from "stream";
import { BadRequestError } from "@backend/lib/api-errors";
import { getWhatsAppProvider } from "@backend/lib/channels/registry";
import {
  gwJson,
  gwRaw,
  gwSendMedia,
  gwSendVoice,
  gwStream,
} from "@backend/lib/whatsapp/gateway";
import {
  getInboxDetails,
  updateInboxConversation,
  addInboxNote,
  updateInboxNote,
  softDeleteInboxNote,
  getInboxSettings,
  updateInboxSettings,
} from "@backend/lib/whatsapp/inbox/repository";
import { getInboxMetrics } from "@backend/lib/whatsapp/inbox/metrics";
import {
  enrichChatsWithInbox,
  findChatJidsByInboxFilters,
} from "@backend/lib/whatsapp/inbox/repository";
import {
  listChats,
  listContacts,
  listMessages,
} from "@backend/lib/whatsapp/sync/repository";
import type {
  SessionState,
  WaAccountConfig,
  WaChat,
  WaInboxSettings,
  WaInboxStatus,
  WaMessage,
} from "@backend/lib/whatsapp/types";
import {
  contaAutenticada,
  respostaGatewayError,
  type ArquivoUpload,
} from "./whatsapp.http";

const VALID_STATUSES: WaInboxStatus[] = [
  "novo",
  "aguardando",
  "em_atendimento",
  "pendente",
  "encerrado",
];

const MAX_MESSAGE_LIMIT = 500;

@Controller("api/painel/whatsapp/:account")
export class WhatsappAccountController {
  // ── avatar ────────────────────────────────────────────────────────────

  @Get("avatar")
  async avatar(@Param("account") account: string, @Query("jid") jid: string) {
    const ctx = await contaAutenticada(account);
    return gwJson<{ url: string | null }>(
      `/sessions/${ctx.account}/avatar?jid=${encodeURIComponent(jid ?? "")}`,
    );
  }

  // ── chats ─────────────────────────────────────────────────────────────

  @Get("chats")
  async listarChats(
    @Param("account") account: string,
    @Query("status") statusParam?: string,
    @Query("department") department?: string,
    @Query("assigneeId") assigneeId?: string,
    @Query("tag") tag?: string,
    @Query("unread") unread?: string,
    @Query("q") q?: string,
    @Query("before") beforeParam?: string,
    @Query("since") sinceParam?: string,
    @Query("limit") limitParam?: string,
  ) {
    const ctx = await contaAutenticada(account);
    const status =
      statusParam && VALID_STATUSES.includes(statusParam as WaInboxStatus)
        ? (statusParam as WaInboxStatus)
        : undefined;

    const chatJidIn = await findChatJidsByInboxFilters(ctx.account, {
      status,
      department: department?.trim() || undefined,
      assigneeId: assigneeId?.trim() || undefined,
      tag: tag?.trim() || undefined,
    });

    const page = await listChats(ctx.account, {
      q: q?.trim() || undefined,
      unreadOnly: unread === "1",
      chatJidIn: chatJidIn ?? undefined,
      before: Number(beforeParam) || undefined,
      since: Number(sinceParam) || undefined,
      limit: Number(limitParam) || undefined,
    });

    return {
      chats: await enrichChatsWithInbox(ctx.account, page.chats),
      nextCursor: page.nextCursor,
    };
  }

  @Post("chats/delete")
  @HttpCode(200)
  async apagarChat(
    @Param("account") account: string,
    @Body() body: { jid?: string },
  ) {
    const ctx = await contaAutenticada(account);
    return gwJson<{ ok: boolean }>(`/sessions/${ctx.account}/chats/delete`, {
      method: "POST",
      body: JSON.stringify({ jid: body.jid }),
    });
  }

  @Put("chats/flags")
  async flagsChat(
    @Param("account") account: string,
    @Body()
    body: {
      jid?: string;
      muted?: boolean;
      pinned?: boolean;
      archived?: boolean;
    },
  ) {
    const ctx = await contaAutenticada(account);
    return gwJson<{ chat: WaChat }>(`/sessions/${ctx.account}/chats/flags`, {
      method: "PUT",
      body: JSON.stringify({
        jid: body.jid,
        muted: body.muted,
        pinned: body.pinned,
        archived: body.archived,
      }),
    });
  }

  @Post("chats/mark-unread")
  @HttpCode(200)
  async marcarNaoLida(
    @Param("account") account: string,
    @Body() body: { jid?: string },
  ) {
    const ctx = await contaAutenticada(account);
    return gwJson<{ chat: WaChat }>(
      `/sessions/${ctx.account}/chats/mark-unread`,
      {
        method: "POST",
        body: JSON.stringify({ jid: body.jid }),
      },
    );
  }

  @Put("chats/name")
  async nomeChat(
    @Param("account") account: string,
    @Body() body: { jid?: string; name?: string },
  ) {
    const ctx = await contaAutenticada(account);
    return gwJson<{ chat: WaChat }>(`/sessions/${ctx.account}/chats/name`, {
      method: "PUT",
      body: JSON.stringify({ jid: body.jid, name: body.name ?? "" }),
    });
  }

  // ── check ─────────────────────────────────────────────────────────────

  @Get("check")
  async validarNumero(
    @Param("account") account: string,
    @Query("number") number: string,
  ) {
    const ctx = await contaAutenticada(account);
    return gwJson<{ exists: boolean; jid?: string }>(
      `/sessions/${ctx.account}/check?number=${encodeURIComponent(number ?? "")}`,
    );
  }

  // ── config ────────────────────────────────────────────────────────────

  @Get("config")
  async lerConfig(@Param("account") account: string) {
    const ctx = await contaAutenticada(account);
    return gwJson<{ config: WaAccountConfig }>(
      `/sessions/${ctx.account}/config`,
    );
  }

  @Put("config")
  async salvarConfig(
    @Param("account") account: string,
    @Body() body: Partial<WaAccountConfig>,
  ) {
    const ctx = await contaAutenticada(account, { admin: true });
    return gwJson<{ config: WaAccountConfig }>(
      `/sessions/${ctx.account}/config`,
      {
        method: "PUT",
        body: JSON.stringify({
          displayName: body.displayName,
          autoReply: body.autoReply,
          autoReplyText: body.autoReplyText,
          notify: body.notify,
          sendPaused:
            typeof body.sendPaused === "boolean" ? body.sendPaused : undefined,
        }),
      },
    );
  }

  // ── connect ───────────────────────────────────────────────────────────

  @Post("connect")
  @HttpCode(200)
  async conectar(@Param("account") account: string) {
    const ctx = await contaAutenticada(account, { admin: true });
    return gwJson<{ state: SessionState }>(`/sessions/${ctx.account}/start`, {
      method: "POST",
    });
  }

  // ── contacts ──────────────────────────────────────────────────────────

  @Get("contacts")
  async listarContatos(@Param("account") account: string) {
    const ctx = await contaAutenticada(account);
    return { contacts: await listContacts(ctx.account) };
  }

  // ── delete-message ────────────────────────────────────────────────────

  @Post("delete-message")
  @HttpCode(200)
  async apagarMensagem(
    @Param("account") account: string,
    @Body() body: { jid?: string; mid?: string; mode?: "me" | "everyone" },
  ) {
    const ctx = await contaAutenticada(account);
    return gwJson<{ message: WaMessage }>(
      `/sessions/${ctx.account}/delete-message`,
      {
        method: "POST",
        body: JSON.stringify({ jid: body.jid, mid: body.mid, mode: body.mode }),
      },
    );
  }

  // ── forward ───────────────────────────────────────────────────────────

  @Post("forward")
  @HttpCode(200)
  async encaminhar(
    @Param("account") account: string,
    @Body() body: { mid?: string; toJid?: string },
  ) {
    const ctx = await contaAutenticada(account);
    return gwJson<{ message: WaMessage }>(`/sessions/${ctx.account}/forward`, {
      method: "POST",
      body: JSON.stringify({ mid: body.mid, toJid: body.toJid }),
    });
  }

  // ── inbox ─────────────────────────────────────────────────────────────

  @Get("inbox")
  async lerInbox(@Param("account") account: string, @Query("jid") jid: string) {
    const ctx = await contaAutenticada(account);
    if (!jid?.trim()) throw new BadRequestError("jid obrigatorio.");
    return getInboxDetails(ctx.account, jid.trim());
  }

  @Patch("inbox")
  async atualizarInbox(
    @Param("account") account: string,
    @Query("jid") jid: string,
    @Body()
    body: {
      status?: unknown;
      department?: unknown;
      assigneeId?: string | null;
      tagNames?: unknown;
    },
  ) {
    const ctx = await contaAutenticada(account);
    if (!jid?.trim()) throw new BadRequestError("jid obrigatorio.");
    return {
      conversation: await updateInboxConversation(
        ctx.account,
        jid.trim(),
        body,
        ctx.user,
      ),
    };
  }

  // ── inbox/metrics ─────────────────────────────────────────────────────

  @Get("inbox/metrics")
  async metricas(
    @Param("account") account: string,
    @Query("from") fromParam?: string,
    @Query("to") toParam?: string,
    @Query("page") pageParam?: string,
    @Query("pageSize") pageSizeParam?: string,
  ) {
    const ctx = await contaAutenticada(account);
    const parseDate = (v?: string) => {
      if (!v) return undefined;
      const d = new Date(v);
      return Number.isNaN(d.getTime()) ? undefined : d;
    };
    return {
      metrics: await getInboxMetrics({
        space: ctx.account,
        from: parseDate(fromParam),
        to: parseDate(toParam),
        page: Number(pageParam) || 1,
        pageSize: Number(pageSizeParam) || 8,
      }),
    };
  }

  // ── inbox/notes ───────────────────────────────────────────────────────

  @Post("inbox/notes")
  @HttpCode(200)
  async criarNota(
    @Param("account") account: string,
    @Query("jid") jid: string,
    @Body() body: { text?: string },
  ) {
    const ctx = await contaAutenticada(account);
    if (!jid?.trim()) throw new BadRequestError("jid obrigatorio.");
    return {
      note: await addInboxNote(
        ctx.account,
        jid.trim(),
        body.text ?? "",
        ctx.user,
      ),
    };
  }

  @Patch("inbox/notes/:noteId")
  async editarNota(
    @Param("account") account: string,
    @Param("noteId") noteId: string,
    @Query("jid") jid: string,
    @Body() body: { text?: string },
  ) {
    const ctx = await contaAutenticada(account);
    if (!jid?.trim()) throw new BadRequestError("jid obrigatorio.");
    return {
      note: await updateInboxNote(
        ctx.account,
        jid.trim(),
        noteId,
        body.text ?? "",
        ctx.user,
      ),
    };
  }

  @Delete("inbox/notes/:noteId")
  async excluirNota(
    @Param("account") account: string,
    @Param("noteId") noteId: string,
    @Query("jid") jid: string,
  ) {
    const ctx = await contaAutenticada(account);
    if (!jid?.trim()) throw new BadRequestError("jid obrigatorio.");
    await softDeleteInboxNote(ctx.account, jid.trim(), noteId, ctx.user);
    return { ok: true };
  }

  // ── inbox/settings ────────────────────────────────────────────────────

  @Get("inbox/settings")
  async lerInboxSettings(@Param("account") account: string) {
    const ctx = await contaAutenticada(account);
    return { settings: await getInboxSettings(ctx.account) };
  }

  @Put("inbox/settings")
  async salvarInboxSettings(
    @Param("account") account: string,
    @Body() body: Partial<WaInboxSettings>,
  ) {
    const ctx = await contaAutenticada(account, { admin: true });
    return { settings: await updateInboxSettings(ctx.account, body) };
  }

  // ── logout ────────────────────────────────────────────────────────────

  @Post("logout")
  @HttpCode(200)
  async sair(@Param("account") account: string) {
    const ctx = await contaAutenticada(account, { admin: true });
    return gwJson<{ ok: boolean }>(`/sessions/${ctx.account}/logout`, {
      method: "POST",
    });
  }

  // ── media (binary proxy) ──────────────────────────────────────────────

  /**
   * Proxy binário de mídia: repassa os bytes do gateway ao browser com os
   * headers de content-type e content-disposition originais. O stream vai
   * direto na resposta — sem buffer completo e sem `StreamableFile`
   * (Bug-026: sob `tsx` o Nest serializava o arquivo como JSON).
   *
   * Se o gateway devolver um `ReadableStream` (web stream), o Express
   * precisa de um Node.js `Readable`. `Readable.fromWeb` existe desde o
   * Node 18.
   */
  @Get("media")
  async media(
    @Param("account") account: string,
    @Query("mid") mid: string,
    @Res() res: Response,
  ) {
    const ctx = await contaAutenticada(account);
    if (!mid) throw new BadRequestError("mid obrigatório");

    let upstream: globalThis.Response;
    try {
      upstream = await gwRaw(
        `/sessions/${ctx.account}/media?mid=${encodeURIComponent(mid)}`,
      );
    } catch {
      res.status(502).json({ error: "Gateway indisponível." });
      return;
    }
    if (!upstream.ok || !upstream.body) {
      res.status(upstream.status || 502).json({ error: "Mídia indisponível." });
      return;
    }

    const ct = upstream.headers.get("content-type");
    if (ct) res.setHeader("Content-Type", ct);
    const cd = upstream.headers.get("content-disposition");
    if (cd) res.setHeader("Content-Disposition", cd);
    res.setHeader("Cache-Control", "private, max-age=3600");

    const nodeStream = Readable.fromWeb(
      upstream.body as import("stream/web").ReadableStream,
    );
    nodeStream.on("error", () => {
      if (!res.headersSent) {
        res.status(502).json({ error: "Mídia indisponível." });
      } else {
        res.destroy();
      }
    });
    nodeStream.pipe(res);
  }

  // ── messages ──────────────────────────────────────────────────────────

  @Get("messages")
  async listarMensagens(
    @Param("account") account: string,
    @Query("jid") jid: string,
    @Query("limit") limitParam?: string,
    @Query("before") beforeParam?: string,
  ) {
    const ctx = await contaAutenticada(account);
    const limit = Math.min(Number(limitParam ?? "50") || 50, MAX_MESSAGE_LIMIT);
    const before = Number(beforeParam) || undefined;
    return {
      messages: await listMessages(ctx.account, jid ?? "", limit, before),
    };
  }

  // ── presence ──────────────────────────────────────────────────────────

  @Post("presence")
  @HttpCode(200)
  async presenca(
    @Param("account") account: string,
    @Body() body: { jid?: string; presence?: "composing" | "paused" },
  ) {
    const ctx = await contaAutenticada(account);
    return gwJson<{ ok: boolean }>(`/sessions/${ctx.account}/presence`, {
      method: "POST",
      body: JSON.stringify({ jid: body.jid, presence: body.presence }),
    });
  }

  // ── react ─────────────────────────────────────────────────────────────

  @Post("react")
  @HttpCode(200)
  async reagir(
    @Param("account") account: string,
    @Body() body: { jid?: string; mid?: string; emoji?: string },
  ) {
    const ctx = await contaAutenticada(account);
    return gwJson<{ message: WaMessage }>(`/sessions/${ctx.account}/react`, {
      method: "POST",
      body: JSON.stringify({
        jid: body.jid,
        mid: body.mid,
        emoji: body.emoji ?? "",
      }),
    });
  }

  // ── read ──────────────────────────────────────────────────────────────

  @Post("read")
  @HttpCode(200)
  async marcarLida(
    @Param("account") account: string,
    @Body() body: { jid?: string },
  ) {
    const ctx = await contaAutenticada(account);
    return gwJson<{ ok: boolean }>(`/sessions/${ctx.account}/read`, {
      method: "POST",
      body: JSON.stringify({ jid: body.jid }),
    });
  }

  // ── reset ─────────────────────────────────────────────────────────────

  @Post("reset")
  @HttpCode(200)
  async resetar(@Param("account") account: string) {
    const ctx = await contaAutenticada(account, { admin: true });
    return gwJson<{ state: SessionState }>(`/sessions/${ctx.account}/reset`, {
      method: "POST",
    });
  }

  // ── send ──────────────────────────────────────────────────────────────

  @Post("send")
  @HttpCode(200)
  async enviarTexto(
    @Param("account") account: string,
    @Body() body: { jid?: string; text?: string; quotedId?: string },
    @Res({ passthrough: true }) res: Response,
  ) {
    const ctx = await contaAutenticada(account);
    try {
      const provider = await getWhatsAppProvider(
        ctx.account,
        ctx.user.tenantId,
      );
      const message = await provider.sendText({
        recipientId: body.jid ?? "",
        text: body.text ?? "",
        quotedMessageId: body.quotedId,
        sender: {
          userId: ctx.user.id,
          userName: ctx.user.name ?? undefined,
          type: "agent",
        },
      });
      return { message };
    } catch (error) {
      const gwErr = respostaGatewayError(error);
      if (gwErr) {
        res.status(gwErr.status);
        return gwErr.body;
      }
      throw error;
    }
  }

  // ── send-media (multipart) ────────────────────────────────────────────

  @Post("send-media")
  @HttpCode(200)
  @UseInterceptors(
    FileInterceptor("file", { limits: { fileSize: 25 * 1024 * 1024 } }),
  )
  async enviarMidia(
    @Param("account") account: string,
    @UploadedFile() file: ArquivoUpload | undefined,
    @Body() body: { jid?: string; caption?: string; quotedId?: string },
    @Res({ passthrough: true }) res: Response,
  ) {
    const ctx = await contaAutenticada(account);
    if (!file?.buffer?.length || !body.jid) {
      throw new BadRequestError("arquivo e jid obrigatórios");
    }
    try {
      const data = await gwSendMedia(ctx.account, Buffer.from(file.buffer), {
        jid: body.jid,
        mimetype: file.mimetype || "application/octet-stream",
        fileName: file.originalname || "arquivo",
        caption: body.caption || undefined,
        quotedId: body.quotedId || undefined,
      });
      return data;
    } catch (error) {
      const gwErr = respostaGatewayError(error);
      if (gwErr) {
        res.status(gwErr.status);
        return gwErr.body;
      }
      throw error;
    }
  }

  // ── send-voice (multipart) ────────────────────────────────────────────

  @Post("send-voice")
  @HttpCode(200)
  @UseInterceptors(
    FileInterceptor("file", { limits: { fileSize: 15 * 1024 * 1024 } }),
  )
  async enviarVoz(
    @Param("account") account: string,
    @UploadedFile() file: ArquivoUpload | undefined,
    @Body() body: { jid?: string; quotedId?: string },
    @Res({ passthrough: true }) res: Response,
  ) {
    const ctx = await contaAutenticada(account);
    if (!file?.buffer?.length || !body.jid) {
      throw new BadRequestError("áudio e jid obrigatórios");
    }
    try {
      const data = await gwSendVoice(
        ctx.account,
        Buffer.from(file.buffer),
        body.jid,
        body.quotedId || undefined,
      );
      return data;
    } catch (error) {
      const gwErr = respostaGatewayError(error);
      if (gwErr) {
        res.status(gwErr.status);
        return gwErr.body;
      }
      throw error;
    }
  }

  // ── status ────────────────────────────────────────────────────────────

  @Get("status")
  async lerStatus(@Param("account") account: string) {
    const ctx = await contaAutenticada(account);
    return gwJson<{ state: SessionState }>(`/sessions/${ctx.account}/status`);
  }

  // ── stream (SSE proxy) ────────────────────────────────────────────────

  /**
   * Proxy SSE do gateway para o browser. O NestJS não tem suporte nativo a
   * SSE de proxy (o `@Sse()` gera eventos, não faz pipe de um upstream).
   *
   * Abordagem: `@Res({ passthrough: false })` para tomar controle total da
   * resposta, configurar os headers SSE e fazer pipe do upstream. O abort
   * do request é propagado ao gateway via `req.signal` (Express 5+) ou
   * `res.on('close')`.
   *
   * NOTA: `passthrough: false` significa que o retorno do método é ignorado
   * pelo NestJS — toda a resposta é gerenciada manualmente.
   */
  @Get("stream")
  async stream(
    @Param("account") account: string,
    @Res({ passthrough: false }) res: Response,
  ) {
    let sessionId: string;
    try {
      const ctx = await contaAutenticada(account);
      sessionId = ctx.account;
    } catch (error) {
      if (error && typeof error === "object" && "status" in error) {
        const status = (error as { status: number }).status ?? 401;
        const message =
          (error as { message?: string }).message ?? "Não autorizado";
        res.status(status).json({ error: message });
      } else {
        res.status(401).json({ error: "Não autorizado" });
      }
      return;
    }

    const abortController = new AbortController();
    res.on("close", () => abortController.abort());

    let upstream: globalThis.Response;
    try {
      upstream = await gwStream(
        `/sessions/${sessionId}/events`,
        abortController.signal,
      );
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

    const nodeStream = Readable.fromWeb(
      upstream.body as import("stream/web").ReadableStream,
    );
    nodeStream.pipe(res);
    nodeStream.on("error", () => {
      if (!res.writableEnded) res.end();
    });
  }

  // ── sync/resync ───────────────────────────────────────────────────────

  @Post("sync/resync")
  @HttpCode(200)
  async resync(@Param("account") account: string) {
    const ctx = await contaAutenticada(account, { admin: true });
    return gwJson<{ ok: boolean }>(`/sessions/${ctx.account}/sync/resync`, {
      method: "POST",
    });
  }
}
