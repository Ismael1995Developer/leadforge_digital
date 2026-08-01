"use client";

import { useEffect, useRef } from "react";
import { cn } from "@/utils/utils";
import { statusInfo } from "@/lib/whatsapp/ui";
import { useWhatsApp } from "./WhatsAppProvider";

/** Abas horizontais — uma por conta (espaço) — com dot de status e não-lidas. */
export function WhatsAppTabs() {
  const {
    accountIds,
    activeAccountId,
    selectAccount,
    labelOf,
    statusOf,
    unreadOf,
  } = useWhatsApp();

  const ativaRef = useRef<HTMLButtonElement | null>(null);
  const reguaRef = useRef<HTMLDivElement | null>(null);

  /**
   * Com várias contas a régua rola horizontalmente; se a ativa estiver fora da
   * área visível o usuário não vê qual está selecionada.
   *
   * O scroll é aplicado direto no `scrollLeft` da régua — e não com
   * `scrollIntoView`, que sobe pelos ancestrais e chegava a rolar o documento,
   * criando scroll horizontal na página inteira abaixo de 412px.
   */
  useEffect(() => {
    const regua = reguaRef.current;
    const aba = ativaRef.current;
    if (!regua || !aba) return;

    const inicioAba = aba.offsetLeft;
    const fimAba = inicioAba + aba.offsetWidth;
    const inicioVisivel = regua.scrollLeft;
    const fimVisivel = inicioVisivel + regua.clientWidth;

    if (inicioAba < inicioVisivel) {
      regua.scrollLeft = Math.max(0, inicioAba - 8);
    } else if (fimAba > fimVisivel) {
      regua.scrollLeft = fimAba - regua.clientWidth + 8;
    }
  }, [activeAccountId]);

  if (accountIds.length === 0) return null;

  return (
    <div
      ref={reguaRef}
      role="tablist"
      aria-label="Contas de WhatsApp"
      // `scroll-px` mantém uma folga na borda ao rolar, sinalizando que há mais
      // conteúdo de lado em vez de cortar a aba rente ao limite.
      className="flex gap-1 overflow-x-auto scroll-px-2 border-b border-white/10 bg-whatsapp-header p-1.5"
    >
      {accountIds.map((id) => {
        const active = id === activeAccountId;
        const st = statusInfo(statusOf(id));
        const unread = unreadOf(id);
        return (
          <button
            key={id}
            ref={active ? ativaRef : undefined}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => selectAccount(id)}
            // O title trazia só o status; sem o nome da conta, quem usa leitor
            // de tela não distinguia as abas truncadas.
            title={`${labelOf(id)} — ${st.label}`}
            className={cn(
              // min-h-11 (44px): área de toque mínima recomendada. Antes as
              // abas tinham 28px de altura, difíceis de acertar no celular.
              // `relative` é obrigatório: o .sr-only do Tailwind é
              // position:absolute e, sem um ancestral posicionado, ele se
              // ancorava fora da régua com scroll e esticava o documento,
              // criando scroll horizontal na página abaixo de 412px.
              "relative flex min-h-11 shrink-0 items-center gap-2 whitespace-nowrap rounded-lg px-3 py-1.5 text-xs font-medium transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-cyan-400",
              active
                ? "bg-white/10 text-white"
                : "text-navy-100/60 hover:bg-white/5 hover:text-white",
            )}
          >
            <span
              className={cn("h-2 w-2 shrink-0 rounded-full", st.dot)}
              aria-hidden="true"
            />
            {/* max-w + truncate: nomes longos encolhem a aba em vez de esticar
                a régua indefinidamente, e o contador nunca cobre o nome. */}
            <span className="max-w-[10rem] truncate">{labelOf(id)}</span>
            <span className="sr-only">— {st.label}</span>
            {unread > 0 && (
              <span className="flex h-4 min-w-[1rem] shrink-0 items-center justify-center rounded-full bg-emerald-500 px-1 text-[10px] font-bold text-white">
                {unread > 99 ? "99+" : unread}
                <span className="sr-only"> não lidas</span>
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}
