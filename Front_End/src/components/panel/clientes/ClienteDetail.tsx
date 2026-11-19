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
  PhoneCall,
  Globe,
  Instagram,
  Facebook,
  Linkedin,
  Lock,
  Unlock,
  Image as ImageIcon,
  Upload,
  X,
  Copy,
  Check,
  IdCard,
  MapPin,
  MapPinned,
} from "lucide-react";
import { Modal } from "@frontend/components/panel/Modal";
import { ClienteForm } from "./ClienteForm";
import { ClientStatusBadge } from "./ClientStatusBadge";
import { CalendarioEditorialTab } from "./calendario/CalendarioEditorialTab";
import { IntegracoesTab } from "./integracoes/IntegracoesTab";
import { PublicacoesTab } from "./publicacoes/PublicacoesTab";
import { ClientComercialTab } from "./comercial/ClientComercialTab";
import { ClientTarefasTab } from "./ClientTarefasTab";
import { ClientReunioesTab } from "./ClientReunioesTab";
import { CLIENT_PERSON_TYPE_LABELS } from "@backend/lib/clientes/types";
import type { ClientDTO } from "@backend/lib/clientes/types";
import { PanelPage } from "@frontend/components/panel/PanelPage";
import { getSpace, type SpaceId } from "@backend/lib/spaces/config";

