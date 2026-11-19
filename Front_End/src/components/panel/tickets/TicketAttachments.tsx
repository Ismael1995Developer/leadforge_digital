"use client";

/**
 * Lista de anexos de um ticket.
 *
 * Existe como componente próprio porque a mesma lista aparece em dois lugares
 * da tela: no corpo do detalhe e junto do formulário de TRIAGEM. Quem decide
 * complexidade, estimativa e faturabilidade precisa da evidência à vista, sem
 * rolar para procurá-la — e duplicar o JSX faria as duas versões divergirem na
 * primeira mudança.
 *
 * A autorização NÃO mora aqui. O href aponta para a rota de download, que é
 * quem confere sessão, tenant, espaço e o par ticket↔anexo (ver
 * `api/painel/tickets/[id]/anexos/[attachmentId]/download`). Este componente
 * só desenha.
 *
 * `canPreview` vem do servidor, calculado pela MESMA regra que decide servir
 * `inline` — a tela nunca tenta desenhar algo que a rota recusa abrir.
 */

import type { TicketAttachmentDTO } from "@backend/lib/tickets/types";
import { formatBytes } from "@backend/lib/tickets/attachments";

const linkCls =
  "shrink-0 rounded-md border border-white/10 px-3 py-1.5 text-xs font-medium text-navy-100/70 transition-colors hover:border-white/25 hover:text-white";

export function TicketAttachments({
  ticketId,
  attachments,
  /** Rótulo acima da lista. A triagem usa um texto mais direto. */
  label = "Anexos",
  className = "",
}: {
  ticketId: string;
  attachments: TicketAttachmentDTO[];
  label?: string;
  className?: string;
}) {
  if (attachments.length === 0) return null;

  const hrefDe = (id: string) =>
    `/api/painel/tickets/${ticketId}/anexos/${id}/download`;

  return (
    <div className={className}>
      <p className="mb-1 block text-xs font-medium text-navy-100/60">
        {label} ({attachments.length})
      </p>
      <ul className="space-y-2">
        {attachments.map((a) => (
          <li
            key={a.id}
            className="flex items-center gap-3 rounded-lg border border-white/10 bg-navy-950/40 p-2.5"
          >
            {a.canPreview ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={hrefDe(a.id)}
                loading="lazy"
                decoding="async"
                alt={a.fileName}
                className="h-12 w-12 shrink-0 rounded object-cover"
              />
            ) : (
              <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded bg-white/5 text-[10px] font-semibold uppercase text-navy-100/50">
                {a.fileName.split(".").pop()?.slice(0, 4) ?? "arq"}
              </span>
            )}
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm text-white">{a.fileName}</p>
              <p className="text-xs text-navy-100/50">
                {formatBytes(a.size)} ·{" "}
                {new Date(a.createdAt).toLocaleString("pt-BR")}
              </p>
            </div>
            {/* PDF e imagem abrem na aba (o servidor só serve `inline` quando
             *  os bytes confirmam o formato); o resto só desce. */}
            {(a.canPreview || /\.pdf$/i.test(a.fileName)) && (
              <a
                href={hrefDe(a.id)}
                target="_blank"
                rel="noopener noreferrer"
                className={`${linkCls} text-navy-100/90`}
              >
                Abrir
              </a>
            )}
            <a href={hrefDe(a.id)} download={a.fileName} className={linkCls}>
              Baixar
            </a>
          </li>
        ))}
      </ul>
    </div>
  );
}
