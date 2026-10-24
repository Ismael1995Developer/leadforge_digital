"use client";

/**
 * Chaves de API de um agente de IA — gerar, listar e revogar. Fica dentro do
 * formulário de edição do usuário (`UsuarioForm`), por isso todo botão aqui é
 * `type="button"`: nenhum deles pode enviar o formulário de fora.
 *
 * O segredo só existe na resposta da geração: aparece uma vez nesta tela,
 * com aviso e botão de copiar, e some ao confirmar. A lista mostra só o
 * prefixo. As rotas exigem dono da conta ou Master (`requireOwnerScope`).
 */

import { useCallback, useEffect, useState } from "react";
import { Copy, KeyRound, Loader2, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@frontend/components/ui/Badge";
import { Button } from "@frontend/components/ui/Button";

interface ApiKeyDTO {
  id: string;
  name: string;
  prefix: string;
  status: "ACTIVE" | "EXPIRED" | "REVOKED";
  createdAt: string;
  expiresAt: string | null;
  lastUsedAt: string | null;
  revokedAt: string | null;
}

const VALIDADES: { value: string; label: string }[] = [
  { value: "30", label: "30 dias" },
  { value: "90", label: "90 dias" },
  { value: "365", label: "1 ano" },
  { value: "none", label: "Sem validade" },
];

const STATUS_LABEL: Record<ApiKeyDTO["status"], string> = {
  ACTIVE: "Ativa",
  EXPIRED: "Expirada",
  REVOKED: "Revogada",
};

const STATUS_VARIANT = {
  ACTIVE: "success",
  EXPIRED: "warning",
  REVOKED: "default",
} as const;

const inputCls =
  "w-full rounded-lg border border-white/10 bg-navy-950/60 px-3 py-2 text-sm text-white placeholder:text-navy-100/30 focus:border-orange-400/60 focus:outline-none focus:ring-1 focus:ring-orange-400/40";
const labelCls = "mb-1 block text-xs font-medium text-navy-100/60";

function fmtDate(iso: string | null): string {
  if (!iso) return "—";
  return new Date(iso).toLocaleDateString("pt-BR", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  });
}

async function errorMessage(res: Response, fallback: string): Promise<string> {
  const payload = await res.json().catch(() => null);
  return payload?.error || fallback;
}

