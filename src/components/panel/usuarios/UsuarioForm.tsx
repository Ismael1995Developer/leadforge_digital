"use client";

import { useState } from "react";
import {
  MessageCircle,
  Shield,
  ShieldOff,
  User as UserIcon,
} from "lucide-react";
import { SPACE_OPTIONS, type SpaceId } from "@/lib/spaces/config";
import {
  ROLES,
  ROLE_LABELS,
  type Role,
  type UserDTO,
} from "@/lib/usuarios/types";

interface Props {
  initial?: UserDTO;
  onCancel: () => void;
  onSuccess: (user: UserDTO) => void;
  /** Chamado após uma alteração que não fecha o modal (ex.: desativar 2FA) — atualiza a lista por trás. */
  onUserChanged?: () => void;
}

const inputCls =
  "w-full rounded-lg border border-white/10 bg-navy-950/60 px-3 py-2 text-sm text-white placeholder:text-navy-100/30 focus:border-orange-400/60 focus:outline-none focus:ring-1 focus:ring-orange-400/40";
const labelCls = "mb-1 block text-xs font-medium text-navy-100/60";

export function UsuarioForm({
  initial,
  onCancel,
  onSuccess,
  onUserChanged,
}: Props) {
  const isEdit = Boolean(initial);
  const [name, setName] = useState(initial?.name ?? "");
  const [email, setEmail] = useState(initial?.email ?? "");
  const [password, setPassword] = useState("");
  const [role, setRole] = useState<Role>(initial?.role ?? "colaborador");
  const [spaces, setSpaces] = useState<SpaceId[]>(initial?.spaces ?? []);
  const [whatsappSpaces, setWhatsappSpaces] = useState<SpaceId[]>(
    initial?.whatsappSpaces ?? [],
  );
  const [active, setActive] = useState(initial?.active ?? true);
  const [twoFactorEnabled, setTwoFactorEnabled] = useState(
    initial?.twoFactorEnabled ?? false,
  );
  const [disabling2fa, setDisabling2fa] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const disable2fa = async () => {
    if (!initial) return;
    if (
      !confirm(
        `Desativar a verificação em duas etapas de "${initial.name}"? Na próxima vez, o login pedirá só a senha.`,
      )
    )
      return;
    setDisabling2fa(true);
    try {
      const res = await fetch(
        `/api/painel/usuarios/${initial.id}/2fa/disable`,
        { method: "POST" },
      );
      if (!res.ok) {
        const j = await res.json().catch(() => null);
        alert(j?.error || "Não foi possível desativar o 2FA.");
        return;
      }
      setTwoFactorEnabled(false);
      onUserChanged?.();
    } finally {
      setDisabling2fa(false);
    }
  };

  const toggleSpace = (id: SpaceId) =>
    setSpaces((prev) => {
      const next = prev.includes(id)
        ? prev.filter((s) => s !== id)
        : [...prev, id];
      // Tirar o espaço geral também tira o WhatsApp liberado dele.
      if (!next.includes(id)) {
        setWhatsappSpaces((wa) => wa.filter((s) => s !== id));
      }
      return next;
    });

  const toggleWhatsapp = (id: SpaceId) =>
    setWhatsappSpaces((prev) =>
      prev.includes(id) ? prev.filter((s) => s !== id) : [...prev, id],
    );

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (role === "colaborador" && spaces.length === 0) {
      setError("Selecione ao menos um espaço para o colaborador.");
      return;
    }

    const payload: Record<string, unknown> = {
      name,
      email,
      role,
      spaces: role === "admin" ? [] : spaces,
      whatsappSpaces: role === "admin" ? [] : whatsappSpaces,
      active,
    };
    // Senha: obrigatória ao criar; no editar só envia se preenchida.
    if (!isEdit || password.trim()) payload.password = password;

    setSaving(true);
    try {
      const res = await fetch(
        isEdit ? `/api/painel/usuarios/${initial!.id}` : "/api/painel/usuarios",
        {
          method: isEdit ? "PATCH" : "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        },
      );
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Erro ao salvar usuário");
      onSuccess(json.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Erro ao salvar");
    } finally {
      setSaving(false);
    }
  };

  return (
    <form onSubmit={submit} className="space-y-4">
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div>
          <label className={labelCls} htmlFor="u-name">
            Nome *
          </label>
          <input
            id="u-name"
            className={inputCls}
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Nome do colaborador"
          />
        </div>
        <div>
          <label className={labelCls} htmlFor="u-email">
            E-mail *
          </label>
          <input
            id="u-email"
            type="email"
            className={inputCls}
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="email@empresa.com"
          />
        </div>
      </div>

      <div>
        <label className={labelCls} htmlFor="u-pass">
          Senha {isEdit ? "(deixe em branco para manter)" : "*"}
        </label>
        <input
          id="u-pass"
          type="password"
          className={inputCls}
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          placeholder={isEdit ? "••••••••" : "Mínimo 6 caracteres"}
          autoComplete="new-password"
        />
      </div>

      {/* Verificação em duas etapas (só ao editar, e só se estiver ativa) */}
      {isEdit && twoFactorEnabled && (
        <div className="flex items-center justify-between gap-3 rounded-lg border border-white/10 bg-navy-950/40 p-3">
          <div>
            <p className="text-sm font-medium text-white">
              Verificação em duas etapas
            </p>
            <p className="text-xs text-navy-100/40">
              Ativa — o login pede um código do autenticador.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void disable2fa()}
            disabled={disabling2fa}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-amber-400/30 px-3 py-1.5 text-xs font-medium text-amber-300 transition-colors hover:bg-amber-500/10 disabled:opacity-50"
          >
            <ShieldOff className="h-3.5 w-3.5" />
            {disabling2fa ? "Desativando…" : "Desativar 2FA"}
          </button>
        </div>
      )}

      {/* Nível de acesso */}
      <div>
        <label className={labelCls}>Nível de acesso</label>
        <div className="flex gap-2">
          {ROLES.map((r) => {
            const activeRole = role === r;
            const Icon = r === "admin" ? Shield : UserIcon;
            return (
              <button
                key={r}
                type="button"
                onClick={() => setRole(r)}
                className={`inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg border px-3 py-2 text-sm font-medium transition-colors ${
                  activeRole
                    ? "border-orange-400/50 bg-orange-500/15 text-orange-200"
                    : "border-white/10 text-navy-100/60 hover:bg-white/5 hover:text-white"
                }`}
              >
                <Icon className="h-4 w-4" />
                {ROLE_LABELS[r]}
              </button>
            );
          })}
        </div>
        <p className="mt-1 text-[11px] text-navy-100/40">
          {role === "admin"
            ? "Gerencia usuários e acessa todos os espaços."
            : "Acessa apenas os espaços selecionados abaixo."}
        </p>
      </div>

      {/* Espaços (só colaborador) */}
      {role === "colaborador" && (
        <div>
          <label className={labelCls}>Espaços liberados</label>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
            {SPACE_OPTIONS.map((o) => {
              const checked = spaces.includes(o.id);
              return (
                <button
                  key={o.id}
                  type="button"
                  onClick={() => toggleSpace(o.id)}
                  className={`flex items-center gap-2 rounded-lg border px-3 py-2 text-left transition-colors ${
                    checked
                      ? "border-emerald-400/40 bg-emerald-500/10"
                      : "border-white/10 hover:bg-white/5"
                  }`}
                >
                  <span
                    className={`flex h-6 w-6 shrink-0 items-center justify-center rounded bg-gradient-to-br ${o.accent.badge} text-xs font-black text-white`}
                  >
                    {o.initial}
                  </span>
                  <span className="min-w-0 flex-1 truncate text-xs text-white">
                    {o.name}
                  </span>
                  <input
                    type="checkbox"
                    checked={checked}
                    readOnly
                    className="h-4 w-4 accent-emerald-500"
                  />
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* WhatsApp liberado (só colaborador, e só dentro dos espaços já selecionados) */}
      {role === "colaborador" && (
        <div>
          <label className={labelCls}>WhatsApp liberado</label>
          {spaces.length === 0 ? (
            <p className="text-xs text-navy-100/30">
              Selecione ao menos um espaço acima para liberar o WhatsApp dele.
            </p>
          ) : (
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
              {SPACE_OPTIONS.filter((o) => spaces.includes(o.id)).map((o) => {
                const checked = whatsappSpaces.includes(o.id);
                return (
                  <button
                    key={o.id}
                    type="button"
                    onClick={() => toggleWhatsapp(o.id)}
                    className={`flex items-center gap-2 rounded-lg border px-3 py-2 text-left transition-colors ${
                      checked
                        ? "border-emerald-400/40 bg-emerald-500/10"
                        : "border-white/10 hover:bg-white/5"
                    }`}
                  >
                    <MessageCircle className="h-4 w-4 shrink-0 text-navy-100/50" />
                    <span className="min-w-0 flex-1 truncate text-xs text-white">
                      {o.name}
                    </span>
                    <input
                      type="checkbox"
                      checked={checked}
                      readOnly
                      className="h-4 w-4 accent-emerald-500"
                    />
                  </button>
                );
              })}
            </div>
          )}
          <p className="mt-1 text-[11px] text-navy-100/40">
            Controla só o atendimento via WhatsApp — separado do acesso geral ao
            espaço.
          </p>
        </div>
      )}

      <label className="flex items-center gap-2 text-sm text-navy-100/70">
        <input
          type="checkbox"
          checked={active}
          onChange={(e) => setActive(e.target.checked)}
          className="h-4 w-4 accent-orange-500"
        />
        Acesso ativo (pode fazer login)
      </label>

      {error && (
        <p className="rounded-lg bg-red-500/10 px-3 py-2 text-sm text-red-400">
          {error}
        </p>
      )}

      <div className="flex justify-end gap-3 pt-2">
        <button
          type="button"
          onClick={onCancel}
          className="rounded-lg px-4 py-2 text-sm font-medium text-navy-100/60 transition-colors hover:text-white"
        >
          Cancelar
        </button>
        <button
          type="submit"
          disabled={saving}
          className="rounded-lg bg-gradient-to-r from-orange-500 to-orange-400 px-5 py-2 text-sm font-semibold text-white shadow-lg transition-transform hover:scale-[1.03] disabled:opacity-50"
        >
          {saving ? "Salvando..." : isEdit ? "Salvar" : "Criar usuário"}
        </button>
      </div>
    </form>
  );
}
