import Link from "next/link";
import Image from "next/image";
import { Instagram, Linkedin, Mail } from "lucide-react";
import { CookiePreferences } from "../../features/cookies/components";
import { LeadCtaButton } from "../shared/LeadCtaButton";
import { EMPRESA } from "@backend/lib/site";

const footerLinks = {
  // Âncoras descritivas: "Gestão de tráfego pago" comunica o serviço a quem
  // navega e ao buscador melhor do que o rótulo genérico anterior.
  servicos: [
    { name: "Gestão de tráfego pago", href: "/servicos/gestor-trafego" },
    {
      name: "Criação de sites e landing pages",
      href: "/servicos/desenvolvimento-moderno",
    },
    { name: "Sites em WordPress", href: "/servicos/wordpress" },
    { name: "LeadForge Flow: CRM e gestão comercial", href: "/leadforge-flow" },
    { name: "Legispro: gestão para advocacia", href: "/legispro" },
    { name: "CRM com WhatsApp e IA", href: "/crm-whatsapp-ia" },
    { name: "Todos os serviços", href: "/servicos" },
  ],
  links: [
    { name: "Início", href: "/" },
    { name: "Sobre a LeadForge", href: "/sobre" },
    { name: "Portfólio", href: "/portfolio" },
    { name: "Diagnóstico digital gratuito", href: "/diagnostico" },
    // Página própria — antes era a âncora "/#contato" da home.
    { name: "Contato", href: "/contato" },
  ],
  legal: [
    { name: "Política de Privacidade", href: "/politicas/privacidade" },
    { name: "Termos de Uso", href: "/politicas/termos" },
    { name: "Política de Cookies", href: "/politicas/cookies" },
  ],
};

export function Footer() {
  return (
    <footer className="bg-navy-950 text-white">
      <div className="mx-auto max-w-7xl px-4 py-12 sm:px-6 lg:px-8">
        <div className="grid gap-8 md:grid-cols-2 lg:grid-cols-4">
          {/* Logo e descrição */}
          <div className="lg:col-span-1">
            <Link href="/" className="mb-4 flex items-center gap-2.5">
              {/* alt vazio: o nome já aparece no <span> ao lado, no mesmo link. */}
              <Image
                src="/logo-leadforge.png"
                alt=""
                width={40}
                height={40}
                className="h-10 w-10 object-contain"
              />
              <span className="text-xl font-extrabold">
                LeadForge{" "}
                <span className="bg-gradient-to-r from-orange-500 to-orange-400 bg-clip-text text-transparent">
                  Digital
                </span>
              </span>
            </Link>
            <p className="mb-4 max-w-sm text-navy-100/70">
              Agência de marketing e desenvolvimento: geração de leads, gestão
              de tráfego, criação de sites e automações para transformar
              presença digital em resultado.
            </p>
            <p className="mb-6 max-w-sm text-sm text-navy-100/60">
              {EMPRESA.enderecoExibicao}
            </p>
            <div className="flex space-x-4">
              <a
                href="https://www.instagram.com/leadforge_digitalbrasil/"
                target="_blank"
                rel="noopener noreferrer"
                className="text-navy-100/70 transition-colors hover:text-cyan-400"
                aria-label="Instagram"
              >
                <Instagram className="h-5 w-5" />
              </a>
              <a
                href="https://www.linkedin.com/in/joseismaelcorreia/"
                target="_blank"
                rel="noopener noreferrer"
                className="text-navy-100/70 transition-colors hover:text-cyan-400"
                aria-label="LinkedIn"
              >
                <Linkedin className="h-5 w-5" />
              </a>
              <a
                href={`mailto:${EMPRESA.email}`}
                className="text-navy-100/70 transition-colors hover:text-cyan-400"
                aria-label="E-mail"
              >
                <Mail className="h-5 w-5" />
              </a>
            </div>
          </div>

          {/* Serviços */}
          <div>
            <h3 className="mb-4 text-lg font-semibold">Serviços</h3>
            <ul className="space-y-2">
              {footerLinks.servicos.map((link) => (
                <li key={link.name}>
                  <Link
                    href={link.href}
                    className="text-navy-100/70 transition-colors hover:text-cyan-400"
                  >
                    {link.name}
                  </Link>
                </li>
              ))}
            </ul>
          </div>

          {/* Links */}
          <div>
            <h3 className="mb-4 text-lg font-semibold">Navegação</h3>
            <ul className="space-y-2">
              {footerLinks.links.map((link) => (
                <li key={link.name}>
                  <Link
                    href={link.href}
                    className="text-navy-100/70 transition-colors hover:text-cyan-400"
                  >
                    {link.name}
                  </Link>
                </li>
              ))}
            </ul>
          </div>

          {/* Contato */}
          <div>
            <h3 className="mb-4 text-lg font-semibold">Vamos conversar?</h3>
            <p className="mb-6 text-navy-100/70">
              Pronto para crescer no digital? Fale com a gente e receba um
              diagnóstico do seu momento.
            </p>
            <LeadCtaButton
              origin="Footer"
              className="inline-flex rounded-lg bg-gradient-to-r from-orange-500 to-orange-400 px-4 py-2 text-sm font-semibold text-white transition-transform hover:scale-[1.03]"
            >
              Falar agora
            </LeadCtaButton>
          </div>
        </div>

        {/* Bottom bar */}
        <div className="mt-12 border-t border-white/10 pt-8">
          <div className="flex flex-col items-center justify-between md:flex-row">
            <div className="mb-4 text-sm text-navy-100/60 md:mb-0">
              © {new Date().getFullYear()} LeadForge Digital. Todos os direitos
              reservados.
            </div>
            <div className="flex flex-col items-center gap-4 sm:flex-row">
              <div className="flex space-x-6">
                {footerLinks.legal.map((link) => (
                  <Link
                    key={link.name}
                    href={link.href}
                    className="text-sm text-navy-100/60 transition-colors hover:text-cyan-400"
                  >
                    {link.name}
                  </Link>
                ))}
              </div>
              <CookiePreferences />
            </div>
          </div>
        </div>
      </div>
    </footer>
  );
}
