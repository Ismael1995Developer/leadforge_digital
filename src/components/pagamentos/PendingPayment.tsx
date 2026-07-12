"use client";

/**
 * Tela de confirmação para um pagamento que voltou "pending" sem desafio 3DS
 * — cobre tanto o Pix (mostra QR Code, chave escondida atrás de um botão
 * "Copiar código") quanto cartão em análise (sem QR, só aguarda). Faz
 * polling em /api/pagamentos/[id] até o Mercado Pago confirmar, pra nunca
 * deixar o cliente preso numa página de "pagamento pendente" quando o
 * cartão na verdade já foi aprovado (mesmo mecanismo do ThreeDsChallenge).
 */

import { useEffect, useRef, useState } from "react";
import { Copy, Check, Loader2, FileText } from "lucide-react";

export interface PendingPaymentResult {
  status?: string;
  statusDetail?: string;
  method?: string;
}

interface PendingPaymentProps {
  /** Presente só no Pix — quando ausente, mostra a tela genérica de "aguardando". */
  qrCodeBase64?: string;
  qrCode?: string;
  /** Presente só no boleto — link do PDF pra abrir/baixar/imprimir. */
  boletoUrl?: string;
  /** id interno do Payment (não o do Mercado Pago) — usado no polling. */
  paymentId: string;
  onConfirmed: (result: PendingPaymentResult) => void;
}

const POLL_MS = 3000;
const TIMEOUT_MS = 15 * 60 * 1000;

export function PendingPayment({
  qrCodeBase64,
  qrCode,
  boletoUrl,
  paymentId,
  onConfirmed,
}: PendingPaymentProps) {
  const [copied, setCopied] = useState(false);
  const [checking, setChecking] = useState(false);
  // O Pix e o boleto às vezes ainda não têm QR/link no resultado inicial (o
  // MP pode levar alguns segundos pra gerar) — guarda em estado pra atualizar
  // assim que o polling encontrar, mesmo enquanto o status continuar "pending".
  const [pix, setPix] = useState({ qrCodeBase64, qrCode });
  const [boleto, setBoleto] = useState(boletoUrl);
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
        if (json?.pix?.qrCodeBase64) {
          setPix({
            qrCodeBase64: json.pix.qrCodeBase64,
            qrCode: json.pix.qrCode,
          });
        }
        if (json?.boleto?.ticketUrl) {
          setBoleto(json.boleto.ticketUrl);
        }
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
    if (!pix.qrCode) return;
    try {
      await navigator.clipboard.writeText(pix.qrCode);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard indisponível (ex.: contexto não seguro) — ignora.
    }
  };

  return (
    <div className="mt-4 rounded-xl border border-white/10 bg-white/5 p-5 text-center">
      {pix.qrCodeBase64 ? (
        <>
          <p className="mb-3 text-sm text-navy-100/70">
            Escaneie o QR Code com o app do seu banco
          </p>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={`data:image/png;base64,${pix.qrCodeBase64}`}
            alt="QR Code Pix"
            className="mx-auto h-48 w-48 rounded-lg bg-white p-2"
          />
          {pix.qrCode && (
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
        </>
      ) : boleto ? (
        <>
          <p className="mb-3 text-sm text-navy-100/70">
            Seu boleto foi gerado. Baixe, imprima ou pague pelo app do seu
            banco.
          </p>
          <a
            href={boleto}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-2 rounded-lg bg-orange-500 px-4 py-2 text-sm font-semibold text-white hover:bg-orange-400"
          >
            <FileText className="h-4 w-4" />
            Abrir boleto
          </a>
          <p className="mt-3 text-xs text-navy-100/40">
            A confirmação pode levar até 1-2 dias úteis após o pagamento.
          </p>
        </>
      ) : (
        <p className="text-sm text-navy-100/70">
          Confirmando o pagamento do seu cartão junto ao banco...
        </p>
      )}
      <div className="mt-4 flex items-center justify-center gap-2 text-xs text-navy-100/50">
        {checking && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
        Aguardando confirmação do pagamento...
      </div>
    </div>
  );
}
