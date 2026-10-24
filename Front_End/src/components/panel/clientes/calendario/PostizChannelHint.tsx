"use client";

/**
 * Faixa informativa dentro do formulário de post: qual motor vai publicar,
 * qual conta atende cada rede e — quando falta configuração — o link para
 * resolver isso antes de aprovar o conteúdo.
 *
 * Só exibe; toda validação real acontece no backend no momento do envio. O
 * estado vem do mesmo `resolvePostizStatus` das abas Integrações e
 * Publicações, para as três telas não discordarem.
 */

import { useEffect, useState } from "react";
import { AlertTriangle, ChevronRight, Loader2 } from "lucide-react";
import {
  resolvePostizStatus,
  type PostizUiStatus,
} from "@backend/lib/social-publications/postiz-ui-status";
import type { SocialPublicationChannelValue } from "@backend/lib/social-publications/channel-mapping";

interface PostizDTO {
  provider: "LEGACY" | "POSTIZ";
  configured: boolean;
  enabled: boolean;
  groupName: string | null;
  entitlement: "ACTIVE" | "INACTIVE";
  globalConfigured: boolean;
  available: boolean;
  channels: {
    externalIntegrationId: string;
    network: "FACEBOOK" | "INSTAGRAM" | "UNSUPPORTED";
    displayName: string;
    connected: boolean;
    supported: boolean;
  }[];
  selections: Partial<
    Record<
      "FACEBOOK" | "INSTAGRAM",
      { externalIntegrationId: string; displayName: string }
    >
  >;
  error?: { status: string; message: string };
}

const CHANNEL_LABELS: Record<SocialPublicationChannelValue, string> = {
  FACEBOOK: "Facebook",
  INSTAGRAM: "Instagram",
};

export function PostizChannelHint({
  clientId,
  channels,
}: {
  clientId: string;
  channels: SocialPublicationChannelValue[];
}) {
  const [postiz, setPostiz] = useState<PostizDTO | null>(null);
  const [status, setStatus] = useState<PostizUiStatus | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let alive = true;
    fetch(`/api/painel/clientes/${clientId}/postiz`)
      .then((response) => (response.ok ? response.json() : null))
      .then((json) => {
        if (!alive) return;
        const dto: PostizDTO | null = json?.postiz ?? null;
        setPostiz(dto);
        setStatus(dto ? resolvePostizStatus(dto) : null);
      })
      .catch(() => {})
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
  }, [clientId]);

  if (loading) {
    return (
      <p className="mt-2 inline-flex items-center gap-1.5 text-xs text-navy-100/40">
        <Loader2 className="h-3.5 w-3.5 animate-spin" />
        Verificando integração...
      </p>
    );
  }
  if (!status || !postiz) return null;

  return (
    <div className="mt-3 rounded-lg border border-white/10 bg-navy-950/30 p-2.5">
      <p className="text-xs text-navy-100/45">
        Motor de publicação:{" "}
        <span className="font-medium text-white">{status.providerLabel}</span>
      </p>

      {status.kind === "READY" && channels.length > 0 && (
        <ul className="mt-1.5 space-y-0.5 text-xs text-navy-100/70">
          {channels.map((channel) => {
            const selection = postiz.selections[channel];
            return (
              <li key={channel}>
                <span className="text-navy-100/45">
                  {CHANNEL_LABELS[channel]}:
                </span>{" "}
                {selection ? (
                  selection.displayName
                ) : (
                  <span className="text-amber-300">conta não escolhida</span>
                )}
              </li>
            );
          })}
        </ul>
      )}

      {!status.canPublish && (
        <div className="mt-1.5">
          <p className="flex items-start gap-1.5 text-xs text-amber-300">
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            Configure a integração antes de publicar. {status.description}
          </p>
          <a
            href={`/dashboard/clientes/${clientId}?tab=integracoes`}
            className="mt-1.5 inline-flex items-center gap-1 text-xs font-medium text-cyan-300 hover:underline"
          >
            Ir para Integrações
            <ChevronRight className="h-3 w-3" />
          </a>
        </div>
      )}
    </div>
  );
}
