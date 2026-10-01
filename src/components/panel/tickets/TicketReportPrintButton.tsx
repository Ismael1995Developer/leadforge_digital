"use client";

import { Printer } from "lucide-react";

export function TicketReportPrintButton() {
  return (
    <button
      type="button"
      onClick={() => window.print()}
      className="print-hide inline-flex items-center gap-1.5 rounded-lg border border-white/10 px-3 py-1.5 text-xs font-medium text-navy-100/80 transition-colors hover:bg-white/5 hover:text-white"
    >
      <Printer className="h-3.5 w-3.5" aria-hidden />
      Imprimir
    </button>
  );
}
