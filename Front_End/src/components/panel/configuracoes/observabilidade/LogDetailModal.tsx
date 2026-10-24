"use client";

import { useEffect, useState } from "react";
import { Copy, Check } from "lucide-react";
import { Modal } from "@frontend/components/panel/Modal";
import { LogLevelBadge } from "./LogLevelBadge";
import type { TechnicalLogDetail } from "@backend/lib/observability/types";

interface LogDetailModalProps {
  id: string;
  onClose: () => void;
}

/**
 * Detalhe de um `TechnicalLogEvent` (Fase 7.7). Busca sob demanda em
 * `/api/painel/observabilidade/logs/[id]` — a listagem não carrega
 * `sanitizedStack`/`metadata` de propósito (payload leve), então o detalhe
 * completo só chega quando o usuário abre este modal.
 *
 * Stack e metadata são sempre renderizados como TEXTO (`{...}` do JSX, nunca
 * `dangerouslySetInnerHTML`) — o React escapa automaticamente, então mesmo
 * que uma mensagem de erro contenha algo parecido com HTML, ele aparece como
 * texto literal, nunca é interpretado como marcação.
 */
export function LogDetailModal({ id, onClose }: LogDetailModalProps) {
  const [log, setLog] = useState<TechnicalLogDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(false);
    setLog(null);

    fetch(`/api/painel/observabilidade/logs/${id}`)
      .then((res) => {
        if (!res.ok) throw new Error("falha ao buscar detalhe");
        return res.json();
      })
      .then((body: { log: TechnicalLogDetail }) => {
        if (!cancelled) setLog(body.log);
      })
      .catch(() => {
        if (!cancelled) setError(true);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [id]);

  const copyRequestId = async () => {
    if (!log?.requestId) return;
    try {
      await navigator.clipboard.writeText(log.requestId);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      /* clipboard indisponível */
    }
  };

  return (
    <Modal title="Detalhe do log técnico" onClose={onClose}>
      {loading ? (
        <p className="py-6 text-center text-sm text-navy-100/50">
          Carregando...
        </p>
      ) : error || !log ? (
        <p className="py-6 text-center text-sm text-red-300">
          Não foi possível carregar o detalhe deste log.
        </p>
      ) : (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-3">
            <LogLevelBadge level={log.level} />
            <span className="text-xs text-navy-100/50">
              {new Date(log.createdAt).toLocaleString("pt-BR")}
            </span>
          </div>

          <dl className="grid grid-cols-1 gap-3 text-xs sm:grid-cols-2">
            <Field label="Scope" value={log.scope} />
            <Field label="Action" value={log.action} />
            <Field label="Path" value={log.path} />
            <Field label="Method" value={log.method} />
            <Field label="Status HTTP" value={log.statusCode?.toString()} />
            <Field label="Error name" value={log.errorName} />
            <Field label="Tenant" value={log.tenantId} />
            <Field label="Space" value={log.space} />
            <Field label="User ID" value={log.userId} />
          </dl>

          <div>
            <div className="mb-1 flex items-center justify-between">
              <span className="text-xs font-medium text-navy-100/50">
                Request ID
              </span>
              <button
                type="button"
                onClick={copyRequestId}
                title="Copiar requestId"
                className="rounded p-1 text-navy-100/40 transition-colors hover:text-white"
              >
                {copied ? (
                  <Check className="h-3.5 w-3.5 text-emerald-400" />
                ) : (
                  <Copy className="h-3.5 w-3.5" />
                )}
              </button>
            </div>
            <p className="break-all rounded-lg border border-white/10 bg-navy-950/60 px-3 py-2 font-mono text-xs text-white">
              {log.requestId ?? "—"}
            </p>
          </div>

          <div>
            <p className="mb-1 text-xs font-medium text-navy-100/50">
              Mensagem
            </p>
            <p className="whitespace-pre-wrap rounded-lg border border-white/10 bg-navy-950/60 px-3 py-2 text-sm text-white">
              {log.message}
            </p>
          </div>

          {log.sanitizedStack && (
            <div>
              <p className="mb-1 text-xs font-medium text-navy-100/50">
                Stack (sanitizada)
              </p>
              <pre className="max-h-64 overflow-auto whitespace-pre-wrap break-all rounded-lg border border-white/10 bg-navy-950/60 p-3 font-mono text-[11px] leading-relaxed text-navy-100/80">
                {log.sanitizedStack}
              </pre>
            </div>
          )}

          {log.metadata != null && (
            <div>
              <p className="mb-1 text-xs font-medium text-navy-100/50">
                Metadata (sanitizada)
              </p>
              <pre className="max-h-64 overflow-auto whitespace-pre-wrap break-all rounded-lg border border-white/10 bg-navy-950/60 p-3 font-mono text-[11px] leading-relaxed text-navy-100/80">
                {JSON.stringify(log.metadata, null, 2)}
              </pre>
            </div>
          )}
        </div>
      )}
    </Modal>
  );
}

function Field({ label, value }: { label: string; value?: string | null }) {
  if (!value) return null;
  return (
    <div>
      <dt className="text-navy-100/40">{label}</dt>
      <dd className="break-all text-white">{value}</dd>
    </div>
  );
}
