"use client";

import { useEffect, useState } from "react";
import { Users } from "lucide-react";
import type { SpaceId } from "@backend/lib/spaces/config";
import { fetchAvatarUrl } from "@backend/lib/whatsapp/client";
import { initials } from "@backend/lib/whatsapp/ui";

/** Foto de perfil (contato ou grupo), buscada sob demanda; cai para iniciais/ícone. */
export function ContactAvatar({
  account,
  jid,
  name,
  isGroup,
  size = 40,
}: {
  account: SpaceId;
  jid: string;
  name: string;
  isGroup?: boolean;
  size?: number;
}) {
  const [url, setUrl] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    setUrl(null);
    fetchAvatarUrl(account, jid)
      .then((u) => active && setUrl(u))
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [account, jid]);

  const dim = `${size}px`;

  if (url) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={url}
        loading="lazy"
        decoding="async"
        alt={name}
        style={{ width: dim, height: dim }}
        className="shrink-0 rounded-full object-cover"
      />
    );
  }

  return (
    <span
      style={{ width: dim, height: dim }}
      className="flex shrink-0 items-center justify-center rounded-full bg-navy-800 text-xs font-semibold text-navy-100/70"
    >
      {isGroup ? <Users className="h-4 w-4" /> : initials(name)}
    </span>
  );
}
