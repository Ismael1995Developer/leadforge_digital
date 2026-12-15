"use client";

/**
 * Motivo da abertura do chamado, no topo da tarefa que ele originou.
 *
 * Quem executa a tarefa precisa do texto ORIGINAL do solicitante e das
 * evidências à vista, sem abrir o chamado. Nada é copiado para a tarefa: o
 * bloco lê o chamado pela rota que já existe (`GET /api/painel/tickets/:id`,
 * que confere sessão, tenant e espaço) e usa a mesma lista de anexos do
 * detalhe do chamado — então os arquivos não duplicam e o histórico continua
 * num lugar só.
 *
 * Fica FORA do fieldset do formulário: a descrição e os anexos seguem visíveis
 * e abríveis com a tarefa concluída. Quem não tem acesso aos Tickets (403) ou
 * um chamado removido simplesmente não vê o bloco — a tarefa abre normal.
 *
 * `onTicketLoaded` entrega o chamado lido a quem monta o bloco (o formulário
 * mostra a estimativa da triagem no controle de tempo) sem um segundo fetch.
 * Passe uma função estável (ex.: o setter de um `useState`): ela entra nas
 * dependências do efeito.
 */

import { useEffect, useState } from "react";
import type { TicketDetailDTO } from "@backend/lib/tickets/types";
import { TicketAttachments } from "@frontend/components/panel/tickets/TicketAttachments";

type Estado =
  | { fase: "carregando" }
  | { fase: "ok"; ticket: TicketDetailDTO }
  | { fase: "indisponivel" };

export function TicketOriginBlock({
  ticketId,
  ticketCode,
  onTicketLoaded,
}: {
  ticketId: string;
  ticketCode?: string | null;
  onTicketLoaded?: (ticket: TicketDetailDTO) => void;
}) {
  const [estado, setEstado] = useState<Estado>({ fase: "carregando" });

  useEffect(() => {
    let cancelado = false;
    setEstado({ fase: "carregando" });
    fetch(`/api/painel/tickets/${ticketId}`)
      .then(async (res) => {
        if (!res.ok) throw new Error(String(res.status));
        return (await res.json()) as { ticket: TicketDetailDTO };
      })
      .then(({ ticket }) => {
        if (cancelado) return;
        // Resposta sem chamado (formato inesperado) = bloco indisponível.
        setEstado(ticket ? { fase: "ok", ticket } : { fase: "indisponivel" });
        if (ticket) onTicketLoaded?.(ticket);
      })
      .catch(() => {
        if (!cancelado) setEstado({ fase: "indisponivel" });
      });
    return () => {
      cancelado = true;
    };
  }, [ticketId, onTicketLoaded]);

  if (estado.fase === "indisponivel") return null;
  if (estado.fase === "carregando") {
    return (
      <div
        className="h-16 animate-pulse rounded-lg border border-white/10 bg-white/5"
        aria-label="Carregando o motivo da abertura"
      />
    );
  }

  const { ticket } = estado;
  const descricao = ticket.description?.trim();

  return (
    <section
      aria-label="Motivo da abertura do chamado"
      className="rounded-lg border border-amber-400/30 bg-amber-400/10 p-3"
    >
      <p className="text-xs font-semibold uppercase tracking-wide text-amber-200">
        Motivo da abertura · chamado {ticketCode ?? ticket.code}
      </p>
      <p className="mt-1 text-sm font-medium text-white">{ticket.subject}</p>
      {/* Texto completo, com as quebras de linha de quem escreveu. */}
      <p className="mt-2 whitespace-pre-wrap break-words text-sm text-navy-100/90">
        {descricao || "O solicitante não informou uma descrição."}
      </p>
      <TicketAttachments
        ticketId={ticket.id}
        attachments={ticket.attachments}
        className="mt-3"
      />
    </section>
  );
}
