"use client";

import { useEffect, useState } from "react";
import QRCode from "qrcode";
import { Loader2, ShieldAlert, Smartphone } from "lucide-react";
import { FaWhatsapp } from "react-icons/fa";
import type { SpaceId } from "@/lib/spaces/config";
import { useWhatsApp } from "./WhatsAppProvider";

/**
 * Tela de pareamento por QR. Mostra o botão "Conectar" (desconectado), um
 * spinner (conectando) ou o QR ao vivo (a string é renderizada aqui e rotaciona
 * sozinha via SSE).
 */
export function QrConnect({ account }: { account: SpaceId }) {
  const { statusOf, qrOf, connect, labelOf } = useWhatsApp();
  const status = statusOf(account);
  const qr = qrOf(account);
  const [dataUrl, setDataUrl] = useState<string | null>(null);
  const [connecting, setConnecting] = useState(false);

  useEffect(() => {
    let active = true;
    if (qr) {
      QRCode.toDataURL(qr, { margin: 1, width: 256 })
        .then((url) => {
          if (active) setDataUrl(url);
        })
        .catch(() => undefined);
    } else {
      setDataUrl(null);
    }
    return () => {
      active = false;
    };
  }, [qr]);

  const handleConnect = async () => {
    setConnecting(true);
    try {
      await connect(account);
    } finally {
      setConnecting(false);
    }
  };

  // Aguardando/renderizando o QR.
  if (status === "qr" && dataUrl) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-4 p-6 text-center">
        <div className="rounded-2xl bg-white p-3 shadow-lg">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={dataUrl}
            alt="QR code do WhatsApp"
            width={224}
            height={224}
          />
        </div>
        <div className="space-y-1">
          <p className="text-sm font-medium text-white">
            Conecte {labelOf(account)}
          </p>
          <p className="max-w-[17rem] text-xs leading-relaxed text-navy-100/50">
            No celular:{" "}
            <strong className="text-navy-100/80">
              WhatsApp → Aparelhos conectados → Conectar aparelho
            </strong>{" "}
            e aponte para este código.
          </p>
          <p className="text-[11px] text-navy-100/30">
            O código renova automaticamente.
          </p>
        </div>
      </div>
    );
  }

  // Conectando (sem QR ainda) ou logo após ler o QR.
  if (status === "connecting" || (status === "qr" && !dataUrl)) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center">
        <Loader2 className="h-8 w-8 animate-spin text-emerald-400" />
        <p className="text-sm text-navy-100/60">Iniciando conexão…</p>
      </div>
    );
  }

  // Serviço indisponível.
  if (status === "unknown") {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center">
        <ShieldAlert className="h-9 w-9 text-amber-400/70" />
        <p className="text-sm text-navy-100/60">
          Serviço de WhatsApp indisponível no momento.
        </p>
        <button
          type="button"
          onClick={handleConnect}
          className="rounded-lg bg-white/10 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-white/15"
        >
          Tentar novamente
        </button>
      </div>
    );
  }

  // Desconectado — CTA para conectar.
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-4 p-6 text-center">
      <div className="flex h-16 w-16 items-center justify-center rounded-2xl bg-emerald-500/10 text-emerald-400">
        <FaWhatsapp className="h-9 w-9" />
      </div>
      <div className="space-y-1">
        <p className="text-sm font-medium text-white">{labelOf(account)}</p>
        <p className="max-w-[17rem] text-xs leading-relaxed text-navy-100/50">
          Conecte um número de WhatsApp para atender por aqui.
        </p>
      </div>
      <button
        type="button"
        onClick={handleConnect}
        disabled={connecting}
        className="flex items-center gap-2 rounded-lg bg-gradient-to-br from-emerald-500 to-emerald-600 px-5 py-2.5 text-sm font-semibold text-white shadow-lg transition-transform hover:scale-[1.02] active:scale-95 disabled:opacity-60"
      >
        {connecting ? (
          <Loader2 className="h-4 w-4 animate-spin" />
        ) : (
          <Smartphone className="h-4 w-4" />
        )}
        Conectar por QR code
      </button>
      <p className="flex items-center gap-1.5 text-[11px] text-navy-100/30">
        <ShieldAlert className="h-3.5 w-3.5" />
        Use um número dedicado ao atendimento.
      </p>
    </div>
  );
}
