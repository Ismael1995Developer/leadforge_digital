/**
 * Barra de progresso do painel. Extraída de `planejamentos/ProjetoPlanoCard`
 * quando o Financeiro (Gastos Variáveis, Feature-007) virou o segundo
 * domínio a precisar dela. Só desenha o percentual que o servidor calculou.
 *
 * `percent` acima de 100 (orçamento estourado) enche a barra; o número real
 * vai em `valueText` para leitor de tela.
 */

const TONE_FILL = {
  default: "bg-emerald-400",
  danger: "bg-red-500",
} as const;

export function ProgressBar({
  percent,
  label,
  tone = "default",
  valueText,
}: {
  percent: number | null;
  label: string;
  tone?: keyof typeof TONE_FILL;
  valueText?: string;
}) {
  const width = Math.min(Math.max(percent ?? 0, 0), 100);
  return (
    <div
      className="h-2 w-full overflow-hidden rounded-full bg-white/10"
      role="progressbar"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={percent == null ? undefined : Math.round(width)}
      aria-valuetext={valueText}
      aria-label={label}
    >
      <div
        className={`h-full rounded-full ${TONE_FILL[tone]}`}
        style={{ width: `${width}%` }}
      />
    </div>
  );
}
