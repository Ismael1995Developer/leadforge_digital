"use client";

import { useState } from "react";
import { Eye, X } from "lucide-react";
import { previewContextFor } from "@backend/lib/templates/preview-fixture";
import { resolveTemplateVariables } from "@backend/lib/templates/resolver";
import type { VariableCategory } from "@backend/lib/templates/registry";

interface TemplateVariablePreviewProps {
  /** Texto (ou JSON inteiro serializado) a pré-visualizar. */
  text: string;
  /** Mesmas categorias disponíveis passadas ao `TemplateVariablePicker`
   *  deste fluxo — o preview também respeita o que não é resolvível aqui. */
  categories: VariableCategory[];
}

/**
 * Botão "Visualizar resultado" (§9) — mostra o texto com as variáveis já
 * trocadas por dados de EXEMPLO (nunca dado real). Só leitura: não salva,
 * não chama API, não altera o template.
 */
export function TemplateVariablePreview({
  text,
  categories,
}: TemplateVariablePreviewProps) {
  const [open, setOpen] = useState(false);

  const result = open
    ? resolveTemplateVariables(text, previewContextFor(categories))
    : null;

  return (
    <div className="inline-block">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 px-3 py-1.5 text-xs font-medium text-navy-100/60 transition-colors hover:bg-white/5 hover:text-white"
      >
        <Eye className="h-3.5 w-3.5" />
        Visualizar resultado
      </button>

      {open && result && (
        <div className="relative mt-2 rounded-xl border border-white/10 bg-navy-950/60 p-3">
          <div className="mb-2 flex items-center justify-between">
            <p className="text-[10px] font-semibold uppercase tracking-wider text-navy-100/40">
              Pré-visualização com dados de exemplo — nunca dados reais
            </p>
            <button
              type="button"
              onClick={() => setOpen(false)}
              aria-label="Fechar pré-visualização"
              className="rounded p-0.5 text-navy-100/40 hover:text-white"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>

          {result.ok ? (
            <pre className="whitespace-pre-wrap break-words font-mono text-xs text-navy-100/80">
              {result.text}
            </pre>
          ) : (
            <div className="space-y-1">
              <p className="text-xs text-red-400">
                Não deu pra pré-visualizar tudo:
              </p>
              <ul className="list-inside list-disc text-xs text-red-400/90">
                {result.errors.map((e, i) => (
                  <li key={i}>{e.message}</li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
