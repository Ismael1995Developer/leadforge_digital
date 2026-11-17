"use client";

/**
 * Anúncios no `/flow` (Feature-019.7): faixa, cartão de canto e popup, sem
 * atrapalhar o trabalho do cliente.
 *
 * - O servidor já escolhe pelo plano da organização e devolve no máximo um por
 *   formato; aqui só se exibe.
 * - Tudo se dispensa (botão e teclado) e a dispensa vale por usuário.
 * - A faixa fica abaixo do cabeçalho; o cartão no canto inferior direito
 *   (faixa na base em tela estreita); o popup só aparece na Início e fechar
 *   é dispensar (uma vez por usuário).
 * - Texto sempre como texto; link só https, em nova aba.
 * - Falha ao carregar ou ao dispensar nunca interrompe o trabalho: some em
 *   silêncio.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import { X } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/Dialog";
import { SandboxedHtmlFrame } from "@/components/ui/SandboxedHtmlFrame";
import { ANNOUNCEMENT_FRAME_HEIGHT } from "@backend/lib/saas-announcements/html";
import { flowFetch, jsonInit } from "./api";
import type { FlowAnnouncementDTO } from "@backend/lib/saas-announcements/types";

const linkCls =
  "font-medium underline underline-offset-2 focus-visible:outline focus-visible:outline-2";

/**
 * Métrica do anúncio (Feature-038.4): só um contador do dia, sem dado pessoal.
 * Fire-and-forget: falha nunca interrompe o cliente.
 */
