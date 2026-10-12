"use client";

/**
 * Link para uma seção da página SEM "#" na URL.
 *
 * O site usava âncoras (`/#contato`, `#planos`): o fragmento ficava na barra
 * de endereço, ia junto quando o link era compartilhado e aparecia como URL
 * própria em ferramentas de SEO e de análise. Aqui o `href` é só o caminho da
 * página (o que crawler e "abrir em nova aba" veem) e a rolagem até a seção
 * é feita no clique:
 * - mesma página → rola direto;
 * - outra página → guarda a seção, navega e `PendingSectionScroll` rola ao
 *   chegar.
 * Sem `section`, é um `Link` comum — dá para usar o mesmo componente numa
 * lista que mistura páginas e seções (ex.: menu do cabeçalho).
 */

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, type ComponentProps, type MouseEvent } from "react";

const PENDING_SECTION_KEY = "lf:secao-pendente";

/** Rola até o elemento com esse id. Devolve false se ele não existe. */
export function scrollToSection(id: string): boolean {
  const el = document.getElementById(id);
  if (!el) return false;
  const reduceMotion = window.matchMedia?.(
    "(prefers-reduced-motion: reduce)",
  ).matches;
  // `scroll-margin-top` das seções (cabeçalho fixo) vale aqui também.
  el.scrollIntoView({
    behavior: reduceMotion ? "auto" : "smooth",
    block: "start",
  });
  return true;
}

type SectionLinkProps = Omit<ComponentProps<typeof Link>, "href"> & {
  /** Página de destino. Ausente = a página atual. */
  href?: string;
  /** Id da seção. Ausente = link comum para `href`. */
  section?: string;
};

export function SectionLink({
  href,
  section,
  onClick,
  ...props
}: SectionLinkProps) {
  const pathname = usePathname();
  const router = useRouter();
  const target = href ?? pathname ?? "/";

  function handleClick(e: MouseEvent<HTMLAnchorElement>) {
    onClick?.(e);
    if (!section || e.defaultPrevented) return;
    // Nova aba / nova janela: deixa o navegador abrir a página normalmente.
    if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) {
      return;
    }
    e.preventDefault();
    if (target === pathname) {
      scrollToSection(section);
      return;
    }
    try {
      sessionStorage.setItem(PENDING_SECTION_KEY, section);
    } catch {
      // Sem sessionStorage (modo privado restrito): só navega.
    }
    router.push(target);
  }

  return <Link href={target} onClick={handleClick} {...props} />;
}

/**
 * Completa a navegação de um `SectionLink` vindo de outra página: ao trocar de
 * rota, rola até a seção guardada. Montado uma vez no layout raiz.
 */
export function PendingSectionScroll() {
  const pathname = usePathname();

  useEffect(() => {
    let section: string | null = null;
    try {
      section = sessionStorage.getItem(PENDING_SECTION_KEY);
      if (section) sessionStorage.removeItem(PENDING_SECTION_KEY);
    } catch {
      return;
    }
    if (!section) return;

    // A navegação do Next rola para o topo depois de renderizar; tenta por
    // alguns quadros até a seção existir e a rolagem dele ter passado.
    let frames = 0;
    let raf = 0;
    const tryScroll = () => {
      frames += 1;
      if (frames > 2 && scrollToSection(section!)) return;
      if (frames < 60) raf = requestAnimationFrame(tryScroll);
    };
    raf = requestAnimationFrame(tryScroll);
    return () => cancelAnimationFrame(raf);
  }, [pathname]);

  return null;
}
