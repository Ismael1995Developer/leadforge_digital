/**
 * NestJS do domínio acessos / Cofre (PR 7.4).
 *
 * Controllers finos sobre `lib/acessos` (+ import/export). Mantém rate-limit,
 * trilha de revelação e regras de exportação do Next. Fase 11: reservas Next removidas — Nest é a única borda HTTP deste prefixo.
 */

import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  Param,
  Patch,
  Post,
  Query,
  Res,
  UploadedFile,
  UseInterceptors,
} from "@nestjs/common";
import { FileInterceptor } from "@nestjs/platform-express";
import type { Response } from "express";
import { z } from "zod";
import {
  BadRequestError,
  ForbiddenError,
  NotFoundError,
} from "@backend/lib/api";
import {
  TooManyRequestsError,
  UnauthorizedError,
} from "@backend/lib/api-errors";
import { getRequestPrincipal } from "@backend/lib/auth/request-principal";
import { decryptSecret } from "@backend/lib/acessos/crypto";
import {
  buildSheet,
  exportFileName,
  generateFilePassword,
} from "@backend/lib/acessos/export";
import { buildWorkbook, encryptToZip } from "@backend/lib/acessos/export-file";
import {
  ACCESS_IMPORT_TEMPLATE,
  ACCESS_IMPORT_TEMPLATE_FILENAME,
  parseAccessImportCsv,
} from "@backend/lib/acessos/import";
import {
  createAccess,
  getAccess,
  getAccessStats,
  importAccesses,
  listAccesses,
  softDeleteAccess,
  updateAccess,
} from "@backend/lib/acessos/repository";
import type { AccessStatus } from "@backend/lib/acessos/types";
import {
  createAccessSchema,
  updateAccessSchema,
} from "@backend/lib/acessos/validation";
import { recordActivity } from "@backend/lib/auditoria/repository";
import { logWarn } from "@backend/lib/observability/logger";
import { prisma } from "@backend/lib/prisma";
import { rateLimit } from "@backend/lib/rate-limit";
import { SPACE_IDS } from "@backend/lib/spaces/config";
import { getActiveSpaceId } from "@backend/lib/spaces/server";
import { getCurrentTenantId } from "@backend/lib/tenant/context";
import { requireTenantAdmin } from "@backend/lib/tenant/ownership";

const RECENT_AUTH_HOURS = 12;

const exportBodySchema = z
  .object({
    space: z.enum(SPACE_IDS as [string, ...string[]]).optional(),
    onlyActive: z.boolean().default(false),
    includeSecrets: z.boolean().default(false),
    confirmSecrets: z.boolean().default(false),
  })
  .strict()
  .refine((v) => !v.includeSecrets || v.confirmSecrets, {
    message: "Exportar com senhas exige confirmação explícita.",
    path: ["confirmSecrets"],
  });

type ArquivoUpload = {
  buffer: Buffer;
  originalname?: string;
};

@Controller("api/painel/acessos")
export class AcessosController {
  private async usuarioAutenticado() {
    const user = await getRequestPrincipal();
    if (!user?.id) throw new UnauthorizedError();
    return user;
  }

  @Get()
  async listar(
    @Query("q") q?: string,
    @Query("status") status?: string,
    @Query("clientId") clientId?: string,
  ) {
    await this.usuarioAutenticado();
    const [accesses, stats] = await Promise.all([
      listAccesses({
        q: q?.trim() || undefined,
        status: (status?.trim() || undefined) as AccessStatus | undefined,
        clientId: clientId?.trim() || undefined,
      }),
      getAccessStats(),
    ]);
    return { accesses, stats };
  }

  @Post()
  async criar(@Body() body: unknown) {
    const user = await this.usuarioAutenticado();
    const parsed = createAccessSchema.parse(body ?? {});
    const access = await createAccess(parsed, user.id);
    return { access };
  }

