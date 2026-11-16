import { prisma } from "@backend/lib/prisma";

/**
 * Caminho de retorno depois de ativar o 2FA para contratar (Feature-033.A5).
 * Lista fechada: só `/conta/plano` com a query de produto, plano e ciclo.
 * Qualquer outra coisa (URL externa, `//host`, outro caminho) é descartada,
 * nunca vira redirect aberto.
 */
const RETURN_RE = /^\/conta\/plano(\?[A-Za-z0-9_=&.-]{0,120})?$/;

export function safeReturnPath(raw: string | null | undefined): string | null {
  if (!raw || raw.length > 200) return null;
  return RETURN_RE.test(raw) ? raw : null;
}

/** Estado do 2FA do próprio usuário (para a página de ativação). */
export async function loadTwoFactorState(userId: string) {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { email: true, twoFactorEnabled: true, twoFactorBackupCodes: true },
  });
  if (!user) return null;
  return {
    email: user.email,
    enabled: user.twoFactorEnabled,
    backupCount: user.twoFactorBackupCodes.length,
  };
}
