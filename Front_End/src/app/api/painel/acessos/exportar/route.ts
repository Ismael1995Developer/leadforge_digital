/**
 * POST /api/painel/acessos/exportar — exportação cifrada do Cofre.
 *
 * Quem pode: dono da conta ou Administrador Master (`requireTenantAdmin`),
 * com autenticação recente. Master administrando outro tenant precisa ter
 * escolhido o alvo explicitamente — o contexto vem do guard, nunca do corpo.
 *
 * O arquivo sai como ZIP com AES-256 e a senha dele é sorteada AGORA,
 * devolvida uma única vez nesta resposta. Ela não é gravada em lugar nenhum:
 * nem no banco, nem em log, nem na trilha de auditoria. Perdeu, exporta de
 * novo — guardar seria pior.
 *
 * A resposta é JSON com o arquivo em base64, e não um download direto, por um
 * motivo: a senha precisa chegar junto SEM viajar em header ou URL, que são
 * os lugares que proxy e log costumam registrar.
 */

import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { handleApiError, ForbiddenError } from "@backend/lib/api";
import { prisma } from "@backend/lib/prisma";
import { rateLimit } from "@backend/lib/rate-limit";
import { requireTenantAdmin } from "@backend/lib/tenant/ownership";
import { recordActivity } from "@backend/lib/auditoria/repository";
import { logWarn } from "@backend/lib/observability/logger";
import { decryptSecret } from "@backend/lib/acessos/crypto";
import {
  buildSheet,
  exportFileName,
  generateFilePassword,
} from "@backend/lib/acessos/export";
import { buildWorkbook, encryptToZip } from "@backend/lib/acessos/export-file";
import { SPACE_IDS } from "@backend/lib/spaces/config";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Janela em que o login ainda conta como "recente" para exportar segredo. */
const RECENT_AUTH_HOURS = 12;

const bodySchema = z
  .object({
    /** Espaço específico, ou todos os autorizados quando ausente. */
    space: z.enum(SPACE_IDS as [string, ...string[]]).optional(),
    /** `true` = só registros ativos; `false` = todos. */
    onlyActive: z.boolean().default(false),
    /** Inclui a coluna Senha. Exige a confirmação extra abaixo. */
    includeSecrets: z.boolean().default(false),
    /** Confirmação consciente da exportação com senhas. */
    confirmSecrets: z.boolean().default(false),
  })
  .strict()
  .refine((v) => !v.includeSecrets || v.confirmSecrets, {
    message: "Exportar com senhas exige confirmação explícita.",
    path: ["confirmSecrets"],
  });

export async function POST(req: NextRequest) {
  try {
    const access = await requireTenantAdmin();
    const parsed = bodySchema.safeParse(await req.json().catch(() => ({})));
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message ?? "Dados inválidos." },
        { status: 400 },
      );
    }
    const { space, onlyActive, includeSecrets } = parsed.data;

    // Exportar o cofre inteiro é ação rara: um punhado por hora por pessoa
    // basta para o uso legítimo e corta exfiltração em massa.
    const limite = rateLimit(
      `vault-export:${access.user.id}`,
      5,
      60 * 60 * 1000,
    );
    if (!limite.ok) {
      return NextResponse.json(
        { error: "Muitas exportações seguidas. Tente novamente mais tarde." },
        { status: 429, headers: { "Cache-Control": "no-store" } },
      );
    }

    // Autenticação recente: quem está exportando segredo precisa ter entrado
    // há pouco. Sessão antiga esquecida aberta não exporta o cofre.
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
        // Só é lido quando a exportação pede senha — e nunca sai daqui cru.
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

    // Trilha: quem, onde, quantos, que tipo — JAMAIS a senha do arquivo nem
    // qualquer senha do cofre.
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

    return NextResponse.json(
      {
        fileName: `${nome}.zip`,
        fileBase64: zip.toString("base64"),
        /** Mostrada UMA vez na tela. Não é gravada em lugar nenhum. */
        filePassword,
        count: linhas.length,
        includeSecrets,
      },
      {
        headers: {
          // Resposta com segredo nunca pode ficar em cache de navegador,
          // proxy ou histórico.
          "Cache-Control": "no-store, no-cache, must-revalidate, private",
          Pragma: "no-cache",
        },
      },
    );
  } catch (error) {
    // Falha de geração não pode vazar conteúdo na mensagem: só o fato.
    await logWarn({
      scope: "acessos",
      action: "vault-export",
      message: "Falha ao gerar a exportação do cofre.",
      error,
    });
    return handleApiError(error);
  }
}
