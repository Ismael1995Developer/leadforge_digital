"use client";

import { useEffect, useState } from "react";
import QRCode from "qrcode";

/** Renderiza uma string de QR (Baileys, Telegram) como imagem. Reutilizável. */
export function QrImage({
  value,
  size = 216,
  alt = "QR code do WhatsApp",
  downloadName,
}: {
  value: string;
  size?: number;
  alt?: string;
  /** Com nome, mostra o link para baixar a imagem em PNG. */
  downloadName?: string;
}) {
  const [dataUrl, setDataUrl] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    QRCode.toDataURL(value, { margin: 1, width: size + 32 })
      .then((url) => {
        if (active) setDataUrl(url);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [value, size]);

  if (!dataUrl) {
    return (
      <div
        className="flex items-center justify-center rounded-2xl bg-white/5"
        style={{ width: size, height: size }}
      >
        <span className="text-xs text-navy-100/40">gerando QR…</span>
      </div>
    );
  }

  const image = (
    <div className="w-fit rounded-2xl bg-white p-3 shadow-lg">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={dataUrl} alt={alt} width={size} height={size} />
    </div>
  );
  if (!downloadName) return image;
  return (
    <div className="space-y-2">
      {image}
      <a
        href={dataUrl}
        download={downloadName}
        className="inline-block text-sm underline"
      >
        Baixar QR Code
      </a>
    </div>
  );
}
