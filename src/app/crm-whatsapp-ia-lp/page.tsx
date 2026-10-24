import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { CrmWhatsappIaBody } from "@website/components/plataforma/CrmWhatsappIaBody";

const PAGE_PATH = "/crm-whatsapp-ia-lp";

/**
 * Variante da LP para tráfego pago (Meta Ads): sem menu de navegação nem
 * links de saída, foco único em iniciar o trial. `noindex, nofollow` para
 * não competir com /crm-whatsapp-ia no SEO (ver Tarefa 6 do briefing).
 */
// <ProvaSocial /> (dentro de CrmWhatsappIaBody) lê do banco — mesma razão
// de force-dynamic da página /crm-whatsapp-ia.
export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "CRM com IA no WhatsApp: Atenda e Venda 24h",
  description:
    "Atenda no WhatsApp com inteligência artificial e CRM integrados. A IA responde, qualifica leads 24h e preenche o CRM sozinha. Teste 7 dias grátis.",
  alternates: { canonical: PAGE_PATH },
  robots: { index: false, follow: false },
};

export default function CrmWhatsappIaLpPage() {
  return (
    <>
      {/* Header minimalista: só a marca, sem navegação — nenhuma rota de fuga. */}
      <header className="w-full border-b border-navy-900/10 bg-white/90 backdrop-blur-md">
        <div className="mx-auto flex h-16 max-w-7xl items-center px-4 sm:px-6 lg:px-8">
          <span
            className="flex items-center gap-2.5"
            aria-label="LeadForge Digital"
          >
            <Image
              src="/logo-leadforge.png"
              alt=""
              width={40}
              height={40}
              priority
              className="h-10 w-10 object-contain"
            />
            <span className="text-lg font-extrabold tracking-tight text-navy-900">
              LeadForge{" "}
              <span className="bg-gradient-to-r from-orange-500 to-orange-400 bg-clip-text text-transparent">
                Digital
              </span>
            </span>
          </span>
        </div>
      </header>

      <CrmWhatsappIaBody ctaOrigin="crm-whatsapp-ia-lp" />

      {/* Footer minimalista: só o legalmente obrigatório (privacidade/termos). */}
      <footer className="border-t border-white/10 bg-navy-950 py-8 text-center text-xs text-navy-100/60">
        <p>
          © {new Date().getFullYear()} LeadForge Digital. Todos os direitos
          reservados.
        </p>
        <div className="mt-3 flex justify-center gap-6">
          <Link
            href="/politicas/privacidade"
            className="transition-colors hover:text-cyan-400"
          >
            Política de Privacidade
          </Link>
          <Link
            href="/politicas/termos"
            className="transition-colors hover:text-cyan-400"
          >
            Termos de Uso
          </Link>
        </div>
      </footer>
    </>
  );
}
