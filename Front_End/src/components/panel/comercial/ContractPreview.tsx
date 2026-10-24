"use client";

import type { ContractDTO } from "@backend/lib/contratos/types";

/** Renderiza o texto livre do contrato em blocos de parágrafo — linhas
 *  inteiramente maiúsculas (cabeçalhos de cláusula) ganham destaque. */
export function ContractPreview({ contract }: { contract: ContractDTO }) {
  const paragraphs = contract.content.split("\n\n");

  return (
    <div className="contract-print-area mx-auto max-w-[860px] rounded-2xl bg-white p-8 text-navy-950 shadow-2xl shadow-black/15 print:rounded-none print:shadow-none sm:p-12">
      <div className="mb-8 text-center">
        <p className="text-xs font-semibold uppercase tracking-[0.16em] text-slate-500">
          LeadForge Digital
        </p>
        <h1 className="mt-2 text-xl font-bold text-navy-950">
          {contract.title}
        </h1>
      </div>
      <div className="space-y-5 text-sm leading-7 text-slate-700">
        {paragraphs.map((p, i) => {
          const trimmed = p.trim();
          const isHeader =
            trimmed.length > 0 &&
            trimmed.length < 100 &&
            trimmed === trimmed.toUpperCase() &&
            /[A-ZÀ-Ú]/.test(trimmed);
          return (
            <p
              key={i}
              className={
                isHeader
                  ? "whitespace-pre-wrap font-bold text-navy-950"
                  : "whitespace-pre-wrap"
              }
            >
              {p}
            </p>
          );
        })}
      </div>
    </div>
  );
}
