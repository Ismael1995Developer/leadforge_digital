/**
 * GET /api/internal/n8n/health — sonda que a workflow "LF 00 | Core |
 * Bootstrap e Validação do Ambiente" chama antes de qualquer outra coisa, pra
 * confirmar de uma vez só que a API do LeadForge responde, que a chave
 * configurada no n8n é a mesma do servidor e que a fronteira interna está
 * ligada. Autenticação: `X-N8N-Key` == LEADFORGE_N8N_API_KEY
 * (lib/security/n8n-auth.ts — mesmo guard das rotas de publicação social).
 *
 * NÃO toca no banco de propósito. O objetivo é validar API + credencial;
 * amarrar o bootstrap do n8n à disponibilidade do Postgres criaria uma
 * dependência que o OS não tem hoje (não existe estratégia de health check de
 * banco em lugar nenhum do projeto) e deixaria a sonda instável por um motivo
 * que ela não se propõe a diagnosticar.
 *
 * Envelope próprio (`success`/`error`/`message`) em vez de `handleApiError`:
 * é o contrato que a workflow lê. O 401 é genérico — nunca revela se o header
 * faltou, se a chave estava errada ou se o tamanho bateu.
 */
import { NextRequest, NextResponse } from "next/server";
import { APP_VERSION } from "@backend/lib/app-version";
import { verifyN8nApiKey } from "@backend/lib/security/n8n-auth";

// timingSafeEqual exige o runtime Node (não roda no Edge).
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;

/**
 * Sonda de disponibilidade nunca pode ser servida de cache — um 200 guardado
 * por proxy/CDN faria o n8n aprovar um bootstrap contra um backend já fora do ar.
 */
const NO_STORE_HEADERS = {
  "Cache-Control": "no-store, no-cache, must-revalidate",
  Pragma: "no-cache",
  Expires: "0",
  "X-Content-Type-Options": "nosniff",
} as const;

export async function GET(req: NextRequest) {
  try {
    const auth = verifyN8nApiKey(req);

    if (!auth.authorized) {
      if (auth.reason === "SERVER_NOT_CONFIGURED") {
        // Só no servidor, e sem citar valor nenhum.
        console.error(
          "[internal/n8n/health] LEADFORGE_N8N_API_KEY ausente — integração interna desligada.",
        );
        return NextResponse.json(
          {
            success: false,
            error: "SERVICE_NOT_CONFIGURED",
            message: "Integração interna indisponível",
          },
          { status: 503, headers: NO_STORE_HEADERS },
        );
      }

      return NextResponse.json(
        {
          success: false,
          error: "UNAUTHORIZED",
          message: "Credencial interna inválida",
        },
        { status: 401, headers: NO_STORE_HEADERS },
      );
    }

    return NextResponse.json(
      {
        success: true,
        service: "leadforge",
        status: "ok",
        version: APP_VERSION,
        timestamp: new Date().toISOString(),
      },
      { status: 200, headers: NO_STORE_HEADERS },
    );
  } catch (err) {
    console.error("[internal/n8n/health] erro inesperado:", err);
    return NextResponse.json(
      {
        success: false,
        error: "INTERNAL_ERROR",
        message: "Não foi possível validar a integração",
      },
      { status: 500, headers: NO_STORE_HEADERS },
    );
  }
}
