/**
 * Para onde o cadastro leva depois de criar a organização (Feature-032.3).
 *
 * O Flow segue para `/flow`, como sempre. O Legispro segue para a contratação
 * em `/conta/plano`, com o plano e o ciclo que o visitante escolheu no site.
 * Plano e ciclo viajam num cookie curto (não são segredo e não decidem preço:
 * só pré-selecionam; o servidor cota de novo ao contratar), validado aqui por
 * lista fechada. Valor fora da lista é ignorado.
 */

import { isLegisproProduct } from "./products";

export const SIGNUP_PLAN_COOKIE = "lf_signup_plan";

const PLAN_CODES = ["free", "plus", "premium"] as const;
const CYCLES = ["monthly", "yearly"] as const;

export type SignupPlanChoice = {
  plano: (typeof PLAN_CODES)[number];
  ciclo: (typeof CYCLES)[number];
};

/** "plus.yearly" → `{ plano: "plus", ciclo: "yearly" }`; qualquer outra coisa → `null`. */
export function parseSignupPlanChoice(
  value: string | null | undefined,
): SignupPlanChoice | null {
  if (!value) return null;
  const [rawPlano, ciclo, extra] = value.split(".");
  if (extra !== undefined) return null;
  // Feature-033.B1: `basic` é o nome comercial do pacote `free` (Basic) na URL.
  const plano = rawPlano === "basic" ? "free" : rawPlano;
  if (!(PLAN_CODES as readonly string[]).includes(plano ?? "")) return null;
  if (!(CYCLES as readonly string[]).includes(ciclo ?? "")) return null;
  return {
    plano: plano as SignupPlanChoice["plano"],
    ciclo: ciclo as SignupPlanChoice["ciclo"],
  };
}

export function formatSignupPlanChoice(choice: SignupPlanChoice): string {
  return `${choice.plano}.${choice.ciclo}`;
}

/**
 * Bug-044: nome do plano na URL pública. O pacote interno `free` é o Basic
 * PAGO; `plano=free` na barra de endereço parecia plano gratuito.
 */
export function publicPlanCode(plano: SignupPlanChoice["plano"]): string {
  return plano === "free" ? "basic" : plano;
}

/**
 * Feature-074.3: casa do teste do LegisPro (preparando → pronto → abrir o
 * escritório). Nunca leva à contratação.
 */
export const TRIAL_HOME_PATH = "/checkout?intencao=teste";

export function signupDestination(
  productKey: string,
  planCookie?: string | null,
  intent?: string | null,
): string {
  if (!isLegisproProduct(productKey)) return "/flow";
  // O cookie de plano não força pagamento em quem pediu o teste.
  if (intent === "trial") return TRIAL_HOME_PATH;
  const choice = parseSignupPlanChoice(planCookie);
  const query = new URLSearchParams({ produto: productKey });
  if (choice) {
    query.set("plano", publicPlanCode(choice.plano));
    query.set("ciclo", choice.ciclo);
  }
  return `/conta/plano?${query.toString()}`;
}
