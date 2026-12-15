/**
 * Preço dos checkouts do site Ultratech, calculado no SERVIDOR
 * (Feature-069.2). O site exibe a mesma tabela (`PriceTablePopup.tsx` e
 * `Plans.tsx` no repositório `ultratech-sistemas`), mas a exibição roda no
 * navegador e não é autoridade: o valor cobrado sai daqui.
 *
 * Mudou o preço no site? Mude aqui também — o teste ao lado fixa a tabela
 * para a divergência aparecer.
 *
 * Módulo puro: sem Prisma, sem I/O.
 */

/** Arredonda para centavos (evita 0,1 + 0,2 de ponto flutuante). */
export function centavos(valor: number): number {
  return Math.round(valor * 100) / 100;
}

/** Valor fixo até o limite da faixa inicial (Fast Track). */
const FAIXA_INICIAL = { ateKwp: 7.5, valor: 499 } as const;

/** Faixas seguintes, por kWp marginal. `ateKwp: null` = sob consulta. */
const FAIXAS_POR_KWP: ReadonlyArray<{
  deKwp: number;
  ateKwp: number | null;
  porKwp: number;
}> = [
  { deKwp: 7.5, ateKwp: 15, porKwp: 80 },
  { deKwp: 15, ateKwp: 35, porKwp: 70 },
  { deKwp: 35, ateKwp: 60, porKwp: 65 },
  { deKwp: 60, ateKwp: 75, porKwp: 90 },
  { deKwp: 75, ateKwp: 300, porKwp: 60 },
  { deKwp: 300, ateKwp: 500, porKwp: 50 },
  { deKwp: 500, ateKwp: null, porKwp: 0 },
];

/**
 * Preço do projeto de microgeração pela potência (kWp), antes de cupom.
 * Potência inválida, zero ou negativa → 0 (sem cobrança no checkout).
 */
export function precoMicrogeracao(potenciaKwp: number): number {
  if (!Number.isFinite(potenciaKwp) || potenciaKwp <= 0) return 0;

  let total = FAIXA_INICIAL.valor;
  let restante = potenciaKwp - FAIXA_INICIAL.ateKwp;

  for (const faixa of FAIXAS_POR_KWP) {
    if (restante <= 0) break;
    if (faixa.ateKwp === null) break; // acima de 500 kWp: sob consulta
    const naFaixa = Math.min(restante, faixa.ateKwp - faixa.deKwp);
    total += naFaixa * faixa.porKwp;
    restante -= naFaixa;
  }
  return centavos(total);
}

/** Desconto percentual de cupom; nunca abaixo de zero. */
export function aplicarDesconto(total: number, percentual: number): number {
  if (total <= 0 || !Number.isFinite(percentual) || percentual <= 0) {
    return centavos(Math.max(0, total));
  }
  return centavos(Math.max(0, total - (total * percentual) / 100));
}

export const PLANOS_ULTRATECH = ["Ultra", "Power", "UltraPower"] as const;
export type PlanoUltratech = (typeof PLANOS_ULTRATECH)[number];
export type CicloPlano = "mensal" | "anual";

const MENSALIDADE: Record<PlanoUltratech, number> = {
  Ultra: 690,
  Power: 1990,
  UltraPower: 4990,
};

/** Desconto do ciclo anual sobre 12 mensalidades. */
const DESCONTO_ANUAL = 0.1;

/**
 * Preço do plano no ciclo escolhido. Anual = 12 mensalidades com 10% de
 * desconto, arredondado ao real (mesma conta do site).
 */
export function precoPlano(plano: PlanoUltratech, ciclo: CicloPlano): number {
  const mensal = MENSALIDADE[plano];
  if (ciclo === "anual") {
    const anual = mensal * 12;
    return Math.round(anual - anual * DESCONTO_ANUAL);
  }
  return mensal;
}

/**
 * O valor pago cobre o devido? Tolera 1 centavo de arredondamento.
 * Sem valor devido conhecido (registro antigo) → não há o que conferir.
 */
export function valorPagoCobreDevido(
  pago: number,
  devido: number | null | undefined,
): boolean {
  if (devido == null || !Number.isFinite(devido) || devido <= 0) return true;
  return pago + 0.01 >= devido;
}

/**
 * Status com que o pagamento é registrado. Aprovado/autorizado com valor
 * abaixo do devido NÃO vale como pago: vira `in_mediation`
 * (`statusDetail: valor_divergente`) para revisão humana, sem disparar a
 * confirmação ao cliente. Demais status passam como vieram.
 */
export function conferirPagamento<S extends string>(
  pagamento: { status: S; statusDetail?: string; amount: number },
  devido: number | null | undefined,
): { status: S | "in_mediation"; statusDetail?: string; divergente: boolean } {
  const aprovado =
    pagamento.status === "approved" || pagamento.status === "authorized";
  if (aprovado && !valorPagoCobreDevido(pagamento.amount, devido)) {
    return {
      status: "in_mediation",
      statusDetail: "valor_divergente",
      divergente: true,
    };
  }
  return {
    status: pagamento.status,
    statusDetail: pagamento.statusDetail,
    divergente: false,
  };
}

/** Lê um número gravado no JSON `data` (number ou string), ou null. */
export function numeroDoData(v: unknown): number | null {
  if (v === undefined || v === null || v === "") return null;
  const n = Number(String(v).replace(",", "."));
  return Number.isFinite(n) ? n : null;
}
