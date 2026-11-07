"use client";

import { useEffect, type RefObject } from "react";

const FOCAVEIS = [
  "a[href]",
  "button:not([disabled])",
  "input:not([disabled]):not([tabindex='-1'])",
  "select:not([disabled])",
  "textarea:not([disabled])",
  "[tabindex]:not([tabindex='-1'])",
].join(",");

function focaveis(container: HTMLElement): HTMLElement[] {
  return Array.from(container.querySelectorAll<HTMLElement>(FOCAVEIS)).filter(
    (el) =>
      el.getAttribute("aria-hidden") !== "true" && !el.closest("[hidden]"),
  );
}

/**
 * Foco de diálogo modal (WAI-ARIA):
 * - ao abrir, o foco entra no diálogo (no `[data-autofocus]`, senão no primeiro
 *   elemento focável, senão no próprio contêiner);
 * - Tab e Shift+Tab ficam presos dentro do diálogo;
 * - ao fechar, o foco volta a quem o abriu;
 * - `refocusKey` leva o foco de novo ao ponto inicial quando o conteúdo troca
 *   (ex.: formulário → mensagem de sucesso), sem deixar o foco cair no body.
 * Esc e clique fora continuam por conta do diálogo.
 */
export function useModalFocus(
  isOpen: boolean,
  containerRef: RefObject<HTMLElement | null>,
  refocusKey?: unknown,
) {
  // Armadilha de Tab e devolução do foco.
  useEffect(() => {
    if (!isOpen) return;
    const container = containerRef.current;
    if (!container) return;
    const opener = document.activeElement as HTMLElement | null;

    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Tab") return;
      const itens = focaveis(container);
      if (itens.length === 0) {
        e.preventDefault();
        container.focus();
        return;
      }
      const primeiro = itens[0];
      const ultimo = itens[itens.length - 1];
      const ativo = document.activeElement;
      const dentro = ativo instanceof Node && container.contains(ativo);
      if (
        e.shiftKey &&
        (!dentro || ativo === primeiro || ativo === container)
      ) {
        e.preventDefault();
        ultimo.focus();
      } else if (!e.shiftKey && (!dentro || ativo === ultimo)) {
        e.preventDefault();
        primeiro.focus();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      if (opener && opener.isConnected && typeof opener.focus === "function") {
        opener.focus();
      }
    };
  }, [isOpen, containerRef]);

  // Foco inicial (e quando o conteúdo troca).
  useEffect(() => {
    if (!isOpen) return;
    const container = containerRef.current;
    if (!container) return;
    const alvo =
      container.querySelector<HTMLElement>("[data-autofocus]") ??
      focaveis(container)[0] ??
      container;
    alvo.focus();
  }, [isOpen, containerRef, refocusKey]);
}
