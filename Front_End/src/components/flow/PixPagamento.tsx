"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/Button";

export interface PixInfo {
  qrCode: string;
  qrCodeBase64: string | null;
  expiresAt: string | null;
}

function remaining(expiresAt: string | null, now: number): string | null {
  if (!expiresAt) return null;
  const ms = new Date(expiresAt).getTime() - now;
  if (!Number.isFinite(ms)) return null;
  if (ms <= 0) return "expirado";
  const minutes = Math.floor(ms / 60_000);
  if (minutes >= 60 * 24) return `${Math.floor(minutes / (60 * 24))} dia(s)`;
  if (minutes >= 60) return `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
  return `${minutes} min`;
}

/**
 * Pagamento por Pix (Feature-033.A5): QR Code e copia-e-cola com a validade.
 * O pagamento só vale quando o servidor o relê no Mercado Pago; "Já paguei"
 * apenas pede essa releitura. Vencido, o titular gera um Pix novo.
 */
export function PixPagamento({
  pix,
  amountLabel,
  onCheck,
  onRegenerate,
  busy,
}: {
  pix: PixInfo;
  amountLabel: string;
  onCheck: () => void;
  onRegenerate: () => void;
  busy: boolean;
}) {
  const [now, setNow] = useState(() => Date.now());
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, []);

  const left = remaining(pix.expiresAt, now);
  const expired = left === "expirado";

  async function copy() {
    try {
      await navigator.clipboard.writeText(pix.qrCode);
      setCopied(true);
      setTimeout(() => setCopied(false), 3000);
    } catch {
      setCopied(false);
    }
  }

  return (
    <section
      aria-labelledby="pix-titulo"
      className="space-y-3 rounded-md border border-border p-4 text-sm"
    >
      <h3 id="pix-titulo" className="text-base font-semibold">
        Pague com Pix — {amountLabel}
      </h3>
      {expired ? (
        <p role="alert">Este Pix expirou. Gere um novo para pagar.</p>
      ) : (
        <>
          {pix.qrCodeBase64 ? (
            // QR em data URI (PNG base64 do Mercado Pago): sem terceiros.
            // eslint-disable-next-line @next/next/no-img-element
            <img
              alt="QR Code do Pix"
              width={192}
              height={192}
              className="rounded bg-white p-2"
              src={`data:image/png;base64,${pix.qrCodeBase64}`}
            />
          ) : null}
          <div className="space-y-1">
            <label htmlFor="pix-copia-cola" className="block text-xs">
              Pix copia e cola
            </label>
            <textarea
              id="pix-copia-cola"
              readOnly
              rows={3}
              className="w-full rounded-md border border-border bg-background px-3 py-2 font-mono text-xs"
              value={pix.qrCode}
              onFocus={(e) => e.currentTarget.select()}
            />
          </div>
          {left ? <p>Vale por mais {left}.</p> : null}
        </>
      )}
      <div className="flex flex-wrap gap-2">
        {!expired ? (
          <Button type="button" variant="outline" onClick={() => void copy()}>
            {copied ? "Código copiado" : "Copiar código"}
          </Button>
        ) : null}
        {!expired ? (
          <Button
            type="button"
            variant="primaryContrast"
            disabled={busy}
            onClick={onCheck}
          >
            Já paguei
          </Button>
        ) : (
          <Button
            type="button"
            variant="primaryContrast"
            disabled={busy}
            onClick={onRegenerate}
          >
            Gerar novo Pix
          </Button>
        )}
      </div>
      <p className="text-xs text-muted-foreground">
        A confirmação chega em instantes depois do pagamento. Você pode fechar
        esta página e voltar depois; avisamos por e-mail.
      </p>
    </section>
  );
}
