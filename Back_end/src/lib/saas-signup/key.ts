import crypto from "crypto";

import type { SaasProductKey } from "@backend/lib/saas-catalog/types";

/** Único produto deste ciclo. O ERP Jurídico não entra no cadastro. */
export const SIGNUP_PRODUCT_KEY = "leadforge_flow" satisfies SaasProductKey;

/**
 * Chave estável por usuário e produto. O browser não a escolhe.
 * O hex não carrega o id cru.
 */
export function provisionIdempotencyKey(
  userId: string,
  productKey: string,
): string {
  return crypto
    .createHash("sha256")
    .update(`saas-free:${userId}:${productKey}`)
    .digest("hex");
}
