"use client";

import type { AnchorHTMLAttributes, ReactNode } from "react";
import { trackMetaContact } from "@backend/lib/tracking";

interface MetaContactLinkProps extends Omit<
  AnchorHTMLAttributes<HTMLAnchorElement>,
  "onClick"
> {
  source: string;
  children: ReactNode;
}

/** CTA de conversa: Contact é disparado uma única vez no clique intencional. */
export function MetaContactLink({
  source,
  children,
  ...props
}: MetaContactLinkProps) {
  return (
    <a
      {...props}
      onClick={() => trackMetaContact({ content_name: "whatsapp", source })}
    >
      {children}
    </a>
  );
}
