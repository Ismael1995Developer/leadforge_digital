/**
 * Quem pode ler e responder no Telegram do espaço. A mesma regra do
 * atendimento do WhatsApp (`getAllowedWhatsAppSpaceIds`): admin vê todos
 * os espaços; colaborador só a interseção de `spaces` e `whatsappSpaces`.
 * Conectar e desconectar continuam só com o dono do tenant.
 */

import type { AuthUser } from "@backend/lib/auth-guard";
import { requireAuth } from "@backend/lib/auth-guard";
import { ForbiddenError, NotFoundError } from "@backend/lib/api-errors";
import { isSpaceId, type SpaceId } from "@backend/lib/spaces/config";
import { getCurrentTenantId } from "@backend/lib/tenant/context";
import { telegramAttendanceSpaces } from "./attendance";

export { telegramAttendanceSpaces };

export async function assertTelegramAttendance(account: string): Promise<{
  user: AuthUser;
  tenantId: string;
  account: SpaceId;
}> {
  const user = await requireAuth();
  if (user.via === "api-key" || !isSpaceId(account)) {
    throw new NotFoundError("Conta do Telegram não encontrada.");
  }
  if (!telegramAttendanceSpaces(user).includes(account)) {
    throw new ForbiddenError("Sem acesso a esta conta de atendimento.");
  }
  const tenantId = await getCurrentTenantId();
  return { user, tenantId, account };
}
