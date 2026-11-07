function brl(value: number): string {
  return value.toLocaleString("pt-BR", {
    style: "currency",
    currency: "BRL",
    minimumFractionDigits: 0,
  });
}

/**
 * Comparação de preço com o mercado, imediatamente acima da seção de planos.
 * `lowestPrice` é o menor preço resolvido entre os Combos Site ativos da
 * página (mesma fonte dos cards em <PlanosPricing />, nunca um valor próprio)
 * — sem pacote com preço publicado, o componente não renderiza (não dá pra
 * comparar com o mercado sem um "a partir de" real).
 *
 * Compliance: nunca citar concorrentes pelo nome nem afirmar superioridade
 * técnica — só comparar faixas de preço públicas, com fonte e data.
 */
export function ComparativoPreco({
  lowestPrice,
}: {
  lowestPrice: number | null;
}) {
  if (lowestPrice == null) return null;
  const priceLabel = brl(lowestPrice);

  return (
    <div className="mx-auto max-w-3xl">
      <div className="text-center">
        <h2 className="mb-4 text-3xl font-bold text-navy-900 sm:text-4xl">
          O mesmo que o mercado cobra por R$ 500 a R$ 1.400. Por {priceLabel}.
        </h2>
        <p className="mx-auto max-w-xl text-lg text-gray-600">
          Sem taxa de setup. Sem fidelidade. 7 dias grátis.
        </p>
      </div>

      {/* Região rolável em telas estreitas: foco por teclado e nome acessível. */}
      <div
        role="region"
        aria-label="Comparativo de preço: mercado e CRM com WhatsApp e IA"
        tabIndex={0}
        className="mt-10 overflow-x-auto rounded-2xl border border-gray-200 bg-white shadow-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-navy-900"
      >
        <table className="w-full min-w-[420px] text-left text-sm">
          <caption className="sr-only">
            Comparativo entre o preço do mercado e o do CRM com WhatsApp e IA
          </caption>
          <thead className="bg-gray-50 text-xs font-semibold uppercase tracking-wide text-gray-500">
            <tr>
              <th scope="col" className="px-5 py-4">
                &nbsp;
              </th>
              <th scope="col" className="px-5 py-4">
                Mercado
              </th>
              <th scope="col" className="px-5 py-4 text-orange-600">
                CRM com WhatsApp e IA
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-100">
            <tr>
              <th scope="row" className="px-5 py-4 font-medium text-navy-900">
                Agente de IA para WhatsApp
              </th>
              <td className="px-5 py-4 text-gray-600">R$ 500 a R$ 1.400/mês</td>
              <td className="px-5 py-4 font-semibold text-navy-900">
                Incluído
              </td>
            </tr>
            <tr>
              <th scope="row" className="px-5 py-4 font-medium text-navy-900">
                CRM com IA integrada
              </th>
              <td className="px-5 py-4 text-gray-600">R$ 450 a R$ 2.000/mês</td>
              <td className="px-5 py-4 font-semibold text-navy-900">—</td>
            </tr>
            <tr className="bg-orange-50">
              <th scope="row" className="px-5 py-4 font-bold text-navy-900">
                Total mensal
              </th>
              <td className="px-5 py-4 font-bold text-navy-900">
                R$ 500 a R$ 2.000
              </td>
              <td className="px-5 py-4 font-bold text-orange-600">
                a partir de {priceLabel}
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      <p className="mt-4 text-center text-xs text-gray-400">
        Valores de mercado levantados em agosto/2026 a partir de tabelas
        públicas de plataformas concorrentes. Comparativo ilustrativo; os
        recursos variam entre fornecedores.
      </p>
    </div>
  );
}