  @Get("import/template")
  async modeloImportacao(@Res() res: Response) {
    await this.usuarioAutenticado();
    // Envio direto dos bytes: `StreamableFile` falha no `instanceof` quando o
    // Nest 12 (ESM) roda sob `tsx` (CJS) e sai serializado em JSON (Bug-026).
    res
      .set({
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="${ACCESS_IMPORT_TEMPLATE_FILENAME}"`,
      })
      .send(Buffer.from(ACCESS_IMPORT_TEMPLATE, "utf8"));
  }

  @Post("import")
  @UseInterceptors(
    FileInterceptor("file", { limits: { fileSize: 1024 * 1024 } }),
  )
  async importar(@UploadedFile() file: ArquivoUpload | undefined) {
    const user = await this.usuarioAutenticado();
    if (!file?.buffer?.length) {
      throw new BadRequestError("Envie um arquivo CSV exportado pelo Excel.");
    }
    const name = (file.originalname || "").toLowerCase();
    if (name.endsWith(".xlsx")) {
      throw new BadRequestError(
        "Salve a planilha como CSV antes de importar. O modelo baixado ja vem nesse formato.",
      );
    }
    const text = file.buffer.toString("utf8");
    const rows = parseAccessImportCsv(text);
    const validRows = [];
    const errors: string[] = [];
    for (const row of rows) {
      const parsed = createAccessSchema.safeParse(row.data);
      if (parsed.success) {
        validRows.push({ line: row.line, data: parsed.data });
      } else {
        errors.push(
          `Linha ${row.line}: ${parsed.error.issues
            .map((issue) => issue.message)
            .join(", ")}`,
        );
      }
    }
    if (validRows.length === 0) {
      throw new BadRequestError(
        errors[0] ?? "Nenhum acesso valido encontrado na planilha.",
      );
    }
    const result = await importAccesses(validRows, user.id);
    return {
      result: {
        ...result,
        skipped: errors.length,
        errors,
      },
    };
  }

  @Post("exportar")
  @Header("Cache-Control", "no-store, no-cache, must-revalidate, private")
  @Header("Pragma", "no-cache")
  async exportar(@Body() body: unknown) {
    try {
      const access = await requireTenantAdmin();
      const parsed = exportBodySchema.parse(body ?? {});
      const { space, onlyActive, includeSecrets } = parsed;

      const limite = rateLimit(
        `vault-export:${access.user.id}`,
        5,
        60 * 60 * 1000,
      );
      if (!limite.ok) {
        throw new TooManyRequestsError(
          "Muitas exportações seguidas. Tente novamente mais tarde.",
        );
      }

      const quem = await prisma.user.findUnique({
        where: { id: access.user.id },
        select: { lastLoginAt: true, twoFactorEnabled: true, name: true },
      });
      const limiteAuth = Date.now() - RECENT_AUTH_HOURS * 3600 * 1000;
      if (!quem?.lastLoginAt || quem.lastLoginAt.getTime() < limiteAuth) {
        throw new ForbiddenError(
          "Por segurança, entre de novo no sistema antes de exportar o cofre.",
        );
      }

      const registros = await prisma.clientAccess.findMany({
        where: {
          tenantId: access.tenantId,
          ...(space ? { space } : {}),
          deletedAt: null,
          ...(onlyActive ? { status: "ACTIVE" } : {}),
        },
        select: {
          platform: true,
          identifier: true,
          url: true,
          status: true,
          notes: true,
          space: true,
          ...(includeSecrets ? { secretEnc: true } : {}),
          client: { select: { companyName: true } },
        },
        orderBy: [{ space: "asc" }, { platform: "asc" }],
      });

      const linhas = registros.map((r) => ({
        platform: r.platform,
        clientName: r.client?.companyName ?? null,
        identifier: r.identifier,
        url: r.url,
        status: r.status,
        notes: r.notes,
        password:
          includeSecrets && "secretEnc" in r && r.secretEnc
            ? decryptSecret(r.secretEnc)
            : null,
      }));

      const nome = exportFileName(space ?? "todos");
      const planilha = buildWorkbook(
        buildSheet(linhas, { includeSecrets }),
        "Cofre",
      );
      const filePassword = generateFilePassword();
      const zip = await encryptToZip({
        content: planilha,
        entryName: `${nome}.xlsx`,
        password: filePassword,
      });

      await recordActivity({
        tenantId: access.tenantId,
        userId: access.user.id,
        actorName: quem.name,
        space: space ?? null,
        type: "VAULT_EXPORTED",
        module: "acessos",
        entity: "ClientAccess",
        changes: [
          { field: "registros", from: null, to: linhas.length },
          { field: "comSenhas", from: null, to: includeSecrets },
          { field: "somenteAtivos", from: null, to: onlyActive },
          { field: "escopo", from: null, to: space ?? "todos os espaços" },
          { field: "mfaAtivo", from: null, to: quem.twoFactorEnabled },
          { field: "tenantAlvoExplicito", from: null, to: access.crossTenant },
        ],
      });

      return {
        fileName: `${nome}.zip`,
        fileBase64: zip.toString("base64"),
        filePassword,
        count: linhas.length,
        includeSecrets,
      };
    } catch (error) {
      await logWarn({
        scope: "acessos",
        action: "vault-export",
        message: "Falha ao gerar a exportação do cofre.",
        error,
      });
      throw error;
    }
  }

  @Get(":id")
  @Header("Cache-Control", "no-store, no-cache, must-revalidate, private")
  async obter(@Param("id") id: string) {
    const user = await this.usuarioAutenticado();
    const limite = rateLimit(`vault-reveal:${user.id}`, 40, 10 * 60 * 1000);
    if (!limite.ok) {
      throw new TooManyRequestsError(
        "Muitas consultas seguidas ao cofre. Aguarde alguns minutos.",
      );
    }
    const access = await getAccess(id);
    if (!access) throw new NotFoundError("Acesso não encontrado");
    if (access.password) {
      const [tenantId, space] = await Promise.all([
        getCurrentTenantId(),
        getActiveSpaceId(),
      ]);
      await recordActivity({
        tenantId,
        userId: user.id,
        actorName: user.name,
        space,
        type: "VAULT_SECRET_REVEALED",
        module: "acessos",
        entity: "ClientAccess",
        entityId: id,
        changes: [{ field: "plataforma", from: null, to: access.platform }],
      });
    }
    return { access };
  }

  @Patch(":id")
  async atualizar(@Param("id") id: string, @Body() body: unknown) {
    await this.usuarioAutenticado();
    const parsed = updateAccessSchema.parse(body ?? {});
    const access = await updateAccess(id, parsed);
    return { access };
  }

  @Delete(":id")
  async apagar(@Param("id") id: string) {
    await this.usuarioAutenticado();
    await softDeleteAccess(id);
    return { ok: true };
  }
}