function Field({
  icon: Icon,
  label,
  value,
  href,
  copyValue,
}: {
  icon?: React.ElementType;
  label: string;
  value?: string | null;
  href?: string;
  /** Valor copiado ao clicar; omita para desabilitar o botão de copiar. */
  copyValue?: string | null;
}) {
  const [copied, setCopied] = useState(false);
  if (!value) return null;

  const copy = async () => {
    if (!copyValue) return;
    try {
      await navigator.clipboard.writeText(copyValue);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // Clipboard pode estar bloqueado pelo navegador.
    }
  };

  return (
    <div className="group flex items-start gap-3 py-2">
      {Icon && <Icon className="mt-0.5 h-4 w-4 shrink-0 text-orange-400/70" />}
      <div className="min-w-0 flex-1">
        <p className="text-xs text-navy-100/40">{label}</p>
        {href ? (
          <a
            href={href}
            target="_blank"
            rel="noopener noreferrer"
            className="break-words text-sm text-cyan-300 hover:underline"
          >
            {value}
          </a>
        ) : (
          <p className="break-words text-sm text-white">{value}</p>
        )}
      </div>
      {copyValue && (
        <button
          type="button"
          onClick={copy}
          title="Copiar"
          className="shrink-0 rounded-md p-1.5 text-navy-100/30 opacity-0 transition-all hover:bg-white/10 hover:text-white group-hover:opacity-100"
        >
          {copied ? (
            <Check className="h-3.5 w-3.5 text-emerald-400" />
          ) : (
            <Copy className="h-3.5 w-3.5" />
          )}
        </button>
      )}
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
  type Tab =
    | "dados"
    | "comercial"
    | "tarefas"
    | "reunioes"
    | "calendario"
    | "publicacoes"
    | "integracoes";
  const [tab, setTab] = useState<Tab>("dados");
  // PR13 (auditoria §23): Comercial/Tarefas/Reuniões carregam LAZY — só na
  // primeira abertura — e ficam montadas (escondidas via CSS) depois disso,
  // pra alternar entre tabs não refazer a request de cada seção.
  const [openedTabs, setOpenedTabs] = useState<Set<Tab>>(new Set());
  const goToTab = (t: Tab) => {
    setTab(t);
    setOpenedTabs((prev) => (prev.has(t) ? prev : new Set(prev).add(t)));
  };
  const [togglingBlock, setTogglingBlock] = useState(false);
  const [uploadingImage, setUploadingImage] = useState(false);
  const [imageError, setImageError] = useState<string | null>(null);
  const [brandLogo, setBrandLogo] = useState<string | null>(null);
  const [brandLoading, setBrandLoading] = useState(true);
  const [brandError, setBrandError] = useState<string | null>(null);
  const showCalendario = spaceId === "marketing";
  // PR13 (auditoria §2/§7): só `showCrm` habilita a área Comercial/Tarefas/
  // Reuniões novas — nunca `showClients` sozinho (solar tem showClients=true
  // mas showCrm=false, e não deve ganhar estas tabs nesta fase).
  const showCrm = getSpace(spaceId).showCrm;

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

  useEffect(() => {
    let active = true;
    setBrandLoading(true);
    fetch(`/api/painel/clientes/${id}/marca`)
      .then(async (res) => {
        const json = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(json.error || "Erro ao carregar logo");
        if (active) setBrandLogo(json.logoData ?? null);
      })
      .catch((error) => {
        if (active) {
          setBrandError(
            error instanceof Error ? error.message : "Erro ao carregar logo",
          );
        }
      })
      .finally(() => active && setBrandLoading(false));
    return () => {
      active = false;
    };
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

  const uploadCaseImage = async (file: File) => {
    setUploadingImage(true);
    setImageError(null);
    try {
      const form = new FormData();
      form.append("file", file);
      const res = await fetch(`/api/painel/clientes/${id}/case-imagem`, {
        method: "POST",
        body: form,
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Erro ao enviar imagem");
      setClient(json.client);
    } catch (e) {
      setImageError(e instanceof Error ? e.message : "Erro ao enviar imagem");
    } finally {
      setUploadingImage(false);
    }
  };

  const removeCaseImage = async () => {
    setUploadingImage(true);
    setImageError(null);
    try {
      const res = await fetch(`/api/painel/clientes/${id}/case-imagem`, {
        method: "DELETE",
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Erro ao remover imagem");
      setClient(json.client);
    } catch (e) {
      setImageError(e instanceof Error ? e.message : "Erro ao remover imagem");
    } finally {
      setUploadingImage(false);
    }
  };

  const uploadBrandLogo = async (file: File) => {
    setBrandError(null);
    if (!["image/png", "image/jpeg", "image/webp"].includes(file.type)) {
      setBrandError("Envie um logo PNG, JPG ou WebP.");
      return;
    }
    if (file.size > 256 * 1024) {
      setBrandError("Logo muito grande (máx. 256 KB).");
      return;
    }
    setBrandLoading(true);
    try {
      const logoData = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () =>
          reject(new Error("Não foi possível ler o arquivo."));
        reader.readAsDataURL(file);
      });
      const res = await fetch(`/api/painel/clientes/${id}/marca`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ logoData }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || "Erro ao salvar logo");
      setBrandLogo(logoData);
    } catch (error) {
      setBrandError(
        error instanceof Error ? error.message : "Erro ao salvar logo",
      );
    } finally {
      setBrandLoading(false);
    }
  };

  const removeBrandLogo = async () => {
    setBrandLoading(true);
    setBrandError(null);
    try {
      const res = await fetch(`/api/painel/clientes/${id}/marca`, {
        method: "DELETE",
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || "Erro ao remover logo");
      setBrandLogo(null);
    } catch (error) {
      setBrandError(
        error instanceof Error ? error.message : "Erro ao remover logo",
      );
    } finally {
      setBrandLoading(false);
    }
  };

  const blockDateLabel = (iso: string) =>
    new Date(iso).toLocaleDateString("pt-BR");

  if (loading) {
    return <div className="p-8 text-sm text-navy-100/40">Carregando...</div>;
  }

  if (notFound || !client) {
    return (
      <PanelPage>
        <Link
          href="/dashboard/clientes"
          className="mb-4 inline-flex items-center gap-2 text-sm text-navy-100/60 hover:text-white"
        >
          <ArrowLeft className="h-4 w-4" />
          Voltar
        </Link>
        <p className="text-navy-100/50">Cliente não encontrado.</p>
      </PanelPage>
    );
  }

  const waLink = client.whatsapp
    ? `https://wa.me/${client.whatsapp.replace(/\D/g, "")}`
    : undefined;
  const igLink = client.instagram
    ? `https://instagram.com/${client.instagram.replace(/^@/, "")}`
    : undefined;
  const fbLink = client.facebook
    ? client.facebook.startsWith("http")
      ? client.facebook
      : `https://facebook.com/${client.facebook.replace(/^@/, "")}`
    : undefined;
  // Redes novas nunca ganham URL inventada a partir de nome/handle. O link
  // só fica clicável quando a URL foi realmente fornecida.
  const liLink = /^https?:\/\//i.test(client.linkedin ?? "")
    ? client.linkedin!
    : undefined;
  const googleBusinessLink = /^https?:\/\//i.test(
    client.googleBusinessProfile ?? "",
  )
    ? client.googleBusinessProfile!
    : undefined;
  const siteLink = client.website
    ? client.website.startsWith("http")
      ? client.website
      : `https://${client.website}`
    : undefined;
  const caseImageUrl = client.caseImagePath
    ? `/api/public/clientes/${client.id}/case-imagem`
    : null;
  const fullAddress = client.streetName
    ? [
        `${client.streetName}, ${client.streetNumber ?? "s/n"}`,
        client.complement,
        client.neighborhood,
        client.city && client.state
          ? `${client.city}/${client.state}`
          : (client.city ?? client.state),
        client.zipCode ? `CEP ${client.zipCode}` : null,
      ]
        .filter(Boolean)
        .join(" — ")
    : null;

  return (
    <PanelPage>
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

      {(showCalendario || showCrm) && (
        <div className="mb-6 flex flex-wrap gap-2 border-b border-white/10">
          <button
            type="button"
            onClick={() => goToTab("dados")}
            className={`border-b-2 px-4 py-2 text-sm font-medium transition-colors ${
              tab === "dados"
                ? "border-cyan-400 text-white"
                : "border-transparent text-navy-100/50 hover:text-white"
            }`}
          >
            Dados
          </button>
          {showCrm && (
            <button
              type="button"
              onClick={() => goToTab("comercial")}
              className={`border-b-2 px-4 py-2 text-sm font-medium transition-colors ${
                tab === "comercial"
                  ? "border-cyan-400 text-white"
                  : "border-transparent text-navy-100/50 hover:text-white"
              }`}
            >
              Comercial
            </button>
          )}
          {showCrm && (
            <button
              type="button"
              onClick={() => goToTab("tarefas")}
              className={`border-b-2 px-4 py-2 text-sm font-medium transition-colors ${
                tab === "tarefas"
                  ? "border-cyan-400 text-white"
                  : "border-transparent text-navy-100/50 hover:text-white"
              }`}
            >
              Tarefas
            </button>
          )}
          {showCrm && (
            <button
              type="button"
              onClick={() => goToTab("reunioes")}
              className={`border-b-2 px-4 py-2 text-sm font-medium transition-colors ${
                tab === "reunioes"
                  ? "border-cyan-400 text-white"
                  : "border-transparent text-navy-100/50 hover:text-white"
              }`}
            >
              Reuniões
            </button>
          )}
          {showCalendario && (
            <button
              type="button"
              onClick={() => goToTab("calendario")}
              className={`border-b-2 px-4 py-2 text-sm font-medium transition-colors ${
                tab === "calendario"
                  ? "border-cyan-400 text-white"
                  : "border-transparent text-navy-100/50 hover:text-white"
              }`}
            >
              Calendário Editorial
            </button>
          )}
          {showCalendario && (
            <button
              type="button"
              onClick={() => goToTab("publicacoes")}
              className={`border-b-2 px-4 py-2 text-sm font-medium transition-colors ${
                tab === "publicacoes"
                  ? "border-cyan-400 text-white"
                  : "border-transparent text-navy-100/50 hover:text-white"
              }`}
            >
              Publicações
            </button>
          )}
          {showCalendario && (
            <button
              type="button"
              onClick={() => goToTab("integracoes")}
              className={`border-b-2 px-4 py-2 text-sm font-medium transition-colors ${
                tab === "integracoes"
                  ? "border-cyan-400 text-white"
                  : "border-transparent text-navy-100/50 hover:text-white"
              }`}
            >
              Integrações
            </button>
          )}
        </div>
      )}

      {/* PR13: Comercial/Tarefas/Reuniões ficam montadas (hidden via CSS)
          independente de qual outra tab (inclusive "Dados") está ativa —
          nunca refazem a request de overview/lista ao alternar de volta. */}
      {showCrm && openedTabs.has("comercial") && (
        <div className={tab === "comercial" ? "" : "hidden"}>
          <ClientComercialTab clientId={client.id} />
        </div>
      )}
      {showCrm && openedTabs.has("tarefas") && (
        <div className={tab === "tarefas" ? "" : "hidden"}>
          <ClientTarefasTab clientId={client.id} />
        </div>
      )}
      {showCrm && openedTabs.has("reunioes") && (
        <div className={tab === "reunioes" ? "" : "hidden"}>
          <ClientReunioesTab clientId={client.id} />
        </div>
      )}

      {tab === "calendario" && showCalendario ? (
        <CalendarioEditorialTab
          clientId={client.id}
          clientName={client.companyName}
          clientProfile={{
            segment: client.segment,
            city: client.city,
            state: client.state,
          }}
        />
      ) : tab === "publicacoes" && showCalendario ? (
        <PublicacoesTab clientId={client.id} />
      ) : tab === "integracoes" && showCalendario ? (
        <IntegracoesTab clientId={client.id} />
      ) : tab === "dados" ? (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
          {/* Contato */}
          <div className="rounded-xl border border-white/10 bg-white/5 p-6">
            <h2 className="mb-2 text-sm font-semibold text-white">Contato</h2>
            <Field
              icon={Phone}
              label="WhatsApp"
              value={client.whatsapp}
              href={waLink}
              copyValue={client.whatsapp}
            />
            <Field
              icon={PhoneCall}
              label="Telefone"
              value={client.phone}
              copyValue={client.phone}
            />
            <Field
              icon={Mail}
              label="E-mail"
              value={client.email}
              href={client.email ? `mailto:${client.email}` : undefined}
              copyValue={client.email}
            />
            <Field
              icon={Globe}
              label="Site"
              value={client.website}
              href={siteLink}
              copyValue={client.website}
            />
            <Field
              icon={Instagram}
              label="Instagram"
              value={client.instagram}
              href={igLink}
              copyValue={client.instagram}
            />
            <Field
              icon={Facebook}
              label="Facebook"
              value={client.facebook}
              href={fbLink}
              copyValue={client.facebook}
            />
            <Field
              icon={Linkedin}
              label="LinkedIn"
              value={client.linkedin}
              href={liLink}
              copyValue={client.linkedin}
            />
            <Field
              icon={MapPinned}
              label="Perfil da Empresa no Google"
              value={client.googleBusinessProfile}
              href={googleBusinessLink}
              copyValue={client.googleBusinessProfile}
            />
            {client.contactName && (
              <Field
                label="Pessoa de contato"
                value={client.contactName}
                copyValue={client.contactName}
              />
            )}
          </div>

          {/* Documento & Endereço */}
          {(client.personType || client.cpfCnpj || fullAddress) && (
            <div className="rounded-xl border border-white/10 bg-white/5 p-6">
              <h2 className="mb-2 text-sm font-semibold text-white">
                Documento &amp; Endereço
              </h2>
              {client.personType && (
                <Field
                  icon={IdCard}
                  label="Tipo de pessoa"
                  value={CLIENT_PERSON_TYPE_LABELS[client.personType]}
                />
              )}
              <Field
                icon={IdCard}
                label={client.personType === "PJ" ? "CNPJ" : "CPF"}
                value={client.cpfCnpj}
                copyValue={client.cpfCnpj}
              />
              <Field
                icon={MapPin}
                label="Endereço"
                value={fullAddress}
                copyValue={fullAddress}
              />
            </div>
          )}

          <div className="rounded-xl border border-white/10 bg-white/5 p-6 lg:col-span-2">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div>
                <h2 className="text-sm font-semibold text-white">
                  Identidade visual do cliente
                </h2>
                <p className="mt-1 text-xs text-navy-100/50">
                  Logo parceiro em propostas e comunicações vinculadas. PNG, JPG
                  ou WebP, até 256 KB. SVG não é aceito.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-white/10 px-3 py-2 text-xs font-medium text-navy-100/80 hover:bg-white/5 hover:text-white">
                  <Upload className="h-3.5 w-3.5" />
                  {brandLogo ? "Trocar logo" : "Enviar logo"}
                  <input
                    type="file"
                    className="hidden"
                    accept="image/png,image/jpeg,image/webp"
                    disabled={brandLoading}
                    onChange={(event) => {
                      const file = event.target.files?.[0];
                      if (file) void uploadBrandLogo(file);
                      event.currentTarget.value = "";
                    }}
                  />
                </label>
                {brandLogo && (
                  <button
                    type="button"
                    onClick={() => void removeBrandLogo()}
                    disabled={brandLoading}
                    className="rounded-lg border border-red-500/30 px-3 py-2 text-xs font-medium text-red-300 hover:bg-red-500/10 disabled:opacity-50"
                  >
                    Remover
                  </button>
                )}
              </div>
            </div>
            <div className="mt-4 flex min-h-24 items-center justify-center rounded-lg border border-dashed border-white/10 bg-white p-4">
              {brandLoading ? (
                <span className="text-xs text-slate-500">Carregando…</span>
              ) : brandLogo ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={brandLogo}
                  alt={`Logo de ${client.companyName}`}
                  className="max-h-20 max-w-full object-contain"
                />
              ) : (
                <span className="text-xs text-slate-500">
                  Sem logo parceiro. A comunicação usa somente a marca do Space.
                </span>
              )}
            </div>
            {brandError && (
              <p className="mt-2 text-xs text-red-400">{brandError}</p>
            )}
          </div>

          {/* Case comercial (proposta) */}
          {client.strategic && (
            <div className="rounded-xl border border-white/10 bg-white/5 p-6 lg:col-span-2">
              <div className="mb-3 flex items-center justify-between">
                <h2 className="text-sm font-semibold text-white">
                  Foto do case (exibida nas propostas)
                </h2>
                {caseImageUrl && (
                  <button
                    type="button"
                    onClick={removeCaseImage}
                    disabled={uploadingImage}
                    className="inline-flex items-center gap-1.5 text-xs font-medium text-red-300 transition-colors hover:text-red-200 disabled:opacity-50"
                  >
                    <X className="h-3.5 w-3.5" />
                    Remover
                  </button>
                )}
              </div>
              {caseImageUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={caseImageUrl}
                  loading="lazy"
                  decoding="async"
                  alt={`Case ${client.companyName}`}
                  className="mb-3 h-40 w-full rounded-lg object-cover"
                />
              ) : (
                <div className="mb-3 flex h-24 w-full items-center justify-center gap-2 rounded-lg border border-dashed border-white/15 text-xs text-navy-100/40">
                  <ImageIcon className="h-4 w-4" />
                  Nenhuma imagem enviada
                </div>
              )}
              <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-white/10 px-3 py-2 text-sm font-medium text-navy-100/80 transition-colors hover:bg-white/5 hover:text-white">
                <Upload className="h-4 w-4" />
                {uploadingImage
                  ? "Enviando..."
                  : caseImageUrl
                    ? "Substituir imagem"
                    : "Enviar imagem"}
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  disabled={uploadingImage}
                  className="hidden"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (file) uploadCaseImage(file);
                    e.target.value = "";
                  }}
                />
              </label>
              {imageError && (
                <p className="mt-2 text-xs text-red-400">{imageError}</p>
              )}
              <p className="mt-2 text-xs text-navy-100/40">
                JPG, PNG ou WEBP, até 5MB.
              </p>
            </div>
          )}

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
      ) : null}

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
    </PanelPage>
  );
}
