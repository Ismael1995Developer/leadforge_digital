"use client";

import { useEffect, useState } from "react";
import { X } from "lucide-react";
import { ANNOUNCEMENT_FRAME_HEIGHT } from "@backend/lib/saas-announcements/html";
import { SandboxedHtmlFrame } from "@website/components/ui/SandboxedHtmlFrame";

/** O que a rota pública devolve (PublicAnnouncementDTO, só o que usamos). */
interface SiteAnnouncementItem {
  id: string;
  format?: string;
  title: string;
  body: string;
  linkLabel: string | null;
  linkUrl: string | null;
  /** Anúncio em código: documento pronto (com CSP) para o quadro isolado. */
  frameHtml?: string | null;
}

/** Altura fixa do formato; formato desconhecido usa a do cartão. */
function frameHeight(format: string | undefined): number {
  return (
    ANNOUNCEMENT_FRAME_HEIGHT[
      format as keyof typeof ANNOUNCEMENT_FRAME_HEIGHT
    ] ?? ANNOUNCEMENT_FRAME_HEIGHT.CORNER
  );
}

const PRODUCTS = ["leadforge_flow", "erp_juridico"] as const;
const DISMISSED_KEY = "lf-site-anuncio-fechado";

function readDismissed(): string[] {
  try {
    const raw = window.localStorage.getItem(DISMISSED_KEY);
    const list = raw ? (JSON.parse(raw) as unknown) : [];
    return Array.isArray(list) ? list.filter((v) => typeof v === "string") : [];
  } catch {
    return [];
  }
}

function writeDismissed(ids: string[]) {
  try {
    window.localStorage.setItem(DISMISSED_KEY, JSON.stringify(ids.slice(-20)));
  } catch {
    // Sem armazenamento (aba privada): fechar vale só para esta visita.
  }
}

/** Link só https (a rota pública já filtra; aqui é a segunda trava). */
function safeLink(url: string | null): string | null {
  if (!url) return null;
  try {
    return new URL(url).protocol === "https:" ? url : null;
  } catch {
    return null;
  }
}

/**
 * Anúncio "Todas as páginas do site" (Feature-044): o primeiro anúncio no ar
 * com essa posição, de qualquer produto, num aviso flutuante abaixo do
 * cabeçalho. Carrega depois da página (não pesa no SEO nem desloca o
 * conteúdo) e lembra quais o visitante fechou. Anúncio em código aparece no
 * quadro isolado; o antigo, só em texto, segue com título, texto e link.
 */
export function SiteAnnouncement() {
  const [item, setItem] = useState<SiteAnnouncementItem | null>(null);

  useEffect(() => {
    let alive = true;
    const dismissed = new Set(readDismissed());
    Promise.all(
      PRODUCTS.map((produto) =>
        fetch(`/api/public/saas/anuncios/${produto}?posicao=SITE`)
          .then((res) => (res.ok ? res.json() : null))
          .catch(() => null),
      ),
    ).then((bodies) => {
      if (!alive) return;
      const items = bodies.flatMap((body) => {
        const list = (body as { items?: unknown } | null)?.items;
        return Array.isArray(list) ? (list as SiteAnnouncementItem[]) : [];
      });
      setItem(items.find((a) => !dismissed.has(a.id)) ?? null);
    });
    return () => {
      alive = false;
    };
  }, []);

  if (!item) return null;
  const link = safeLink(item.linkUrl);

  const close = () => {
    writeDismissed([...readDismissed(), item.id]);
    setItem(null);
  };

  if (item.frameHtml) {
    return (
      <aside
        aria-label="Aviso"
        className="fixed right-4 top-20 z-40 w-[calc(100%-2rem)] max-w-sm overflow-hidden rounded-xl border border-navy-900/10 bg-white shadow-lg dark:border-white/10 dark:bg-navy-950"
      >
        <SandboxedHtmlFrame
          title={item.title}
          doc={item.frameHtml}
          height={frameHeight(item.format)}
        />
        <button
          type="button"
          aria-label="Fechar aviso"
          onClick={close}
          className="absolute right-1.5 top-1.5 rounded-full bg-white/90 p-1 text-navy-900/70 shadow hover:bg-white hover:text-navy-900 focus-visible:outline focus-visible:outline-2 focus-visible:outline-cyan-600"
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      </aside>
    );
  }

  return (
    <aside
      aria-label="Aviso"
      className="fixed right-4 top-20 z-40 w-[calc(100%-2rem)] max-w-sm rounded-xl border border-navy-900/10 bg-white p-4 text-navy-900 shadow-lg dark:border-white/10 dark:bg-navy-950 dark:text-zinc-100"
    >
      <button
        type="button"
        aria-label="Fechar aviso"
        onClick={close}
        className="absolute right-2 top-2 rounded p-1 text-navy-900/50 hover:bg-navy-900/5 hover:text-navy-900 dark:text-zinc-400 dark:hover:bg-white/10"
      >
        <X className="h-4 w-4" aria-hidden="true" />
      </button>
      <p className="pr-6 text-sm font-semibold">{item.title}</p>
      {item.body ? (
        <p className="mt-1 text-sm text-navy-900/75 dark:text-zinc-300">
          {item.body}
        </p>
      ) : null}
      {link ? (
        <a
          href={link}
          className="mt-3 inline-flex rounded-lg bg-cyan-600 px-3 py-1.5 text-sm font-semibold text-white hover:bg-cyan-700"
        >
          {item.linkLabel || "Saiba mais"}
        </a>
      ) : null}
    </aside>
  );
}