export function AgentApiKeysPanel({ userId }: { userId: string }) {
  const base = `/api/painel/usuarios/${userId}/chaves-api`;
  const [keys, setKeys] = useState<ApiKeyDTO[]>([]);
  const [loading, setLoading] = useState(true);
  const [name, setName] = useState("");
  const [validade, setValidade] = useState("90");
  const [creating, setCreating] = useState(false);
  const [revokingId, setRevokingId] = useState<string | null>(null);
  /** Segredo recém-gerado — só vive aqui, até o admin confirmar que guardou. */
  const [secret, setSecret] = useState<string | null>(null);

  const load = useCallback(() => {
    setLoading(true);
    fetch(base, { cache: "no-store" })
      .then(async (res) => {
        if (!res.ok) {
          toast.error(
            await errorMessage(res, "Não foi possível carregar as chaves."),
          );
          return;
        }
        const payload = (await res.json()) as { keys: ApiKeyDTO[] };
        setKeys(payload.keys);
      })
      .catch(() => toast.error("Não foi possível carregar as chaves."))
      .finally(() => setLoading(false));
  }, [base]);

  useEffect(() => {
    load();
  }, [load]);

  async function generate() {
    if (!name.trim()) {
      toast.error("Dê um nome à chave (ex.: Claude — tarefas).");
      return;
    }
    setCreating(true);
    try {
      const res = await fetch(base, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          name: name.trim(),
          expiresInDays: validade === "none" ? null : Number(validade),
        }),
      });
      if (!res.ok) {
        toast.error(await errorMessage(res, "Não foi possível gerar a chave."));
        return;
      }
      const payload = (await res.json()) as { key: string };
      setSecret(payload.key);
      setName("");
      load();
    } finally {
      setCreating(false);
    }
  }

  async function copySecret() {
    if (!secret) return;
    try {
      await navigator.clipboard.writeText(secret);
      toast.success("Chave copiada.");
    } catch {
      toast.error("Não foi possível copiar — selecione e copie manualmente.");
    }
  }

  async function revoke(key: ApiKeyDTO) {
    if (
      !window.confirm(
        `Revogar a chave "${key.name}" (${key.prefix}…)? O agente que a usa perde o acesso na hora. Não dá para desfazer.`,
      )
    ) {
      return;
    }
    setRevokingId(key.id);
    try {
      const res = await fetch(`${base}/${key.id}`, { method: "DELETE" });
      if (!res.ok) {
        toast.error(
          await errorMessage(res, "Não foi possível revogar a chave."),
        );
        return;
      }
      toast.success("Chave revogada.");
      load();
    } finally {
      setRevokingId(null);
    }
  }

  return (
    <div className="space-y-3 rounded-lg border border-cyan-400/20 bg-cyan-500/5 p-3">
      <div className="flex items-center gap-2 text-sm font-semibold text-white">
        <KeyRound className="h-4 w-4 text-cyan-300" aria-hidden="true" />
        Chaves de API
      </div>
      <p className="text-xs text-navy-100/60">
        O agente acessa o sistema com uma destas chaves, sempre em nome dele. A
        chave aparece uma única vez, ao ser gerada.
      </p>

      {secret && (
        <div className="space-y-2 rounded-lg border border-orange-400/40 bg-orange-500/10 p-3">
          <p className="text-xs font-medium text-orange-200">
            Copie e guarde agora: esta é a única vez que a chave aparece.
          </p>
          <code className="block break-all rounded bg-navy-950/70 px-2 py-1.5 font-mono text-xs text-white">
            {secret}
          </code>
          <div className="flex gap-2">
            <Button
              type="button"
              size="sm"
              variant="primary"
              onClick={() => void copySecret()}
            >
              <Copy className="h-3.5 w-3.5" aria-hidden="true" />
              Copiar
            </Button>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={() => setSecret(null)}
            >
              Já guardei
            </Button>
          </div>
        </div>
      )}

      <div className="grid gap-2 sm:grid-cols-[1fr_auto_auto] sm:items-end">
        <div>
          <label className={labelCls} htmlFor="apikey-name">
            Nome da chave
          </label>
          <input
            id="apikey-name"
            className={inputCls}
            value={name}
            maxLength={60}
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => {
              // Enter aqui não pode enviar o formulário do usuário.
              if (e.key === "Enter") {
                e.preventDefault();
                void generate();
              }
            }}
            placeholder="Ex.: Claude — tarefas"
          />
        </div>
        <div>
          <label className={labelCls} htmlFor="apikey-validade">
            Validade
          </label>
          <select
            id="apikey-validade"
            className={inputCls}
            value={validade}
            onChange={(e) => setValidade(e.target.value)}
          >
            {VALIDADES.map((v) => (
              <option key={v.value} value={v.value}>
                {v.label}
              </option>
            ))}
          </select>
        </div>
        <Button
          type="button"
          size="sm"
          variant="secondary"
          disabled={creating}
          onClick={() => void generate()}
        >
          {creating ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
          ) : (
            <KeyRound className="h-3.5 w-3.5" aria-hidden="true" />
          )}
          Gerar chave
        </Button>
      </div>

      {loading ? (
        <p className="text-xs text-navy-100/40">Carregando…</p>
      ) : keys.length === 0 ? (
        <p className="text-xs text-navy-100/40">
          Nenhuma chave gerada para este agente.
        </p>
      ) : (
        <ul className="grid gap-2">
          {keys.map((k) => (
            <li
              key={k.id}
              className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-white/10 bg-navy-950/40 px-3 py-2"
            >
              <div className="flex flex-1 flex-wrap items-center gap-x-3 gap-y-1">
                <span className="text-sm text-white">{k.name}</span>
                <code className="font-mono text-xs text-navy-100/60">
                  {k.prefix}…
                </code>
                <Badge variant={STATUS_VARIANT[k.status]} size="sm">
                  {STATUS_LABEL[k.status]}
                </Badge>
                <span className="text-xs text-navy-100/40">
                  criada {fmtDate(k.createdAt)} · validade{" "}
                  {k.expiresAt ? fmtDate(k.expiresAt) : "sem validade"} · último
                  uso {fmtDate(k.lastUsedAt)}
                </span>
              </div>
              {k.status === "ACTIVE" && (
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="text-red-300 hover:text-red-200"
                  disabled={revokingId === k.id}
                  onClick={() => void revoke(k)}
                >
                  {revokingId === k.id ? (
                    <Loader2
                      className="h-3.5 w-3.5 animate-spin"
                      aria-hidden="true"
                    />
                  ) : (
                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  )}
                  Revogar
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
