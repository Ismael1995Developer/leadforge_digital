"use client";

import { useCallback, useEffect, useState, useRef } from "react";
import {
  UserCog,
  Plus,
  Pencil,
  Trash2,
  Shield,
  ShieldOff,
  User,
  MessageCircle,
} from "lucide-react";
import { Modal } from "@/components/panel/Modal";
import { SPACE_OPTIONS } from "@/lib/spaces/config";
import { ROLE_LABELS, type UserDTO } from "@/lib/usuarios/types";
import { UsuarioForm } from "./UsuarioForm";

const spaceName = (id: string) =>
  SPACE_OPTIONS.find((o) => o.id === id)?.name ?? id;

const formatLastLogin = (iso: string | null) =>
  iso
    ? new Date(iso).toLocaleString("pt-BR", {
        day: "2-digit",
        month: "2-digit",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit",
      })
    : "Nunca";

export function UsuariosView() {
  const [users, setUsers] = useState<UserDTO[]>([]);
  const [loading, setLoading] = useState(true);
  const firstLoad = useRef(true);
  const [creating, setCreating] = useState(false);
  const [editing, setEditing] = useState<UserDTO | null>(null);

  const load = useCallback(() => {
    if (firstLoad.current) {
      setLoading(true);
      firstLoad.current = false;
    }
    fetch("/api/painel/usuarios")
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => setUsers(j?.users ?? []))
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const remove = async (u: UserDTO) => {
    if (
      !confirm(
        `Remover o usuário "${u.name}"? Esta ação não pode ser desfeita.`,
      )
    )
      return;
    const res = await fetch(`/api/painel/usuarios/${u.id}`, {
      method: "DELETE",
    });
    if (!res.ok) {
      const j = await res.json().catch(() => null);
      alert(j?.error || "Não foi possível remover.");
      return;
    }
    load();
  };

  const disable2fa = async (u: UserDTO) => {
    if (
      !confirm(
        `Desativar a verificação em duas etapas de "${u.name}"? Na próxima vez, o login pedirá só a senha.`,
      )
    )
      return;
    const res = await fetch(`/api/painel/usuarios/${u.id}/2fa/disable`, {
      method: "POST",
    });
    if (!res.ok) {
      const j = await res.json().catch(() => null);
      alert(j?.error || "Não foi possível desativar o 2FA.");
      return;
    }
    load();
  };

  return (
    <div className="flex min-h-[calc(100dvh-3.25rem)] flex-col p-4 sm:p-6 lg:min-h-screen lg:p-8">
      <div className="mb-6 flex items-center justify-between">
        <div className="flex items-center gap-3">
          <UserCog className="h-6 w-6 text-orange-400" />
          <div>
            <h1 className="text-2xl font-bold text-white">Usuários</h1>
            <p className="text-sm text-navy-100/50">
              Gerencie a equipe, os acessos e os espaços de trabalho
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => setCreating(true)}
          className="inline-flex items-center gap-2 rounded-lg bg-gradient-to-r from-orange-500 to-orange-400 px-4 py-2 text-sm font-semibold text-white shadow-lg transition-transform hover:scale-[1.03]"
        >
          <Plus className="h-4 w-4" />
          Novo usuário
        </button>
      </div>

      {loading ? (
        <p className="text-sm text-navy-100/40">Carregando equipe…</p>
      ) : (
        <div className="overflow-x-auto rounded-2xl border border-white/10 bg-white/5">
          <table className="w-full min-w-[640px] text-left text-sm">
            <thead className="border-b border-white/10 text-xs uppercase tracking-wide text-navy-100/50">
              <tr>
                <th className="px-4 py-3">Usuário</th>
                <th className="px-4 py-3">Acesso</th>
                <th className="px-4 py-3">Espaços</th>
                <th className="px-4 py-3">WhatsApp</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3">Último acesso</th>
                <th className="px-4 py-3 text-right">Ações</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/5">
              {users.map((u) => (
                <tr key={u.id} className="hover:bg-white/5">
                  <td className="px-4 py-3">
                    <p className="font-medium text-white">{u.name}</p>
                    <p className="text-xs text-navy-100/40">{u.email}</p>
                  </td>
                  <td className="px-4 py-3">
                    <span
                      className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                        u.role === "admin"
                          ? "bg-orange-500/15 text-orange-300"
                          : "bg-white/10 text-navy-100/60"
                      }`}
                    >
                      {u.role === "admin" ? (
                        <Shield className="h-3 w-3" />
                      ) : (
                        <User className="h-3 w-3" />
                      )}
                      {ROLE_LABELS[u.role]}
                    </span>
                  </td>
                  <td className="px-4 py-3">
                    {u.role === "admin" ? (
                      <span className="text-xs text-navy-100/40">Todos</span>
                    ) : (
                      <div className="flex flex-wrap gap-1">
                        {u.spaces.length === 0 ? (
                          <span className="text-xs text-red-300/70">
                            Nenhum
                          </span>
                        ) : (
                          u.spaces.map((s) => (
                            <span
                              key={s}
                              className="rounded bg-white/10 px-1.5 py-0.5 text-[10px] text-navy-100/70"
                            >
                              {spaceName(s)}
                            </span>
                          ))
                        )}
                      </div>
                    )}
                  </td>
                  <td className="px-4 py-3">
                    {u.role === "admin" ? (
                      <span className="text-xs text-navy-100/40">Todos</span>
                    ) : u.whatsappSpaces.length === 0 ? (
                      <span className="text-xs text-navy-100/30">Nenhum</span>
                    ) : (
                      <div className="flex flex-wrap gap-1">
                        {u.whatsappSpaces.map((s) => (
                          <span
                            key={s}
                            className="inline-flex items-center gap-1 rounded bg-emerald-500/10 px-1.5 py-0.5 text-[10px] text-emerald-300"
                          >
                            <MessageCircle className="h-2.5 w-2.5" />
                            {spaceName(s)}
                          </span>
                        ))}
                      </div>
                    )}
                  </td>
                  <td className="px-4 py-3">
                    <span
                      className={`inline-flex items-center gap-1.5 text-xs ${
                        u.active ? "text-emerald-300" : "text-navy-100/40"
                      }`}
                    >
                      <span
                        className={`h-1.5 w-1.5 rounded-full ${
                          u.active ? "bg-emerald-400" : "bg-navy-100/30"
                        }`}
                      />
                      {u.active ? "Ativo" : "Inativo"}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-xs text-navy-100/50">
                    {formatLastLogin(u.lastLoginAt)}
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex justify-end gap-1">
                      {u.twoFactorEnabled && (
                        <button
                          type="button"
                          onClick={() => disable2fa(u)}
                          className="rounded-lg p-1.5 text-navy-100/50 transition-colors hover:bg-amber-500/10 hover:text-amber-300"
                          title="Desativar verificação em duas etapas"
                        >
                          <ShieldOff className="h-4 w-4" />
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => setEditing(u)}
                        className="rounded-lg p-1.5 text-navy-100/50 transition-colors hover:bg-white/5 hover:text-white"
                        title="Editar"
                      >
                        <Pencil className="h-4 w-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => remove(u)}
                        className="rounded-lg p-1.5 text-navy-100/50 transition-colors hover:bg-red-500/10 hover:text-red-300"
                        title="Remover"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {creating && (
        <Modal title="Novo usuário" onClose={() => setCreating(false)}>
          <UsuarioForm
            onCancel={() => setCreating(false)}
            onSuccess={() => {
              setCreating(false);
              load();
            }}
          />
        </Modal>
      )}

      {editing && (
        <Modal title="Editar usuário" onClose={() => setEditing(null)}>
          <UsuarioForm
            initial={editing}
            onCancel={() => setEditing(null)}
            onSuccess={() => {
              setEditing(null);
              load();
            }}
          />
        </Modal>
      )}
    </div>
  );
}
