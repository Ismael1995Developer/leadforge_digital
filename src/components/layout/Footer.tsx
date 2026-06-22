import Link from "next/link";
import Image from "next/image";
import { Instagram, Linkedin, Mail, Lock } from "lucide-react";
import { CookiePreferences } from "../../features/cookies/components";

const footerLinks = {
  servicos: [
    { name: "Gestão de Tráfego", href: "/servicos/gestor-trafego" },
    { name: "Desenvolvimento Web", href: "/servicos/desenvolvimento-moderno" },
    { name: "Sites WordPress", href: "/servicos/wordpress" },
  ],
  links: [
    { name: "Início", href: "/" },
    { name: "Portfólio", href: "/portfolio" },
    { name: "Contato", href: "/#contato" },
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
              <Image
                src="/logo-leadforge.png"
                alt="LeadForge Digital"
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
            <p className="mb-6 max-w-sm text-navy-100/70">
              Agência de marketing e desenvolvimento: geração de leads, gestão
              de tráfego, criação de sites e automações para transformar
              presença digital em resultado.
            </p>
            <div className="flex space-x-4">
              <a
                href="https://www.instagram.com/"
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
                href="mailto:contato@ismaelcode.dev.br"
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
            <Link
              href="/#contato"
              className="inline-flex rounded-lg bg-gradient-to-r from-orange-500 to-orange-400 px-4 py-2 text-sm font-semibold text-white transition-transform hover:scale-[1.03]"
            >
              Falar agora
            </Link>
          </div>
        </div>

        {/* Bottom bar */}
        <div className="mt-12 border-t border-white/10 pt-8">
          <div className="flex flex-col items-center justify-between md:flex-row">
            <div className="mb-4 flex items-center gap-3 text-sm text-navy-100/60 md:mb-0">
              <span>
                © {new Date().getFullYear()} LeadForge Digital. Todos os
                direitos reservados.
              </span>
              <Link
                href="/login"
                className="text-navy-100/20 transition-colors hover:text-navy-100/50"
                aria-label="Acesso administrativo"
              >
                <Lock className="h-3 w-3" />
              </Link>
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
