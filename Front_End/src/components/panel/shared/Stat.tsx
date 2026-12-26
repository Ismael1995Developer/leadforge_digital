import { Card, CardContent } from "@frontend/components/ui/Card";

/** Cartão de indicador: valor em destaque, nome e uma observação curta. */
export function Stat({
  label,
  value,
  hint,
}: {
  label: string;
  value: string;
  hint?: string;
}) {
  return (
    <Card className="border-white/10 bg-white/5">
      <CardContent className="p-4">
        <p className="text-2xl font-semibold">{value}</p>
        <p className="text-sm text-navy-100/70">{label}</p>
        {hint ? <p className="mt-1 text-xs text-navy-100/50">{hint}</p> : null}
      </CardContent>
    </Card>
  );
}

/** Barra de comparação entre itens da mesma lista. */
export function Bar({ value, max }: { value: number; max: number }) {
  const width = max > 0 ? Math.max(2, Math.round((value / max) * 100)) : 0;
  return (
    <div className="h-2 w-full rounded bg-white/10" aria-hidden="true">
      <div
        className="h-2 rounded bg-cyan-400"
        style={{ width: value > 0 ? `${width}%` : 0 }}
      />
    </div>
  );
}
