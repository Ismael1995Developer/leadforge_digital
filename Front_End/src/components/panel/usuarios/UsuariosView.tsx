"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Bot,
  MessageCircle,
  Pencil,
  Plus,
  Shield,
  Trash2,
  User,
  UserCog,
} from "lucide-react";
import { toast } from "sonner";
import type { ColumnDef } from "@tanstack/react-table";
import { Modal } from "@frontend/components/panel/Modal";
import { DataTable } from "@frontend/components/ui/DataTable";
import { SPACE_OPTIONS } from "@backend/lib/spaces/config";
import { ROLE_LABELS, type UserDTO } from "@backend/lib/usuarios/types";
import { UsuarioForm } from "./UsuarioForm";

const spaceName = (id: string) =>
  SPACE_OPTIONS.find((option) => option.id === id)?.name ?? id;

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
  const [creating, setCreating] = useState(false);
  const [editing, setEditing] = useState<UserDTO | null>(null);
  const firstLoad = useRef(true);

  const load = useCallback(() => {
    if (firstLoad.current) {
      setLoading(true);
      firstLoad.current = false;
    }
    fetch("/api/painel/usuarios")
      .then((response) => (response.ok ? response.json() : null))
      .then((payload) => setUsers(payload?.users ?? []))
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => load(), [load]);

  const remove = useCallback(
    async (user: UserDTO) => {
      if (
        !confirm(
          `Remover o usuário "${user.name}"? Esta ação não pode ser desfeita.`,
        )
      ) {
        return;
      }

      const response = await fetch(`/api/painel/usuarios/${user.id}`, {
        method: "DELETE",
      });
      if (!response.ok) {
        const payload = await response.json().catch(() => null);
        toast.error(payload?.error || "Não foi possível remover o usuário.");
        return;
      }
      toast.success("Usuário removido com sucesso.");
      load();
    },
    [load],
  );

  const columns = useMemo<ColumnDef<UserDTO>[]>(
    () => [
      {
        accessorKey: "name",
        header: "Usuário",
        cell: ({ row }) => (
          <div>
            <p className="flex items-center gap-1.5 font-medium text-white">
              {row.original.name}
              {row.original.kind === "AI" && (
                <span
                  className="inline-flex items-center gap-1 rounded bg-cyan-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-cyan-300"
                  title="Agente de IA — acesso por chave de API"
                >
                  <Bot className="h-3 w-3" /> IA
                </span>
              )}
            </p>
            <p className="text-xs text-navy-100/40">{row.original.email}</p>
          </div>
        ),
      },
      {
        accessorKey: "role",
        header: "Acesso",
        cell: ({ row }) => {
          const admin = row.original.role === "admin";
          const Icon = admin ? Shield : User;
          return (
            <span
              className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                admin
                  ? "bg-orange-500/15 text-orange-300"
                  : "bg-white/10 text-navy-100/60"
              }`}
            >
              <Icon className="h-3 w-3" aria-hidden="true" />
              {ROLE_LABELS[row.original.role]}
            </span>
          );
        },
      },
      {
        id: "spaces",
        header: "Espaços",
        enableSorting: false,
        cell: ({ row }) =>
          row.original.role === "admin" ? (
            <span className="text-xs text-navy-100/40">Todos</span>
          ) : (
            <div className="flex flex-wrap gap-1">
              {row.original.spaces.length === 0 ? (
                <span className="text-xs text-red-300/70">Nenhum</span>
              ) : (
                row.original.spaces.map((space) => (
                  <span
                    key={space}
                    className="rounded bg-white/10 px-1.5 py-0.5 text-[10px] text-navy-100/70"
                  >
                    {spaceName(space)}
                  </span>
                ))
              )}
            </div>
          ),
      },
      {
        id: "whatsappSpaces",
        header: "WhatsApp",
        enableSorting: false,
        cell: ({ row }) =>
          row.original.role === "admin" ? (
            <span className="text-xs text-navy-100/40">Todos</span>
          ) : row.original.whatsappSpaces.length === 0 ? (
            <span className="text-xs text-navy-100/30">Nenhum</span>
          ) : (
            <div className="flex flex-wrap gap-1">
              {row.original.whatsappSpaces.map((space) => (
                <span
                  key={space}
                  className="inline-flex items-center gap-1 rounded bg-emerald-500/10 px-1.5 py-0.5 text-[10px] text-emerald-300"
                >
                  <MessageCircle className="h-2.5 w-2.5" aria-hidden="true" />
                  {spaceName(space)}
                </span>
              ))}
            </div>
          ),
      },
      {
        accessorKey: "active",
        header: "Status",
        cell: ({ row }) => (
          <span
            className={`inline-flex items-center gap-1.5 text-xs ${
              row.original.active ? "text-emerald-300" : "text-navy-100/40"
            }`}
          >
            <span
              className={`h-1.5 w-1.5 rounded-full ${
                row.original.active ? "bg-emerald-400" : "bg-navy-100/30"
              }`}
              aria-hidden="true"
            />
            {row.original.active ? "Ativo" : "Inativo"}
          </span>
        ),
      },
      {
        accessorKey: "lastLoginAt",
        header: "Último acesso",
        cell: ({ row }) => (
          <span className="text-xs text-navy-100/50">
            {formatLastLogin(row.original.lastLoginAt)}
          </span>
        ),
      },
      {
        id: "actions",
        header: () => <span className="block text-right">Ações</span>,
        enableSorting: false,
        cell: ({ row }) => (
          <div className="flex justify-end gap-1">
            <button
              type="button"
              onClick={() => setEditing(row.original)}
              className="flex h-10 w-10 items-center justify-center rounded-lg text-navy-100/50 transition-colors hover:bg-white/5 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              aria-label={`Editar ${row.original.name}`}
            >
              <Pencil className="h-4 w-4" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={() => void remove(row.original)}
              className="flex h-10 w-10 items-center justify-center rounded-lg text-navy-100/50 transition-colors hover:bg-red-500/10 hover:text-red-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              aria-label={`Remover ${row.original.name}`}
            >
              <Trash2 className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        ),
      },
    ],
    [remove],
  );

  return (
    // Sem calc de viewport: a página só flui normalmente e quem rola é o
    // `<main>` do PanelShell — sem região interna de altura travada aqui,
    // então `min-h-screen` era só cosmético.
    <div className="p-1">
      <div className="mb-6 flex items-center justify-between gap-4">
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
          className="inline-flex h-11 shrink-0 items-center gap-2 rounded-lg bg-gradient-to-r from-orange-500 to-orange-400 px-4 text-sm font-semibold text-white shadow-lg transition-transform hover:scale-[1.03] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <Plus className="h-4 w-4" aria-hidden="true" />
          <span className="hidden sm:inline">Novo usuário</span>
        </button>
      </div>

      {loading ? (
        <p className="text-sm text-navy-100/40">Carregando equipe…</p>
      ) : (
        <DataTable
          columns={columns}
          data={users}
          getRowId={(user) => user.id}
          emptyMessage="Nenhum usuário cadastrado."
          className="border-white/10 bg-white/5 text-white"
        />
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
            onUserChanged={load}
          />
        </Modal>
      )}
    </div>
  );
}
