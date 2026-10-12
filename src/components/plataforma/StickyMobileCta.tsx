"use client";

import { useEffect, useState } from "react";
import { ArrowRight } from "lucide-react";
import { SectionLink } from "../shared/SectionLink";
import { PLATAFORMA } from "../../content/plataforma";

const SCROLL_THRESHOLD = 0.4;

/** CTA fixo no mobile, visível a partir de 40% de scroll da página. */
export function StickyMobileCta() {
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    function handleScroll() {
      const scrollable =
        document.documentElement.scrollHeight - window.innerHeight;
      const progress = scrollable > 0 ? window.scrollY / scrollable : 0;
      setVisible(progress > SCROLL_THRESHOLD);
    }
    handleScroll();
    window.addEventListener("scroll", handleScroll, { passive: true });
    return () => window.removeEventListener("scroll", handleScroll);
  }, []);

  return (
    <div
      aria-hidden={!visible}
      className={`fixed inset-x-0 bottom-0 z-40 border-t border-gray-200 bg-white/95 p-3 backdrop-blur-md transition-transform duration-300 md:hidden ${
        visible ? "translate-y-0" : "pointer-events-none translate-y-full"
      }`}
      style={{ paddingBottom: "max(0.75rem, env(safe-area-inset-bottom))" }}
    >
      <SectionLink
        section="planos"
        tabIndex={visible ? 0 : -1}
        className="flex w-full items-center justify-center gap-2 rounded-lg bg-gradient-to-r from-orange-500 to-orange-400 px-5 py-3 text-sm font-semibold text-white shadow-lg"
      >
        Testar {PLATAFORMA.trialDias} dias grátis
        <ArrowRight className="h-4 w-4" />
      </SectionLink>
    </div>
  );
}
