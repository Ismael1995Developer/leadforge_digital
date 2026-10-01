"use client";

import { useRef, useState } from "react";
import { Printer } from "lucide-react";

/**
 * Prévia do relatório do Client — o MESMO HTML do e-mail, num iframe sem
 * scripts. `allow-same-origin` só para medir a altura e imprimir o documento
 * do relatório (e não a tela do painel); `allow-modals` habilita o diálogo
 * de impressão dentro do sandbox.
 */
export function StatementPreview({ html }: { html: string }) {
  const frame = useRef<HTMLIFrameElement>(null);
  const [height, setHeight] = useState(900);

  return (
    <div className="space-y-3">
      <div className="flex justify-end">
        <button
          type="button"
          onClick={() => frame.current?.contentWindow?.print()}
          className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 px-3 py-1.5 text-xs font-medium text-navy-100/80 transition-colors hover:bg-white/5 hover:text-white"
        >
          <Printer className="h-3.5 w-3.5" aria-hidden />
          Imprimir
        </button>
      </div>
      <iframe
        ref={frame}
        title="Prévia do relatório do cliente"
        srcDoc={html}
        sandbox="allow-same-origin allow-modals"
        onLoad={() => {
          const body = frame.current?.contentDocument?.body;
          if (body) setHeight(body.scrollHeight + 32);
        }}
        style={{ height }}
        className="w-full rounded-xl border border-white/10 bg-[#f4f5f7]"
      />
    </div>
  );
}
