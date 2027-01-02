"use client";

/**
 * Acesso ao Financeiro de um usuário — pessoa ou agente de IA — espaço a
 * espaço. Fica dentro do formulário de edição (`UsuarioForm`), por isso todo
 * botão aqui é `type="button"`.
 *
 * O dono da conta escolhe, por espaço: ver; ver e lançar (pagar, cancelar com
 * motivo); e, à parte, salários, pró-labore e distribuição de lucro. Liberar o
 * ESPAÇO continua sendo do cadastro (acima): sem o espaço, não há o que
 * conceder. As rotas exigem dono da conta ou Master; cada mudança vai para a
 * trilha de auditoria.
 */

import { useCallback, useEffect, useState } from "react";
import { Landmark, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@frontend/components/ui/Button";

type Capability = "READ" | "WRITE" | "SENSITIVE" | "CONSOLIDATED" | "DELETE";
type Level = "NONE" | "READ" | "WRITE";

interface SpaceGrant {
  space: string;
  spaceName: string;
  hasSpace: boolean;
  capabilities: Capability[];
  /** Só no espaço hub e só para agente de IA (Feature-005). */
  consolidatedAllowed: boolean;
  /** Só para agente de IA (Feature-081). */
  deleteAllowed: boolean;
}

interface RowState {
  level: Level;
  sensitive: boolean;
  consolidated: boolean;
  canDelete: boolean;
}

const selectCls =
  "rounded-lg border border-white/10 bg-navy-950/60 px-2 py-1.5 text-xs text-white focus:border-orange-400/60 focus:outline-none";

function toRow(g: SpaceGrant): RowState {
  const level: Level = g.capabilities.includes("WRITE")
    ? "WRITE"
    : g.capabilities.includes("READ")
      ? "READ"
      : "NONE";
  return {
    level,
    sensitive: g.capabilities.includes("SENSITIVE"),
    consolidated: g.capabilities.includes("CONSOLIDATED"),
    canDelete: g.capabilities.includes("DELETE"),
  };
}

function toCapabilities(row: RowState, isAdmin: boolean): Capability[] {
  const caps: Capability[] = [];
  // Administrador já lê e lança pelo papel: só o sensível é concedido, e ele
  // exige leitura junto (o servidor recusa SENSITIVE sozinho).
  if (isAdmin) {
    if (row.sensitive) caps.push("READ", "SENSITIVE");
  } else {
    if (row.level === "READ") caps.push("READ");
    if (row.level === "WRITE") caps.push("READ", "WRITE");
    if (row.sensitive && row.level !== "NONE") caps.push("SENSITIVE");
  }
  // O PUT define o conjunto INTEIRO do espaço: omitir revogaria a visão.
  if (row.consolidated) caps.push("CONSOLIDATED");
  if (row.canDelete && row.level !== "NONE") caps.push("DELETE");
  return caps;
}

export function FinanceAccessPanel({
  userId,
  isAdmin,
}: {
  userId: string;
  /** Administrador humano: já opera o caixa pelo papel. */
  isAdmin: boolean;
}) {
  const base = `/api/painel/usuarios/${userId}/acesso-financeiro`;
  const [grants, setGrants] = useState<SpaceGrant[]>([]);
  const [rows, setRows] = useState<Record<string, RowState>>({});
  const [loading, setLoading] = useState(true);
  const [savingSpace, setSavingSpace] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const apply = useCallback((spaces: SpaceGrant[]) => {
    setGrants(spaces);
    setRows(Object.fromEntries(spaces.map((g) => [g.space, toRow(g)])));
  }, []);

  useEffect(() => {
    setLoading(true);
    fetch(base, { cache: "no-store" })
      .then(async (res) => {
        const payload = await res.json().catch(() => null);
        if (!res.ok) {
          setError(
            payload?.error ||
              "Não foi possível carregar o acesso ao Financeiro.",
          );
          return;
        }
        apply(payload.spaces as SpaceGrant[]);
      })
      .catch(() =>
        setError("Não foi possível carregar o acesso ao Financeiro."),
      )
      .finally(() => setLoading(false));
  }, [base, apply]);

  async function save(space: string) {
    const row = rows[space];
    if (!row) return;
    setSavingSpace(space);
    try {
      const res = await fetch(base, {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          space,
          capabilities: toCapabilities(row, isAdmin),
        }),
      });
      const payload = await res.json().catch(() => null);
      if (!res.ok) {
        toast.error(payload?.error || "Não foi possível salvar o acesso.");
        return;
      }
      apply(payload.spaces as SpaceGrant[]);
      toast.success("Acesso ao Financeiro atualizado.");
    } finally {
      setSavingSpace(null);
    }
  }

  const dirty = (g: SpaceGrant) => {
    const now = rows[g.space];
    if (!now) return false;
    return (
      toCapabilities(now, isAdmin).join(",") !==
      toCapabilities(toRow(g), isAdmin).join(",")
    );
  };

  return (
    <div className="space-y-3 rounded-lg border border-emerald-400/20 bg-emerald-500/5 p-3">
      <div className="flex items-center gap-2 text-sm font-semibold text-white">
        <Landmark className="h-4 w-4 text-emerald-300" aria-hidden="true" />
        Acesso ao Financeiro
      </div>
      <p className="text-xs text-navy-100/60">
        {isAdmin
          ? "Administrador já vê e lança no Financeiro. Aqui você libera, por espaço, salários, pró-labore e distribuição de lucro."
          : "Por espaço: ver os lançamentos, ou ver e lançar (pagar e cancelar com motivo). Salários, pró-labore e distribuição de lucro são liberados à parte. Vale também para a chave de API do agente."}
      </p>

      {loading ? (
        <p className="text-xs text-navy-100/40">Carregando…</p>
      ) : error ? (
        <p className="text-xs text-red-300">{error}</p>
      ) : (
        <ul className="divide-y divide-white/5 rounded-lg border border-white/10">
          {grants.map((g) => {
            const row = rows[g.space] ?? toRow(g);
            const set = (patch: Partial<RowState>) =>
              setRows((r) => ({ ...r, [g.space]: { ...row, ...patch } }));
            const sensitiveDisabled =
              !g.hasSpace || (!isAdmin && row.level === "NONE");
            return (
              <li
                key={g.space}
                className="flex flex-wrap items-center gap-3 px-3 py-2"
              >
                <span className="min-w-[8rem] flex-1 text-xs font-medium text-white">
                  {g.spaceName}
                  {!g.hasSpace && (
                    <span className="block text-[11px] font-normal text-navy-100/40">
                      Sem este espaço no cadastro — libere o espaço e salve
                      antes.
                    </span>
                  )}
                </span>
                {!isAdmin && (
                  <select
                    aria-label={`Financeiro em ${g.spaceName}`}
                    className={selectCls}
                    disabled={!g.hasSpace}
                    value={row.level}
                    onChange={(e) => {
                      const level = e.target.value as Level;
                      set({
                        level,
                        sensitive: level === "NONE" ? false : row.sensitive,
                        canDelete: level === "NONE" ? false : row.canDelete,
                      });
                    }}
                  >
                    <option value="NONE" className="bg-navy-950">
                      Sem acesso
                    </option>
                    <option value="READ" className="bg-navy-950">
                      Ver
                    </option>
                    <option value="WRITE" className="bg-navy-950">
                      Ver e lançar
                    </option>
                  </select>
                )}
                <label className="flex items-center gap-1.5 text-[11px] text-navy-100/70">
                  <input
                    type="checkbox"
                    className="h-3.5 w-3.5 accent-emerald-500"
                    disabled={sensitiveDisabled}
                    checked={row.sensitive}
                    onChange={(e) => set({ sensitive: e.target.checked })}
                  />
                  Salários, pró-labore e distribuição
                </label>
                {g.deleteAllowed && (
                  <label className="flex items-center gap-1.5 text-[11px] text-navy-100/70">
                    <input
                      type="checkbox"
                      className="h-3.5 w-3.5 accent-emerald-500"
                      disabled={!g.hasSpace || row.level === "NONE"}
                      checked={row.canDelete}
                      onChange={(e) => set({ canDelete: e.target.checked })}
                    />
                    Excluir cancelados sem pagamento (pela chave)
                  </label>
                )}
                {g.consolidatedAllowed && (
                  <label className="flex items-center gap-1.5 text-[11px] text-navy-100/70">
                    <input
                      type="checkbox"
                      className="h-3.5 w-3.5 accent-emerald-500"
                      disabled={!g.hasSpace}
                      checked={row.consolidated}
                      onChange={(e) => set({ consolidated: e.target.checked })}
                    />
                    Visão consolidada da empresa (só totais)
                  </label>
                )}
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  disabled={!dirty(g) || savingSpace !== null}
                  onClick={() => void save(g.space)}
                >
                  {savingSpace === g.space ? (
                    <Loader2
                      className="h-3.5 w-3.5 animate-spin"
                      aria-hidden="true"
                    />
                  ) : null}
                  Salvar
                </Button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
