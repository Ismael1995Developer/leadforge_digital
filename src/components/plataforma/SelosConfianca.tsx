import { ShieldCheck, RefreshCw } from "lucide-react";

/**
 * Selos de confiança perto do CTA principal. Só os fatos confirmados como
 * aplicáveis hoje — não incluir criptografia/segurança sem confirmação.
 */
const SELOS = [
  { icon: ShieldCheck, label: "Conformidade com a LGPD" },
  { icon: RefreshCw, label: "Cancelamento livre, sem fidelidade" },
];

export function SelosConfianca() {
  return (
    <div className="mt-6 flex flex-wrap items-center justify-center gap-x-6 gap-y-2 text-sm text-navy-100/70">
      {SELOS.map((s) => {
        const Icon = s.icon;
        return (
          <span key={s.label} className="inline-flex items-center gap-1.5">
            <Icon className="h-4 w-4 text-green-400" />
            {s.label}
          </span>
        );
      })}
    </div>
  );
}