function track(id: string, type: "impression" | "click") {
  try {
    void fetch(`/api/public/saas/anuncio-evento/${id}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ type }),
      keepalive: true,
    }).catch(() => undefined);
  } catch {
    // sem rede: segue
  }
}

function AnnouncementLink({ item }: { item: FlowAnnouncementDTO }) {
  if (!item.linkUrl || !item.linkLabel) return null;
  return (
    <a
      href={item.linkUrl}
      target="_blank"
      rel="noopener noreferrer"
      className={linkCls}
      onClick={() => track(item.id, "click")}
    >
      {item.linkLabel}
    </a>
  );
}

/** Imagem do anúncio (rota pública, só raster); decorativa, o texto já diz tudo. */
function AnnouncementImage({
  item,
  className,
}: {
  item: FlowAnnouncementDTO;
  className: string;
}) {
  if (!item.imageUrl) return null;
  return (
    // eslint-disable-next-line @next/next/no-img-element -- imagem pública da API, tamanho livre
    <img src={item.imageUrl} alt="" loading="lazy" className={className} />
  );
}

function CloseButton({
  onClick,
  label,
}: {
  onClick: () => void;
  label: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline focus-visible:outline-2"
    >
      <X className="h-4 w-4" aria-hidden="true" />
    </button>
  );
}

export function FlowAnnouncements() {
  const pathname = usePathname();
  const [items, setItems] = useState<FlowAnnouncementDTO[]>([]);
  const [hidden, setHidden] = useState<ReadonlySet<string>>(new Set());

  useEffect(() => {
    let alive = true;
    (async () => {
      const result = await flowFetch<{ items: FlowAnnouncementDTO[] }>(
        "/api/flow/anuncios",
      );
      if (alive && result.ok && Array.isArray(result.data?.items)) {
        setItems(result.data.items);
      }
    })();
    return () => {
      alive = false;
    };
  }, []);

  const dismiss = useCallback((id: string) => {
    // Some na hora; a gravação é secundária e nunca interrompe o cliente.
    setHidden((prev) => new Set(prev).add(id));
    void flowFetch(`/api/flow/anuncios/${id}/dispensar`, jsonInit("POST"));
  }, []);

  const visible = items.filter((i) => !hidden.has(i.id));
  const strip = visible.find((i) => i.format === "STRIP");
  const corner = visible.find((i) => i.format === "CORNER");
  const modal = visible.find((i) => i.format === "MODAL");

  // Uma impressão por anúncio exibido (o popup só conta na Início).
  const counted = useRef<Set<string>>(new Set());
  const shownIds = [
    strip?.id,
    corner?.id,
    modal && pathname === "/flow" ? modal.id : undefined,
  ].filter((id): id is string => Boolean(id));
  const shownKey = shownIds.join(",");
  useEffect(() => {
    for (const id of shownKey ? shownKey.split(",") : []) {
      if (counted.current.has(id)) continue;
      counted.current.add(id);
      track(id, "impression");
    }
  }, [shownKey]);

  return (
    <>
      {strip ? (
        <section aria-label="Aviso" className="border-b border-border bg-muted">
          <div className="mx-auto flex w-full max-w-6xl items-center justify-between gap-3 px-4 py-2 text-sm">
            {strip.frameHtml ? (
              <SandboxedHtmlFrame
                title={strip.title}
                doc={strip.frameHtml}
                height={ANNOUNCEMENT_FRAME_HEIGHT.STRIP}
                className="min-w-0 flex-1 overflow-hidden rounded-md"
              />
            ) : (
              <p className="flex min-w-0 items-center gap-2">
                <AnnouncementImage
                  item={strip}
                  className="h-8 w-auto shrink-0 rounded"
                />
                <span className="min-w-0">
                  <strong className="font-semibold">{strip.title}</strong>{" "}
                  <span className="whitespace-pre-line">{strip.body}</span>{" "}
                  <AnnouncementLink item={strip} />
                </span>
              </p>
            )}
            <CloseButton
              onClick={() => dismiss(strip.id)}
              label="Dispensar aviso"
            />
          </div>
        </section>
      ) : null}

      {corner ? (
        <aside
          aria-label="Novidade"
          className="fixed inset-x-0 bottom-0 z-40 border-t border-border bg-background p-3 shadow-lg sm:inset-x-auto sm:bottom-4 sm:right-4 sm:w-80 sm:rounded-lg sm:border"
        >
          <div className="flex items-start justify-between gap-2">
            {corner.frameHtml ? (
              <SandboxedHtmlFrame
                title={corner.title}
                doc={corner.frameHtml}
                height={ANNOUNCEMENT_FRAME_HEIGHT.CORNER}
                className="min-w-0 flex-1 overflow-hidden rounded-md"
              />
            ) : (
              <p className="min-w-0 text-sm">
                <AnnouncementImage
                  item={corner}
                  className="mb-2 max-h-28 w-full rounded object-cover"
                />
                <strong className="block font-semibold">{corner.title}</strong>
                <span className="block whitespace-pre-line">{corner.body}</span>
                <AnnouncementLink item={corner} />
              </p>
            )}
            <CloseButton
              onClick={() => dismiss(corner.id)}
              label="Dispensar novidade"
            />
          </div>
        </aside>
      ) : null}

      {modal && pathname === "/flow" ? (
        <Dialog
          open
          onOpenChange={(open) => {
            if (!open) dismiss(modal.id);
          }}
        >
          <DialogContent>
            <DialogTitle>{modal.title}</DialogTitle>
            {!modal.frameHtml ? (
              <AnnouncementImage
                item={modal}
                className="mt-3 max-h-48 w-full rounded-lg object-cover"
              />
            ) : null}
            {modal.frameHtml ? (
              <SandboxedHtmlFrame
                title={modal.title}
                doc={modal.frameHtml}
                height={ANNOUNCEMENT_FRAME_HEIGHT.MODAL}
                className="mt-3 overflow-hidden rounded-lg"
              />
            ) : (
              <>
                <DialogDescription className="whitespace-pre-line">
                  {modal.body}
                </DialogDescription>
                <div className="mt-4">
                  <AnnouncementLink item={modal} />
                </div>
              </>
            )}
          </DialogContent>
        </Dialog>
      ) : null}
    </>
  );
}
