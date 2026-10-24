"use client";

import { useState } from "react";
import { Copy, Check } from "lucide-react";
import type { BioVariant } from "@backend/lib/bio-ai/types";

export function BioVariantCard({ variant }: { variant: BioVariant }) {
  const [copied, setCopied] = useState(false);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(variant.text);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard indisponível — ignora.
    }
  };

  return (
    <div className="rounded-xl border border-navy-200 bg-white p-5">
      <p className="mb-2 text-xs font-semibold uppercase tracking-wider text-orange-500">
        {variant.label}
      </p>
      <p className="whitespace-pre-line text-sm text-navy-900">
        {variant.text}
      </p>
      <button
        type="button"
        onClick={copy}
        className="mt-4 inline-flex items-center gap-1.5 rounded-lg border border-navy-200 px-3 py-1.5 text-xs font-medium text-navy-800/80 hover:bg-navy-950/[0.03]"
      >
        {copied ? (
          <Check className="h-3.5 w-3.5 text-emerald-500" />
        ) : (
          <Copy className="h-3.5 w-3.5" />
        )}
        {copied ? "Copiado!" : "Copiar bio"}
      </button>
    </div>
  );
}
