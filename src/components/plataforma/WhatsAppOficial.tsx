import Image from "next/image";
import { ShieldCheck, BadgeCheck } from "lucide-react";

const PONTOS = [
  "Conexão feita seguindo a estrutura oficial da Meta para WhatsApp Business",
  "Menos risco de bloqueio por uso indevido de número pessoal",
  "Suporte a múltiplos atendentes no mesmo número, com histórico centralizado",
];

/**
 * Seção de confiança: comunica que a conexão segue a estrutura oficial da
 * Meta pro WhatsApp Business, sem prometer "nunca será bloqueado" — só
 * profissionalismo e redução de risco (nunca garantia).
 */
export function WhatsAppOficial() {
  return (
    <div className="grid items-center gap-12 lg:grid-cols-2">
      <div>
        <span className="mb-5 inline-flex items-center gap-2 rounded-full border border-cyan-400/30 bg-cyan-50 px-4 py-2 text-sm font-semibold text-cyan-700">
          <BadgeCheck className="h-4 w-4" />
          Estrutura oficial Meta/WhatsApp
        </span>
        <h2 className="mb-4 text-3xl font-bold text-navy-900 sm:text-4xl">
          Use o WhatsApp de forma mais profissional
        </h2>
        <p className="mb-6 text-lg leading-relaxed text-gray-600">
          Conectamos sua operação seguindo a estrutura oficial da Meta para
          WhatsApp Business — reduzindo os riscos de bloqueio que aparecem
          quando o atendimento cresce em cima de um número pessoal, sem suporte
          a múltiplos atendentes nem histórico centralizado.
        </p>
        <ul className="space-y-3">
          {PONTOS.map((p) => (
            <li key={p} className="flex items-start gap-3">
              <ShieldCheck className="mt-0.5 h-5 w-5 flex-shrink-0 text-cyan-600" />
              <span className="text-gray-700">{p}</span>
            </li>
          ))}
        </ul>
        <p className="mt-6 text-sm text-gray-400">
          Nenhuma plataforma pode garantir zero bloqueios — a Meta define as
          próprias regras. O que a estrutura oficial reduz é o risco de usar o
          WhatsApp fora do que ela recomenda.
        </p>
      </div>

      <div className="relative mx-auto w-full max-w-lg">
        <div className="relative aspect-[4/3] overflow-hidden rounded-2xl border border-gray-200 shadow-xl">
          <Image
            src="/imgs/crm-whatsapp-ia/whatsapp-api-oficial.png"
            alt="Tela real da plataforma: conectar o WhatsApp seguindo a estrutura oficial (QR Code ou WhatsApp Business API)"
            fill
            sizes="(max-width: 768px) 100vw, 32rem"
            className="object-cover object-top"
          />
        </div>
        <div className="absolute -bottom-6 -left-6 hidden max-w-[13rem] rounded-xl border border-gray-200 bg-white p-4 shadow-lg sm:block">
          <p className="text-sm font-semibold text-navy-900">
            Tela real da plataforma
          </p>
          <p className="mt-1 text-xs text-gray-500">
            Conexão por QR Code ou WhatsApp Business API, no seu ritmo.
          </p>
        </div>
      </div>
    </div>
  );
}
