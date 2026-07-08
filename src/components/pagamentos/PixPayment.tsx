"use client";

/**
 * Exibição de pagamento via Pix — QR Code como visual principal; o código
 * copia-e-cola fica escondido atrás de um botão "Copiar código" (nunca
 * exposto como texto na tela, pra não divulgar a chave). Faz polling em
 * /api/pagamentos/[id] até o Mercado Pago confirmar o pagamento (mesmo
 * mecanismo do ThreeDsChallenge).
 */

import { useEffect, useRef, useState } from "react";
import { Copy, Check, Loader2 } from "lucide-react";

export interface PixResult {
  status?: string;
  statusDetail?: string;
  method?: string;
}

interface PixPaymentProps {
  qrCodeBase64: string;
  qrCode?: string;
  /** id interno do Payment (não o do Mercado Pago) — usado no polling. */
  paymentId: string;
  onConfirmed: (result: PixResult) => void;
}

const POLL_MS = 3000;
const TIMEOUT_MS = 15 * 60 * 1000;

export function PixPayment({
  qrCodeBase64,
  qrCode,
  paymentId,
  onConfirmed,
}: PixPaymentProps) {
  const [copied, setCopied] = useState(false);
  const [checking, setChecking] = useState(false);
  const doneRef = useRef(false);

  useEffect(() => {
    doneRef.current = false;

    const check = async () => {
      if (doneRef.current) return;
      setChecking(true);
      try {
        const res = await fetch(`/api/pagamentos/${paymentId}`);
        const json = await res.json();
        const status = json?.payment?.status;
        if (status && status !== "pending") {
          doneRef.current = true;
          onConfirmed({
            status,
            statusDetail: json?.payment?.statusDetail,
            method: json?.payment?.method,
          });
        }
      } catch {
        // Tenta de novo no próximo tick do polling.
      } finally {
        setChecking(false);
      }
    };

    const poll = setInterval(check, POLL_MS);
    const timeout = setTimeout(() => {
      clearInterval(poll);
    }, TIMEOUT_MS);

    return () => {
      clearInterval(poll);
      clearTimeout(timeout);
    };
  }, [paymentId, onConfirmed]);

  const handleCopy = async () => {
    if (!qrCode) return;
    try {
      await navigator.clipboard.writeText(qrCode);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard indisponível (ex.: contexto não seguro) — ignora.
    }
  };

  return (
    <div className="mt-4 rounded-xl border border-white/10 bg-white/5 p-5 text-center">
      <p className="mb-3 text-sm text-navy-100/70">
        Escaneie o QR Code com o app do seu banco
      </p>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={`data:image/png;base64,${qrCodeBase64}`}
        alt="QR Code Pix"
        className="mx-auto h-48 w-48 rounded-lg bg-white p-2"
      />
      {qrCode && (
        <button
          type="button"
          onClick={handleCopy}
          className="mt-4 inline-flex items-center gap-2 rounded-lg border border-white/15 px-4 py-2 text-sm font-medium text-navy-100/70 hover:bg-white/5"
        >
          {copied ? (
            <Check className="h-4 w-4 text-emerald-300" />
          ) : (
            <Copy className="h-4 w-4" />
          )}
          {copied ? "Código copiado!" : "Copiar código Pix"}
        </button>
      )}
      <div className="mt-4 flex items-center justify-center gap-2 text-xs text-navy-100/50">
        {checking && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
        Aguardando confirmação do pagamento...
      </div>
    </div>
  );
}
