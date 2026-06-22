"use client";

import { useState } from "react";
import Link from "next/link";
import Image from "next/image";
import { Menu, X } from "lucide-react";

const navigation = [
  { name: "Início", href: "/" },
  { name: "Gestão de Tráfego", href: "/servicos/gestor-trafego" },
  { name: "Desenvolvimento", href: "/servicos/desenvolvimento-moderno" },
  { name: "WordPress", href: "/servicos/wordpress" },
  { name: "Portfólio", href: "/portfolio" },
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
            <Image
              src="/logo-leadforge.png"
              alt="LeadForge Digital"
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
              href="/#contato"
              className="rounded-lg bg-gradient-to-r from-orange-500 to-orange-400 px-4 py-2 text-sm font-semibold text-white shadow-sm transition-transform hover:scale-[1.03]"
            >
              Fale conosco
            </Link>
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
                href="/#contato"
                onClick={() => setMobileMenuOpen(false)}
                className="rounded-lg bg-gradient-to-r from-orange-500 to-orange-400 px-4 py-2 text-center text-sm font-semibold text-white"
              >
                Fale conosco
              </Link>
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
