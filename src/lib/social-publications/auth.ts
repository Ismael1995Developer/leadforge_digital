/**
 * Guard de autenticação das rotas internas de publicação social
 * (`/api/internal/social-publications/*`), chamadas pelo n8n sem cookie de
 * sessão — mesmo esqueleto de src/lib/machine-auth.ts, com segredo PRÓPRIO
 * (`X-N8N-Key` / `LEADFORGE_N8N_API_KEY`), fronteira de confiança distinta de
 * N8N_INGEST_SECRET (n8n empurra resultado genérico) e N8N_MACHINE_SECRET
 * (n8n aciona o núcleo comercial). Sem a env var configurada → 503
 * (desligado, não quebrado).
 */

import type { NextRequest } from "next/server";
import { UnauthorizedError, ServiceUnavailableError } from "@/lib/api";

export function requireN8nApiKey(req: NextRequest): void {
  const secret = process.env.LEADFORGE_N8N_API_KEY;
  if (!secret) {
    throw new ServiceUnavailableError(
      "Rotas de publicação social desativadas: LEADFORGE_N8N_API_KEY não configurado.",
    );
  }
  const provided = req.headers.get("x-n8n-key");
  if (!provided || provided !== secret) {
    throw new UnauthorizedError();
  }
}
