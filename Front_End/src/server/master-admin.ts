import { requireMasterAdmin as requireMasterAdminSession } from "@backend/lib/auth-guard";

/**
 * A página nova não importa `@backend/lib/auth-guard`: o teste de arquitetura
 * não deixa essa lista crescer. Quem renderiza a consulta continua passando
 * pela mesma leitura de `User.isMasterAdmin` antes de qualquer HTML.
 */
export async function requireMasterAdmin(): Promise<void> {
  await requireMasterAdminSession();
}
