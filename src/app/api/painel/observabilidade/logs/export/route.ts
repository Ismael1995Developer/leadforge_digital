/**
 * Exportação de logs técnicos (Fase 7.6) — exclusiva de Administrador
 * Master. Dois modos, mesma resposta NDJSON:
 *
 * - `source=file` (default): reaproveita `exportLogs()` (Fase 7.4B) — lê o
 *   sink JSONL em disco. Aceita só `from`/`to`/`level`/`scope`, nada de
 *   filename/path (o nome do arquivo é sempre montado internamente a partir
 *   de datas validadas — path traversal não é filtrado, é impossível).
 * - `source=db`: exportação PEQUENA baseada em `TechnicalLogEvent` já
 *   persistido (WARN/ERROR/CRITICAL) — reaproveita o mesmo `buildWhere` da
 *   listagem (`repository.ts`), então aceita os mesmos filtros de lá
 *   (`action`/`requestId`/`message` além de `from`/`to`/`level`/`scope`).
 *   Limite fixo de linhas — acima disso, erro controlado (refine filtros).
 *
 * Nunca expõe `/app/logs`/`LOG_DIR` diretamente — o conteúdo sempre passa
 * por `exportLogs`/`exportTechnicalLogsFromDb`, nunca por um path estático.
 */

import { NextRequest, NextResponse } from "next/server";
import { requireMasterAdmin } from "@backend/lib/auth-guard";
import { handleApiError } from "@backend/lib/api";
import { exportLogs } from "@backend/lib/observability/exportLogs";
import { exportTechnicalLogsFromDb } from "@backend/lib/observability/repository";
import type { LogLevel } from "@backend/lib/observability/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function asAttachment(result: {
  content: string;
  filename: string;
  contentType: string;
}): NextResponse {
  return new NextResponse(result.content, {
    status: 200,
    headers: {
      "Content-Type": result.contentType,
      "Content-Disposition": `attachment; filename="${result.filename}"`,
    },
  });
}

export async function GET(req: NextRequest) {
  try {
    await requireMasterAdmin();

    const params = req.nextUrl.searchParams;
    const from = params.get("from") ?? "";
    const to = params.get("to") ?? "";
    const level = (params.get("level") ?? undefined) as LogLevel | undefined;
    const scope = params.get("scope") ?? undefined;

    if (params.get("source") === "db") {
      const result = await exportTechnicalLogsFromDb({
        from: from || undefined,
        to: to || undefined,
        level,
        scope,
        action: params.get("action") ?? undefined,
        requestId: params.get("requestId") ?? undefined,
        message: params.get("message") ?? undefined,
      });
      return asAttachment(result);
    }

    const result = await exportLogs({ from, to, level, scope });
    return asAttachment(result);
  } catch (error) {
    return handleApiError(error);
  }
}
