import crypto from "crypto";

export {
  isLegisproProduct,
  isSignupProductKey,
  resolveSignupProduct,
  SIGNUP_PRODUCT_KEY,
  SIGNUP_PRODUCT_KEYS,
  type SignupProductKey,
} from "./products";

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
