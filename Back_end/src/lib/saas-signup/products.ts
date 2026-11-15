import type { SaasProductKey } from "@backend/lib/saas-catalog/types";

/**
 * Produtos do cadastro público (Feature-032.3). Módulo PURO (sem `crypto` nem
 * banco), porque a página e o formulário também usam a lista fechada.
 */

/** Produto padrão do cadastro (Flow). Sem `?produto=`, o cadastro é do Flow. */
export const SIGNUP_PRODUCT_KEY = "leadforge_flow" satisfies SaasProductKey;

/** Lista FECHADA de produtos que o cadastro público provisiona. */
export const SIGNUP_PRODUCT_KEYS = [
  "leadforge_flow",
  "erp_juridico",
] as const satisfies readonly SaasProductKey[];

export type SignupProductKey = (typeof SIGNUP_PRODUCT_KEYS)[number];

/** Único apelido aceito, para o link da landing: `?produto=legispro`. */
const PRODUCT_ALIASES: Readonly<Record<string, SignupProductKey>> = {
  legispro: "erp_juridico",
};

export function isSignupProductKey(value: unknown): value is SignupProductKey {
  return (
    typeof value === "string" &&
    (SIGNUP_PRODUCT_KEYS as readonly string[]).includes(value)
  );
}

export type ResolvedSignupProduct =
  | { ok: true; productKey: SignupProductKey }
  | { ok: false };

/**
 * `?produto=` → produto do cadastro. Ausente ou vazio = Flow (como sempre).
 * Valor da lista fechada ou o apelido `legispro` = o produto. QUALQUER outro
 * valor é inválido: nunca cai no Flow por engano.
 */
export function resolveSignupProduct(
  raw: string | null | undefined,
): ResolvedSignupProduct {
  if (raw === undefined || raw === null || raw === "") {
    return { ok: true, productKey: SIGNUP_PRODUCT_KEY };
  }
  if (isSignupProductKey(raw)) return { ok: true, productKey: raw };
  const alias = Object.hasOwn(PRODUCT_ALIASES, raw)
    ? PRODUCT_ALIASES[raw]
    : undefined;
  return alias ? { ok: true, productKey: alias } : { ok: false };
}

/** O Legispro segue para a contratação em `/conta/plano`; o Flow, para `/flow`. */
export function isLegisproProduct(productKey: string): boolean {
  return productKey === "erp_juridico";
}

/** Marca do produto nos e-mails do cadastro (Feature-033.C6). */
export function signupBrand(productKey: string | null | undefined): string {
  return productKey === "erp_juridico" ? "LegisPro" : "LeadForge OS";
}
