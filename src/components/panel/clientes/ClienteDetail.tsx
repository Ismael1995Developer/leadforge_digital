"use client";

import { useEffect, useState, useRef } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import {
  ArrowLeft,
  Pencil,
  Trash2,
  Mail,
  Phone,
  Globe,
  Instagram,
  Lock,
  Unlock,
} from "lucide-react";
import { Modal } from "@/components/panel/Modal";
import { ClienteForm } from "./ClienteForm";
import { ClientStatusBadge } from "./ClientStatusBadge";
import { CalendarioEditorialTab } from "./calendario/CalendarioEditorialTab";
import { OnboardingTab } from "./onboarding/OnboardingTab";
import type { ClientDTO } from "@/lib/clientes/types";
import type { SpaceId } from "@/lib/spaces/config";

function Field({
  icon: Icon,
  label,
  value,
  href,
}: {
  icon?: React.ElementType;
  label: string;
  value?: string | null;
  href?: string;
}) {
  if (!value) return null;
  return (
    <div className="flex items-start gap-3 py-2">
      {Icon && <Icon className="mt-0.5 h-4 w-4 shrink-0 text-orange-400/70" />}
      <div>
        <p className="text-xs text-navy-100/40">{label}</p>
        {href ? (
          <a
            href={href}
            target="_blank"
            rel="noopener noreferrer"
            className="text-sm text-cyan-300 hover:underline"
          >
            {value}
          </a>
        ) : (
          <p className="text-sm text-white">{value}</p>
        )}
      </div>
    </div>
  );
}

