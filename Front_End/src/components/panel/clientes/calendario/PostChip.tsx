"use client";

import { Film } from "lucide-react";
import type { ContentPostDTO } from "@backend/lib/calendario-editorial/types";
import { NETWORK_LABELS } from "@backend/lib/calendario-editorial/types";
import { formatIcon, MeetingIcon } from "./icons";

interface PostChipProps {
  post: ContentPostDTO;
  onClick: () => void;
}

/** Cor por status (posts) — reunião tem esquema próprio, fixo. */
const STATUS_CLS: Record<ContentPostDTO["status"], string> = {
  RASCUNHO: "border-white/15 bg-white/5 text-navy-100/70",
  APROVADO: "border-cyan-400/30 bg-cyan-400/10 text-cyan-200",
  PUBLICADO: "border-emerald-400/30 bg-emerald-400/10 text-emerald-200",
};

const MEETING_CLS = "border-amber-400/30 bg-amber-400/10 text-amber-200";

/** Cor do badge de publicação social (Facebook/Instagram) por status agregado — ver lib/social-publications/aggregate.ts. */
const SOCIAL_BADGE_CLS: Partial<
  Record<NonNullable<ContentPostDTO["socialChannelsStatus"]>, string>
> = {
  AGENDADO: "bg-navy-100/30",
  PROCESSANDO: "bg-amber-400 animate-pulse",
  PARCIAL: "bg-amber-400",
  PUBLICADO: "bg-emerald-400",
  FALHA: "bg-red-400",
};

export function PostChip({ post, onClick }: PostChipProps) {
  const isMeeting = post.type === "REUNIAO";
  const Icon = isMeeting
    ? MeetingIcon
    : formatIcon(post.postType, post.network);
  const label = isMeeting
    ? post.description || "Reunião"
    : (post.network ? NETWORK_LABELS[post.network] : null) ||
      post.postType ||
      "Post";
  const cover = post.media[0];
  const coverUrl = cover
    ? `/api/painel/clientes/${post.clientId}/calendario/${post.id}/midia/${cover.id}`
    : null;
  const socialBadgeCls = post.socialChannelsStatus
    ? SOCIAL_BADGE_CLS[post.socialChannelsStatus]
    : null;

  return (
    <button
      type="button"
      onClick={onClick}
      title={post.description || label}
      className={`flex w-full items-center gap-1 truncate rounded border px-1.5 py-0.5 text-left text-[11px] font-medium transition-colors hover:brightness-125 ${
        isMeeting ? MEETING_CLS : STATUS_CLS[post.status]
      }`}
    >
      {coverUrl ? (
        cover.kind === "image" ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={coverUrl}
            loading="lazy"
            decoding="async"
            alt=""
            className="h-3.5 w-3.5 shrink-0 rounded-sm object-cover"
          />
        ) : (
          <Film className="h-3 w-3 shrink-0" />
        )
      ) : (
        <Icon className="h-3 w-3 shrink-0" />
      )}
      <span className="truncate">{label}</span>
      {socialBadgeCls && (
        <span
          title="Publicação social via n8n"
          className={`ml-auto h-1.5 w-1.5 shrink-0 rounded-full ${socialBadgeCls}`}
        />
      )}
    </button>
  );
}
