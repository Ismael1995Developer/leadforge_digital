"use client";

import { useState, useEffect } from "react";
import Link from "next/link";
import { Menu, X, Code2, Heart } from "lucide-react";

const navigation = [
  { name: "Início", href: "/", anchor: false },
  { name: "Criação de Sites", href: "/criacao-de-sites", anchor: false },
  { name: "Serviços de Dev", href: "/servicos-dev", anchor: false },
  { name: "Portfólio", href: "/portfolio", anchor: false },
  { name: "Sobre", href: "/portfolio/sobre", anchor: false },
  { name: "Contato", href: "/portfolio/contato", anchor: false },
];

function HeaderHomeComponent() {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [userName, setUserName] = useState<string | null>(null);

  useEffect(() => {
    if (typeof window !== "undefined") {
      const savedName = localStorage.getItem("userName");
      if (savedName) {
        setUserName(savedName);
      }
    }
  }, []);

  const handleLinkClick = (href: string, e?: React.MouseEvent) => {
    if (e) {
      e.preventDefault();
    }
    setMobileMenuOpen(false);
    if (href.startsWith("#")) {
      // Se já estamos na home, fazer scroll suave
      if (window.location.pathname === "/") {
        const element = document.querySelector(href);
        if (element) {
          const headerOffset = 80; // Altura do header fixo
          const elementPosition = element.getBoundingClientRect().top;
          const offsetPosition =
            elementPosition + window.pageYOffset - headerOffset;

          window.scrollTo({
            top: offsetPosition,
            behavior: "smooth",
          });
        }
      } else {
        // Se estamos em outra página, navegar para a home com a âncora
        window.location.href = `/${href}`;
      }
    }
  };

  return (
    <header className="fixed top-0 w-full bg-white/80 dark:bg-zinc-900/80 backdrop-blur-md border-b border-zinc-200 dark:border-zinc-700 z-50">
      <nav className="container mx-auto px-4 sm:px-6 lg:px-8">
        <div className="flex items-center justify-between h-16">
          {/* Logo */}
          <Link href="/" className="flex items-center space-x-2 group">
            <div className="relative">
              <Code2 className="h-8 w-8 text-indigo-600 dark:text-indigo-400 transition-transform group-hover:scale-110" />
              <Heart className="h-3 w-3 text-red-500 absolute -top-1 -right-1 animate-pulse" />
            </div>
            <span className="text-xl font-bold text-zinc-900 dark:text-white">
              José Ismael
            </span>
          </Link>

          {/* Desktop Navigation */}
          <div className="hidden md:flex items-center space-x-8">
            {navigation.map((item) =>
              item.anchor ? (
                <a
                  key={item.name}
                  href={item.href}
                  onClick={(e) => handleLinkClick(item.href, e)}
                  className="text-sm font-medium text-zinc-700 dark:text-zinc-300 hover:text-indigo-600 dark:hover:text-indigo-400 transition-colors cursor-pointer"
                >
                  {item.name}
                </a>
              ) : (
                <Link
                  key={item.name}
                  href={item.href}
                  className="text-sm font-medium text-zinc-700 dark:text-zinc-300 hover:text-indigo-600 dark:hover:text-indigo-400 transition-colors"
                  onClick={() => setMobileMenuOpen(false)}
                >
                  {item.name}
                </Link>
              ),
            )}
            {userName && (
              <span className="text-sm text-zinc-500 dark:text-zinc-400">
                Olá, {userName}! 👋
              </span>
            )}
          </div>

          {/* Mobile menu button */}
          <button
            type="button"
            className="md:hidden p-2 rounded-md text-zinc-700 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800"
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
          <div className="md:hidden py-4 border-t border-zinc-200 dark:border-zinc-700">
            <div className="flex flex-col space-y-4">
              {navigation.map((item) =>
                item.anchor ? (
                  <a
                    key={item.name}
                    href={item.href}
                    onClick={(e) => handleLinkClick(item.href, e)}
                    className="text-base font-medium text-zinc-700 dark:text-zinc-300 hover:text-indigo-600 dark:hover:text-indigo-400 transition-colors cursor-pointer"
                  >
                    {item.name}
                  </a>
                ) : (
                  <Link
                    key={item.name}
                    href={item.href}
                    className="text-base font-medium text-zinc-700 dark:text-zinc-300 hover:text-indigo-600 dark:hover:text-indigo-400 transition-colors"
                    onClick={() => setMobileMenuOpen(false)}
                  >
                    {item.name}
                  </Link>
                ),
              )}
              {userName && (
                <span className="text-sm text-zinc-500 dark:text-zinc-400 pt-2 border-t border-zinc-200 dark:border-zinc-700">
                  Olá, {userName}! 👋
                </span>
              )}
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
