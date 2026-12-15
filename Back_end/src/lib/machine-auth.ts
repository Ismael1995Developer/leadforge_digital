/**
 * Guard de autenticação para rotas de máquina (`/api/machine/*`), chamadas
 * pelo n8n sem cookie de sessão — por isso vive fora de auth-guard.ts (que
 * depende de @/auth) e não de sessão/usuário. Header `x-n8n-machine-secret`
 * == N8N_MACHINE_SECRET — segredo PRÓPRIO, distinto do N8N_INGEST_SECRET
 * (fronteira de confiança diferente: aqui o n8n ACIONA o núcleo comercial,
 * lá o n8n só devolve resultado). Sem a env var configurada → 503
 * (desligado, não quebrado).
 */

import { UnauthorizedError, ServiceUnavailableError } from "@backend/lib/api";
import { secretMatches } from "@backend/lib/security/timing-safe";

export function requireMachineAuth(req: Request): void {
  const secret = process.env.N8N_MACHINE_SECRET;
  if (!secret) {
    throw new ServiceUnavailableError(
      "Rotas de máquina desativadas: N8N_MACHINE_SECRET não configurado.",
    );
  }
  const provided = req.headers.get("x-n8n-machine-secret");
  if (!secretMatches(provided, secret)) {
    throw new UnauthorizedError();
  }
}
