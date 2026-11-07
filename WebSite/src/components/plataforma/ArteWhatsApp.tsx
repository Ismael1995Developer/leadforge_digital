import Image from "next/image";
import { ImageIcon } from "lucide-react";
import { PLATAFORMA } from "../../content/plataforma";

/**
 * Arte da plataforma de WhatsApp + IA + CRM.
 *
 * Enquanto `PLATAFORMA.arteUrl` estiver vazio, renderiza um espaço reservado
 * (placeholder) para a arte. Assim que o caminho da imagem for preenchido em
 * content/plataforma.ts, a imagem real aparece automaticamente — sem mexer
 * no layout.
 */
export function ArteWhatsApp({ className }: { className?: string }) {
  return (
    <div className={`relative mx-auto w-full max-w-md ${className ?? ""}`}>
      <div className="relative aspect-[4/5] overflow-hidden rounded-3xl border border-white/10 bg-navy-950/60 shadow-2xl">
        {PLATAFORMA.arteUrl ? (
          <Image
            src={PLATAFORMA.arteUrl}
            alt="CRM com WhatsApp e IA — plataforma de WhatsApp com IA e CRM"
            fill
            sizes="(max-width: 768px) 100vw, 28rem"
            className="object-cover"
            priority
          />
        ) : (
          <div className="flex h-full w-full flex-col items-center justify-center gap-3 rounded-3xl border-2 border-dashed border-white/15 p-6 text-center">
            <span className="inline-flex h-14 w-14 items-center justify-center rounded-2xl bg-white/5">
              <ImageIcon className="h-7 w-7 text-navy-100/40" />
            </span>
            <p className="text-sm font-medium text-navy-100/60">
              Espaço reservado para a arte
            </p>
            <p className="text-xs text-navy-100/30">
              Adicione sua imagem aqui (proporção 4:5, ex.: 1080×1350)
            </p>
          </div>
        )}
      </div>
    </div>
  );
}
