"use client";

import {
  useEffect,
  useRef,
  useState,
  type MouseEvent,
  type ReactNode,
} from "react";
import Link from "next/link";
import Image from "next/image";
import { usePathname } from "next/navigation";
import { ChevronDown, Menu, X, UserCircle } from "lucide-react";
import { LeadCtaButton } from "../shared/LeadCtaButton";
import { SiteAnnouncement } from "../shared/SiteAnnouncement";
import { SectionLink } from "../shared/SectionLink";
import { LEGISPRO_LOGIN_URL, painelUrl } from "../../utils/painel-url";

// Só páginas: cada item é uma URL própria (`/contato`), nunca uma âncora
// da home (`/#contato`). "Início" não está aqui: é o toggler abaixo.
const navigation = [
  { name: "WhatsApp IA", href: "/crm-whatsapp-ia" },
  { name: "Diagnóstico", href: "/diagnostico" },
  { name: "Sobre", href: "/sobre" },
  { name: "Contato", href: "/contato" },
];

// Seções da home, no toggler de "Início", na ordem em que estão na página.
// O clique rola até a seção sem "#" na URL; fora da home, abre a home e rola.
const homeSections = [
  { name: "Soluções", section: "solucoes" },
  { name: "Cases", section: "cases" },
  { name: "Pacotes", section: "pacotes" },
  { name: "Gerador de bio", section: "gerador-de-bio" },
  { name: "Como funciona", section: "como-funciona" },
  { name: "Dúvidas", section: "faq" },
];

// Telas de entrada dos produtos. O acesso da equipe da LeadForge (sistema
// interno) existe, mas não é o principal: fica por último, em texto menor.
// `externo`: o login fica em outro domínio (app do Legispro).
const entradas = [
  {
    nome: "LeadForge Flow",
    detalhe: "Gestão comercial (CRM)",
    href: painelUrl("/login?produto=flow"),
    externo: false,
  },
  {
    nome: "Legispro",
    detalhe: "Gestão para advocacia",
    href: LEGISPRO_LOGIN_URL,
    externo: true,
  },
] as const;
const ENTRADA_EQUIPE = {
  nome: "Acesso da equipe LeadForge",
  href: painelUrl("/login"),
};

/** Entrada de outro domínio é `<a>` comum, na mesma aba, sem o router. */
function EntradaLink({
  href,
  externo,
  className,
  onClick,
  children,
}: {
  href: string;
  externo: boolean;
  className: string;
  onClick: () => void;
  children: ReactNode;
}) {
  if (externo) {
    return (
      <a href={href} className={className} onClick={onClick}>
        {children}
      </a>
    );
  }
  return (
    <Link href={href} className={className} onClick={onClick}>
      {children}
    </Link>
  );
}

/** Cor dos links: clara sobre o hero escuro (cabeçalho transparente). */
function linkClassFor(transparent: boolean) {
  return transparent
    ? "text-sm font-medium text-white/85 transition-colors hover:text-white"
    : "text-sm font-medium text-navy-800 transition-colors hover:text-cyan-600 dark:text-zinc-300 dark:hover:text-cyan-400";
}

/** "Página inicial": já na home, volta ao topo em vez de recarregar. */
function useIrParaInicio(onDone?: () => void) {
  const pathname = usePathname();
  return (e: MouseEvent<HTMLAnchorElement>) => {
    onDone?.();
    if (pathname === "/") {
      e.preventDefault();
      window.scrollTo({ top: 0, behavior: "smooth" });
    }
  };
}