export function ClienteDetail({
  id,
  segments,
  spaceId,
}: {
  id: string;
  segments: string[];
  spaceId: SpaceId;
}) {
  const router = useRouter();
  const [client, setClient] = useState<ClientDTO | null>(null);
  const [loading, setLoading] = useState(true);
  const firstLoad = useRef(true);
  const [notFound, setNotFound] = useState(false);
  const [editing, setEditing] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [tab, setTab] = useState<"dados" | "calendario" | "onboarding">(
    "dados",
  );
  const [togglingBlock, setTogglingBlock] = useState(false);
  const showCalendario = spaceId === "marketing";
  const showOnboarding = spaceId === "marketing";
  const showTabs = showCalendario || showOnboarding;

  const fetchClient = async () => {
    if (firstLoad.current) {
      setLoading(true);
      firstLoad.current = false;
    }
    try {
      const res = await fetch(`/api/painel/clientes/${id}`);
      if (res.status === 404) {
        setNotFound(true);
        return;
      }
      if (res.ok) {
        const json = await res.json();
        setClient(json.client);
      }
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchClient();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  const handleDelete = async () => {
    setDeleting(true);
    try {
      const res = await fetch(`/api/painel/clientes/${id}`, {
        method: "DELETE",
      });
      if (res.ok) router.push("/dashboard/clientes");
    } finally {
      setDeleting(false);
    }
  };

  const toggleBlock = async (blocked: boolean) => {
    setTogglingBlock(true);
    try {
      const res = await fetch(`/api/painel/clientes/${id}/bloqueio`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ blocked }),
      });
      if (res.ok) fetchClient();
    } finally {
      setTogglingBlock(false);
    }
  };

  const blockDateLabel = (iso: string) =>
    new Date(iso).toLocaleDateString("pt-BR");

  if (loading) {
    return <div className="p-8 text-sm text-navy-100/40">Carregando...</div>;
  }

  if (notFound || !client) {
    return (
      <div className="p-4 sm:p-6 lg:p-8">
        <Link
          href="/dashboard/clientes"
          className="mb-4 inline-flex items-center gap-2 text-sm text-navy-100/60 hover:text-white"
        >
          <ArrowLeft className="h-4 w-4" />
          Voltar
        </Link>
        <p className="text-navy-100/50">Cliente não encontrado.</p>
      </div>
    );
  }

  const waLink = client.whatsapp
    ? `https://wa.me/${client.whatsapp.replace(/\D/g, "")}`
    : undefined;
  const igLink = client.instagram
    ? `https://instagram.com/${client.instagram.replace(/^@/, "")}`
    : undefined;
  const siteLink = client.website
    ? client.website.startsWith("http")
      ? client.website
      : `https://${client.website}`
    : undefined;

  return (
    <div className="p-4 sm:p-6 lg:p-8">
      <Link
        href="/dashboard/clientes"
        className="mb-4 inline-flex items-center gap-2 text-sm text-navy-100/60 hover:text-white"
      >
        <ArrowLeft className="h-4 w-4" />
        Voltar para clientes
      </Link>

      {/* Cabeçalho */}
      <div className="mb-6 flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="mb-2 flex flex-wrap items-center gap-3">
            <h1 className="text-2xl font-bold text-white">
              {client.companyName}
            </h1>
            <ClientStatusBadge status={client.status} />
            {client.billingBlocked && (
              <span className="inline-flex items-center gap-1 rounded-full bg-red-500/15 px-2.5 py-0.5 text-xs font-semibold uppercase tracking-wide text-red-300">
                <Lock className="h-3 w-3" />
                Inadimplente
              </span>
            )}
          </div>
          {client.segment && (
            <p className="text-sm text-navy-100/50">{client.segment}</p>
          )}
        </div>
        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => setEditing(true)}
            className="inline-flex items-center gap-2 rounded-lg border border-white/10 px-3 py-2 text-sm font-medium text-navy-100/80 transition-colors hover:bg-white/5 hover:text-white"
          >
            <Pencil className="h-4 w-4" />
            Editar
          </button>
          {client.billingBlocked ? (
            <button
              type="button"
              disabled={togglingBlock}
              onClick={() => toggleBlock(false)}
              className="inline-flex items-center gap-2 rounded-lg border border-emerald-500/30 px-3 py-2 text-sm font-medium text-emerald-300 transition-colors hover:bg-emerald-500/10 disabled:opacity-50"
            >
              <Unlock className="h-4 w-4" />
              Desbloquear
            </button>
          ) : (
            <button
              type="button"
              disabled={togglingBlock}
              onClick={() => toggleBlock(true)}
              className="inline-flex items-center gap-2 rounded-lg border border-amber-500/30 px-3 py-2 text-sm font-medium text-amber-300 transition-colors hover:bg-amber-500/10 disabled:opacity-50"
            >
              <Lock className="h-4 w-4" />
              Bloquear
            </button>
          )}
          <button
            type="button"
            onClick={() => setConfirmDelete(true)}
            className="inline-flex items-center gap-2 rounded-lg border border-red-500/30 px-3 py-2 text-sm font-medium text-red-300 transition-colors hover:bg-red-500/10"
          >
            <Trash2 className="h-4 w-4" />
            Excluir
          </button>
        </div>
      </div>

      {client.billingBlocked && (
        <div className="mb-6 flex items-start gap-3 rounded-xl border border-red-500/30 bg-red-500/10 p-4 text-sm text-red-200">
          <Lock className="mt-0.5 h-4 w-4 shrink-0" />
          <div>
            <p className="font-semibold">
              Cliente bloqueado por inadimplência
              {client.billingBlockedAt
                ? ` desde ${blockDateLabel(client.billingBlockedAt)}`
                : ""}
              .
            </p>
            <p className="mt-1 text-red-200/80">
              Novas propostas, contratos e cobranças estão bloqueados e as
              cobranças recorrentes estão pausadas até a regularização das
              faturas em atraso.
            </p>
          </div>
        </div>
      )}

      {showTabs && (
        <div className="mb-6 flex gap-2 border-b border-white/10">
          <button
            type="button"
            onClick={() => setTab("dados")}
            className={`border-b-2 px-4 py-2 text-sm font-medium transition-colors ${
              tab === "dados"
                ? "border-cyan-400 text-white"
                : "border-transparent text-navy-100/50 hover:text-white"
            }`}
          >
            Dados
          </button>
          {showOnboarding && (
            <button
              type="button"
              onClick={() => setTab("onboarding")}
              className={`border-b-2 px-4 py-2 text-sm font-medium transition-colors ${
                tab === "onboarding"
                  ? "border-cyan-400 text-white"
                  : "border-transparent text-navy-100/50 hover:text-white"
              }`}
            >
              Onboarding
            </button>
          )}
          {showCalendario && (
            <button
              type="button"
              onClick={() => setTab("calendario")}
              className={`border-b-2 px-4 py-2 text-sm font-medium transition-colors ${
                tab === "calendario"
                  ? "border-cyan-400 text-white"
                  : "border-transparent text-navy-100/50 hover:text-white"
              }`}
            >
              Calendário Editorial
            </button>
          )}
        </div>
      )}

      {tab === "onboarding" && showOnboarding ? (
        <OnboardingTab client={client} />
      ) : tab === "calendario" && showCalendario ? (
        <CalendarioEditorialTab clientId={client.id} />
      ) : (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
          {/* Contato */}
          <div className="rounded-xl border border-white/10 bg-white/5 p-6">
            <h2 className="mb-2 text-sm font-semibold text-white">Contato</h2>
            <Field
              icon={Phone}
              label="WhatsApp"
              value={client.whatsapp}
              href={waLink}
            />
            <Field
              icon={Mail}
              label="E-mail"
              value={client.email}
              href={client.email ? `mailto:${client.email}` : undefined}
            />
            <Field
              icon={Globe}
              label="Site"
              value={client.website}
              href={siteLink}
            />
            <Field
              icon={Instagram}
              label="Instagram"
              value={client.instagram}
              href={igLink}
            />
            {client.contactName && (
              <Field label="Pessoa de contato" value={client.contactName} />
            )}
          </div>

          {/* Detalhes */}
          <div className="rounded-xl border border-white/10 bg-white/5 p-6">
            <h2 className="mb-2 text-sm font-semibold text-white">Detalhes</h2>
            <Field
              label="Início do contrato"
              value={
                client.startDate
                  ? new Date(client.startDate).toLocaleDateString("pt-BR", {
                      timeZone: "UTC",
                    })
                  : null
              }
            />
            <Field
              label="Cadastrado em"
              value={new Date(client.createdAt).toLocaleDateString("pt-BR")}
            />
            {client.notes && (
              <div className="py-2">
                <p className="text-xs text-navy-100/40">Observações</p>
                <p className="whitespace-pre-wrap text-sm text-white">
                  {client.notes}
                </p>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Modal de edição */}
      {editing && (
        <Modal title="Editar cliente" onClose={() => setEditing(false)}>
          <ClienteForm
            initial={client}
            segments={segments}
            onCancel={() => setEditing(false)}
            onSuccess={(updated) => {
              setClient(updated);
              setEditing(false);
            }}
          />
        </Modal>
      )}

      {/* Confirmação de exclusão */}
      {confirmDelete && (
        <Modal title="Excluir cliente" onClose={() => setConfirmDelete(false)}>
          <p className="text-sm text-navy-100/70">
            Tem certeza que deseja excluir{" "}
            <strong className="text-white">{client.companyName}</strong>? O
            registro sai da lista, mas o histórico é preservado.
          </p>
          <div className="mt-6 flex justify-end gap-3">
            <button
              type="button"
              onClick={() => setConfirmDelete(false)}
              className="rounded-lg px-4 py-2 text-sm font-medium text-navy-100/60 hover:text-white"
            >
              Cancelar
            </button>
            <button
              type="button"
              onClick={handleDelete}
              disabled={deleting}
              className="rounded-lg bg-red-500 px-5 py-2 text-sm font-semibold text-white transition-colors hover:bg-red-600 disabled:opacity-50"
            >
              {deleting ? "Excluindo..." : "Excluir"}
            </button>
          </div>
        </Modal>
      )}
    </div>
  );
}
