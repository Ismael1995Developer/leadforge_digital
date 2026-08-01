"use client";

import { useState } from "react";
import Link from "next/link";
import Image from "next/image";
import { Menu, X, UserCircle } from "lucide-react";
import { LeadCtaButton } from "../shared/LeadCtaButton";

const navigation = [
  { name: "Início", href: "/" },
  { name: "Soluções", href: "/#solucoes" },
  { name: "WhatsApp IA", href: "/crm-whatsapp-ia" },
  { name: "Diagnóstico", href: "/diagnostico" },
  { name: "Pacotes", href: "/#pacotes" },
  { name: "Cases", href: "/#cases" },
  { name: "Contato", href: "/#contato" },
];

function HeaderHomeComponent() {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  return (
    <header className="fixed top-0 z-50 w-full border-b border-navy-900/10 bg-white/80 backdrop-blur-md dark:border-white/10 dark:bg-navy-950/80">
      <nav className="container mx-auto px-4 sm:px-6 lg:px-8">
        <div className="flex h-16 items-center justify-between">
          {/* Logo */}
          <Link href="/" className="group flex items-center gap-2.5">
            {/* alt vazio: o nome "LeadForge Digital" já vem no <span> ao lado.
                Com alt preenchido, o leitor de tela anunciava o nome duas
                vezes no mesmo link. */}
            <Image
              src="/logo-leadforge.png"
              alt=""
              width={40}
              height={40}
              priority
              className="h-10 w-10 object-contain transition-transform group-hover:scale-105"
            />
            <span className="text-lg font-extrabold tracking-tight text-navy-900 dark:text-white">
              LeadForge{" "}
              <span className="bg-gradient-to-r from-orange-500 to-orange-400 bg-clip-text text-transparent">
                Digital
              </span>
            </span>
          </Link>

          {/* Desktop Navigation */}
          <div className="hidden items-center gap-7 md:flex">
            {navigation.map((item) => (
              <Link
                key={item.name}
                href={item.href}
                className="text-sm font-medium text-navy-800 transition-colors hover:text-cyan-600 dark:text-zinc-300 dark:hover:text-cyan-400"
              >
                {item.name}
              </Link>
            ))}
            <Link
              href="/login"
              className="flex items-center gap-1.5 rounded-lg border border-navy-200 px-3 py-2 text-sm font-medium text-navy-700 transition-colors hover:border-navy-400 hover:text-navy-900"
              aria-label="Área restrita"
            >
              <UserCircle className="h-4 w-4" />
              Entrar
            </Link>
            <LeadCtaButton
              origin="Header"
              className="rounded-lg bg-gradient-to-r from-orange-500 to-orange-400 px-4 py-2 text-sm font-semibold text-white shadow-sm transition-transform hover:scale-[1.03]"
            >
              Fale conosco
            </LeadCtaButton>
          </div>

          {/* Mobile menu button */}
          <button
            type="button"
            aria-label="Abrir menu"
            className="rounded-md p-2 text-navy-800 hover:bg-navy-50 dark:text-zinc-300 dark:hover:bg-white/5 md:hidden"
            onClick={() => setMobileMenuOpen(!mobileMenuOpen)}
          >
            {mobileMenuOpen ? (
              <X className="h-6 w-6" />
            ) : (
              <Menu className="h-6 w-6" />
            )}
          </button>
        </div>

        {/* Mobile Navigation */}
        {mobileMenuOpen && (
          <div className="border-t border-navy-900/10 py-4 dark:border-white/10 md:hidden">
            <div className="flex flex-col space-y-4">
              {navigation.map((item) => (
                <Link
                  key={item.name}
                  href={item.href}
                  className="text-base font-medium text-navy-800 transition-colors hover:text-cyan-600 dark:text-zinc-300 dark:hover:text-cyan-400"
                  onClick={() => setMobileMenuOpen(false)}
                >
                  {item.name}
                </Link>
              ))}
              <Link
                href="/login"
                onClick={() => setMobileMenuOpen(false)}
                className="flex items-center justify-center gap-2 rounded-lg border border-navy-200 px-4 py-2 text-sm font-medium text-navy-700 hover:border-navy-400"
              >
                <UserCircle className="h-4 w-4" />
                Entrar
              </Link>
              <LeadCtaButton
                origin="Header (mobile)"
                onClick={() => setMobileMenuOpen(false)}
                className="rounded-lg bg-gradient-to-r from-orange-500 to-orange-400 px-4 py-2 text-center text-sm font-semibold text-white"
              >
                Fale conosco
              </LeadCtaButton>
            </div>
          </div>
        )}
      </nav>
    </header>
  );
}

// Preferir default export para evitar edge-cases de interop em Client Components.
export default HeaderHomeComponent;
export { HeaderHomeComponent as HeaderHome };