/** Toggler "Início" do desktop: abre a página inicial e as seções da home. */
function InicioMenu({ transparent }: { transparent: boolean }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const irParaInicio = useIrParaInicio(() => setOpen(false));

  useEffect(() => {
    if (!open) return;
    function fecharFora(e: globalThis.MouseEvent) {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    }
    function fecharEsc(e: KeyboardEvent) {
      if (e.key === "Escape") setOpen(false);
    }
    document.addEventListener("mousedown", fecharFora);
    document.addEventListener("keydown", fecharEsc);
    return () => {
      document.removeEventListener("mousedown", fecharFora);
      document.removeEventListener("keydown", fecharEsc);
    };
  }, [open]);

  const itemClass =
    "block rounded-lg px-3 py-2 text-sm font-medium text-navy-800 transition-colors hover:bg-navy-50 hover:text-cyan-600 dark:text-zinc-300 dark:hover:bg-white/5 dark:hover:text-cyan-400";

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        aria-expanded={open}
        aria-controls="menu-inicio"
        onClick={() => setOpen((v) => !v)}
        className={`flex items-center gap-1 ${linkClassFor(transparent)}`}
      >
        Início
        <ChevronDown
          className={`h-4 w-4 transition-transform ${open ? "rotate-180" : ""}`}
          aria-hidden
        />
      </button>
      {open && (
        <ul
          id="menu-inicio"
          className="absolute left-0 top-full mt-3 w-52 rounded-xl border border-navy-900/10 bg-white p-2 shadow-lg dark:border-white/10 dark:bg-navy-950"
        >
          <li>
            <Link href="/" onClick={irParaInicio} className={itemClass}>
              Página inicial
            </Link>
          </li>
          <li
            role="separator"
            className="my-1 border-t border-navy-900/10 dark:border-white/10"
          />
          {homeSections.map((item) => (
            <li key={item.section}>
              <SectionLink
                href="/"
                section={item.section}
                onClick={() => setOpen(false)}
                className={itemClass}
              >
                {item.name}
              </SectionLink>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** "Entrar": escolhe o produto (Flow ou Legispro); equipe interna por último. */
function EntrarMenu({ transparent }: { transparent: boolean }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    function fecharFora(e: globalThis.MouseEvent) {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    }
    function fecharEsc(e: KeyboardEvent) {
      if (e.key === "Escape") setOpen(false);
    }
    document.addEventListener("mousedown", fecharFora);
    document.addEventListener("keydown", fecharEsc);
    return () => {
      document.removeEventListener("mousedown", fecharFora);
      document.removeEventListener("keydown", fecharEsc);
    };
  }, [open]);

  const itemClass =
    "block rounded-lg px-3 py-2 text-sm text-navy-800 transition-colors hover:bg-navy-50 hover:text-cyan-600 dark:text-zinc-300 dark:hover:bg-white/5 dark:hover:text-cyan-400";

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        aria-expanded={open}
        aria-controls="menu-entrar"
        onClick={() => setOpen((v) => !v)}
        className={`flex items-center gap-1.5 rounded-lg border px-3 py-2 text-sm font-medium transition-colors ${
          transparent
            ? "border-white/30 text-white hover:border-white/60 hover:bg-white/10"
            : "border-navy-200 text-navy-700 hover:border-navy-400 hover:text-navy-900"
        }`}
      >
        <UserCircle className="h-4 w-4" aria-hidden />
        Entrar
        <ChevronDown
          className={`h-4 w-4 transition-transform ${open ? "rotate-180" : ""}`}
          aria-hidden
        />
      </button>
      {open && (
        <ul
          id="menu-entrar"
          className="absolute right-0 top-full mt-3 w-64 rounded-xl border border-navy-900/10 bg-white p-2 shadow-lg dark:border-white/10 dark:bg-navy-950"
        >
          {entradas.map((e) => (
            <li key={e.nome}>
              <EntradaLink
                href={e.href}
                externo={e.externo}
                onClick={() => setOpen(false)}
                className={itemClass}
              >
                <span className="block font-semibold">{e.nome}</span>
                <span className="block text-xs text-navy-600 dark:text-zinc-400">
                  {e.detalhe}
                </span>
              </EntradaLink>
            </li>
          ))}
          <li
            role="separator"
            className="my-1 border-t border-navy-900/10 dark:border-white/10"
          />
          <li>
            <Link
              href={ENTRADA_EQUIPE.href}
              onClick={() => setOpen(false)}
              className="block rounded-lg px-3 py-1.5 text-xs text-navy-600 transition-colors hover:bg-navy-50 hover:text-navy-900 dark:text-zinc-400 dark:hover:bg-white/5"
            >
              {ENTRADA_EQUIPE.nome}
            </Link>
          </li>
        </ul>
      )}
    </div>
  );
}

function HeaderHomeComponent() {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [mobileInicioOpen, setMobileInicioOpen] = useState(false);
  const irParaInicioMobile = useIrParaInicio(() => setMobileMenuOpen(false));
  const pathname = usePathname();
  const [scrolled, setScrolled] = useState(false);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 16);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  // Home: transparente sobre o hero escuro enquanto está no topo. Ao rolar ou
  // abrir o menu do celular, volta ao fundo claro com blur das outras páginas.
  const transparent = pathname === "/" && !scrolled && !mobileMenuOpen;

  return (
    <>
      <header
        className={`fixed top-0 z-50 w-full border-b transition-colors duration-300 ${
          transparent
            ? "border-transparent bg-transparent"
            : "border-navy-900/10 bg-white/80 backdrop-blur-md dark:border-white/10 dark:bg-navy-950/80"
        }`}
      >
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
              <span
                className={`text-lg font-extrabold tracking-tight transition-colors ${
                  transparent ? "text-white" : "text-navy-900 dark:text-white"
                }`}
              >
                LeadForge{" "}
                <span className="bg-gradient-to-r from-orange-500 to-orange-400 bg-clip-text text-transparent">
                  Digital
                </span>
              </span>
            </Link>

            {/* Desktop Navigation */}
            <div className="hidden items-center gap-7 md:flex">
              <InicioMenu transparent={transparent} />
              {navigation.map((item) => (
                <Link
                  key={item.name}
                  href={item.href}
                  className={linkClassFor(transparent)}
                >
                  {item.name}
                </Link>
              ))}
              <EntrarMenu transparent={transparent} />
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
              className={`rounded-md p-2 md:hidden ${
                transparent
                  ? "text-white hover:bg-white/10"
                  : "text-navy-800 hover:bg-navy-50 dark:text-zinc-300 dark:hover:bg-white/5"
              }`}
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
                <div>
                  <button
                    type="button"
                    aria-expanded={mobileInicioOpen}
                    aria-controls="menu-inicio-mobile"
                    onClick={() => setMobileInicioOpen((v) => !v)}
                    className="flex w-full items-center justify-between text-base font-medium text-navy-800 transition-colors hover:text-cyan-600 dark:text-zinc-300 dark:hover:text-cyan-400"
                  >
                    Início
                    <ChevronDown
                      className={`h-5 w-5 transition-transform ${mobileInicioOpen ? "rotate-180" : ""}`}
                      aria-hidden
                    />
                  </button>
                  {mobileInicioOpen && (
                    <div
                      id="menu-inicio-mobile"
                      className="mt-3 flex flex-col space-y-3 border-l-2 border-orange-400/60 pl-4"
                    >
                      <Link
                        href="/"
                        onClick={irParaInicioMobile}
                        className="text-base text-navy-700 transition-colors hover:text-cyan-600 dark:text-zinc-400 dark:hover:text-cyan-400"
                      >
                        Página inicial
                      </Link>
                      {homeSections.map((item) => (
                        <SectionLink
                          key={item.section}
                          href="/"
                          section={item.section}
                          onClick={() => setMobileMenuOpen(false)}
                          className="text-base text-navy-700 transition-colors hover:text-cyan-600 dark:text-zinc-400 dark:hover:text-cyan-400"
                        >
                          {item.name}
                        </SectionLink>
                      ))}
                    </div>
                  )}
                </div>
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
                <div className="rounded-lg border border-navy-200 p-2">
                  <p className="flex items-center gap-2 px-2 py-1 text-xs font-semibold uppercase tracking-wide text-navy-600">
                    <UserCircle className="h-4 w-4" aria-hidden />
                    Entrar
                  </p>
                  {entradas.map((e) => (
                    <EntradaLink
                      key={e.nome}
                      href={e.href}
                      externo={e.externo}
                      onClick={() => setMobileMenuOpen(false)}
                      className="block rounded-md px-2 py-2 text-sm font-semibold text-navy-800 hover:bg-navy-50"
                    >
                      {e.nome}
                      <span className="block text-xs font-normal text-navy-600">
                        {e.detalhe}
                      </span>
                    </EntradaLink>
                  ))}
                  <Link
                    href={ENTRADA_EQUIPE.href}
                    onClick={() => setMobileMenuOpen(false)}
                    className="block px-2 py-1.5 text-xs text-navy-600 hover:text-navy-900"
                  >
                    {ENTRADA_EQUIPE.nome}
                  </Link>
                </div>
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
      {/* Feature-044: anúncio "Todas as páginas do site" (Gestão SaaS). */}
      <SiteAnnouncement />
    </>
  );
}

// Preferir default export para evitar edge-cases de interop em Client Components.
export default HeaderHomeComponent;
export { HeaderHomeComponent as HeaderHome };
