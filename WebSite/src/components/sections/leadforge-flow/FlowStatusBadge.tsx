import { cn } from "@website/utils/cn";
import {
  DISPONIBILIDADE,
  type Disponibilidade,
} from "@website/content/leadforge-flow";

const ESTILO: Record<Disponibilidade, string> = {
  disponivel: "border-emerald-300 bg-emerald-50 text-emerald-900",
  "em-evolucao": "border-amber-300 bg-amber-50 text-amber-900",
  planejado: "border-slate-300 bg-slate-100 text-slate-800",
};

const PONTO: Record<Disponibilidade, string> = {
  disponivel: "bg-emerald-600",
  "em-evolucao": "bg-amber-600",
  planejado: "bg-slate-500",
};

/** Selo de disponibilidade: texto + cor (a cor nunca é a única pista). */
export function FlowStatusBadge({
  status,
  className,
}: {
  status: Disponibilidade;
  className?: string;
}) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-semibold",
        ESTILO[status],
        className,
      )}
      title={DISPONIBILIDADE[status].explicacao}
    >
      <span
        aria-hidden="true"
        className={cn("h-1.5 w-1.5 rounded-full", PONTO[status])}
      />
      {DISPONIBILIDADE[status].rotulo}
    </span>
  );
}
