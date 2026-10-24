"use client";

/**
 * Desafio 3DS (autenticação extra pedida pelo banco emissor do cartão).
 * Renderiza a `url` do desafio (devolvida pelo Mercado Pago) num iframe e
 * aguarda a conclusão: por `postMessage` do iframe (quando o banco avisa) OU,
 * como rede de segurança, faz polling em /api/pagamentos/[id] a cada 2s (nem
 * todo banco manda o postMessage de forma confiável). Timeout de 5 min —
 * prazo que o Mercado Pago dá pro cliente concluir o desafio.
 */

import { useEffect, useRef, useState } from "react";
import { Loader2 } from "lucide-react";

export interface ThreeDsResult {
  status?: string;
  statusDetail?: string;
  method?: string;
  pix?: unknown;
}

interface ThreeDsChallengeProps {
  url: string;
  /** id interno do Payment (não o do Mercado Pago) — usado no polling. */
  paymentId: string;
  onResolved: (result: ThreeDsResult) => void;
  onTimeout?: () => void;
}

const POLL_MS = 2000;
const TIMEOUT_MS = 5 * 60 * 1000;

export function ThreeDsChallenge({
  url,
  paymentId,
  onResolved,
  onTimeout,
}: ThreeDsChallengeProps) {
  const [checking, setChecking] = useState(false);
  const doneRef = useRef(false);

  useEffect(() => {
    doneRef.current = false;

    const finish = async () => {
      if (doneRef.current) return;
      setChecking(true);
      try {
        const res = await fetch(`/api/pagamentos/${paymentId}`);
        const json = await res.json();
        const status = json?.payment?.status;
        if (status && status !== "pending") {
          doneRef.current = true;
          onResolved({
            status,
            statusDetail: json?.payment?.statusDetail,
            method: json?.payment?.method,
            pix: json?.pix,
          });
        }
      } catch {
        // Tenta de novo no próximo tick do polling.
      } finally {
        setChecking(false);
      }
    };

    const onMessage = () => {
      // Qualquer mensagem do iframe do banco dispara uma checagem imediata
      // (não confiamos no conteúdo — só usamos como "gatilho pra olhar já").
      finish();
    };
    window.addEventListener("message", onMessage);

    const poll = setInterval(finish, POLL_MS);
    const timeout = setTimeout(() => {
      if (!doneRef.current) {
        doneRef.current = true;
        onTimeout?.();
      }
    }, TIMEOUT_MS);

    return () => {
      window.removeEventListener("message", onMessage);
      clearInterval(poll);
      clearTimeout(timeout);
    };
  }, [paymentId, onResolved, onTimeout]);

  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/70 p-4">
      <div className="relative flex w-full max-w-md flex-col overflow-hidden rounded-xl bg-white shadow-2xl">
        <div className="flex items-center justify-between border-b border-gray-200 px-4 py-3">
          <p className="text-sm font-semibold text-gray-800">
            Confirmação do seu banco
          </p>
          {checking && (
            <Loader2 className="h-4 w-4 animate-spin text-gray-400" />
          )}
        </div>
        <iframe
          src={url}
          title="Autenticação 3D Secure"
          className="h-[480px] w-full border-0"
        />
        <p className="border-t border-gray-100 px-4 py-2 text-center text-xs text-gray-500">
          Conclua a verificação solicitada pelo seu banco para finalizar o
          pagamento.
        </p>
      </div>
    </div>
  );
}
