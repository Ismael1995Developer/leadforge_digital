"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Check,
  Info,
  Loader2,
  Lock,
  Mail,
  RotateCcw,
  Save,
} from "lucide-react";
import {
  EMAIL_DELIVERY_POLICY_LABELS,
  EMAIL_EVENTS,
  getEventSenderProfileLabel,
  isCcDispatchSupported,
  listEmailEventsByGroup,
  resolveDeliveryPolicy,
  type EmailEventKey,
} from "@backend/lib/email/events";
import type { SpaceConfig } from "@backend/lib/spaces/config";
import { EmailCopyRecipientsSettings } from "./EmailCopyRecipientsSettings";
import { FunctionalPrimaryRecipientsSettings } from "./FunctionalPrimaryRecipientsSettings";
import { EmailDeliveryQueuePanel } from "./EmailDeliveryQueuePanel";

const inputCls =
  "w-full rounded-lg border border-white/10 bg-navy-950/60 px-3 py-2 text-sm text-white placeholder:text-navy-100/30 focus:border-orange-400/60 focus:outline-none focus:ring-1 focus:ring-orange-400/40 disabled:opacity-50";
const labelCls = "mb-1 block text-xs font-medium text-navy-100/60";

interface EventConfigDto {
  eventKey: EmailEventKey;
  space: string;
  status: "AVAILABLE" | "RESERVED";
  label: string;
  toRole: string;
  ccEmails: string[];
  configured: boolean;
}

interface PreviewDto {
  subject: string;
  html: string;
  ccEmails: string[];
  configured: boolean;
  toDescription: string;
  replyToDescription: string | null;
  senderProfileLabel?: string;
  templateSourceLabel?: string;
  sanitizationStripped?: boolean;
  note: string;
}

interface TemplateVariableDefDto {
  key: string;
  type: string;
  label: string;
}

interface TemplateOverrideDto {
  eventKey: EmailEventKey;
  space: string;
  subjectTemplate: string | null;
  bodyTemplate: string | null;
  active: boolean;
  configured: boolean;
  source: "SYSTEM" | "SPACE_OVERRIDE";
  sourceLabel: string;
  allowedVariables: string[];
  variableDefs: TemplateVariableDefDto[];
  sanitizationStripped?: boolean;
}

const TEMPLATE_STARTER_SUBJECT =
  "Novo chamado {{ticket.protocol}} ({{ticket.priority}}) — {{brand.name}}";
const TEMPLATE_STARTER_BODY = `<p>Novo chamado para triar: <strong>{{ticket.protocol}}</strong></p>
<p><strong>Assunto:</strong> {{ticket.subject}}</p>
<p><strong>Solicitante:</strong> {{ticket.requesterName}} ({{ticket.requesterEmail}})</p>
<p>{{ticket.description}}</p>
<p><a href="{{panelUrl}}">Abrir a triagem no painel</a></p>
<p>{{brand.name}}</p>`;

function basicEmailOk(value: string): boolean {
  const v = value.trim();
  if (!v) return true;
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v) && !/[\r\n]/.test(v);
}

function supportsTemplateOverride(key: EmailEventKey): boolean {
  return key === "ticket.opened";
}

/**
 * Configurações → E-mails — destinatários de cópia + config por evento.
 *
 * Lista do registry (client) + config/preview via API (servidor = autoridade).
 */
export function EmailsSettings({ space }: { space: SpaceConfig }) {
  const spaceName = space.name;
  const groups = useMemo(() => listEmailEventsByGroup(), []);
  const firstAvailable = useMemo(() => {
    for (const g of groups) {
      const hit = g.events.find((e) => e.meta.status === "AVAILABLE");
      if (hit) return hit.key;
    }
    return groups[0]?.events[0]?.key ?? ("ticket.opened" as EmailEventKey);
  }, [groups]);

  const [selected, setSelected] = useState<EmailEventKey>(firstAvailable);
  const [loading, setLoading] = useState(true);
  const [config, setConfig] = useState<EventConfigDto | null>(null);
  const [cc1, setCc1] = useState("");
  const [cc2, setCc2] = useState("");
  const [saving, setSaving] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const [ok, setOk] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [preview, setPreview] = useState<PreviewDto | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);

  const [tpl, setTpl] = useState<TemplateOverrideDto | null>(null);
  const [subjectTpl, setSubjectTpl] = useState("");
  const [bodyTpl, setBodyTpl] = useState("");
  const [tplSaving, setTplSaving] = useState(false);
  const [tplRestoring, setTplRestoring] = useState(false);
  const [tplOk, setTplOk] = useState<string | null>(null);
  const [tplError, setTplError] = useState<string | null>(null);
  const [tplStripWarn, setTplStripWarn] = useState(false);

  const meta = EMAIL_EVENTS[selected];
  const available = meta.status === "AVAILABLE";
  const ccEditable = available && isCcDispatchSupported(selected);
  const editable = ccEditable;
  const templateEditable = supportsTemplateOverride(selected);

  const loadConfig = useCallback(async (key: EmailEventKey) => {
    setLoading(true);
    setError(null);
    setOk(null);
    setPreview(null);
    setPreviewError(null);
    try {
      const res = await fetch(
        `/api/painel/configuracoes/email/eventos/${encodeURIComponent(key)}`,
      );
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(
          json.error || "Não foi possível carregar a configuração.",
        );
      }
      setConfig(json as EventConfigDto);
      setCc1(json.ccEmails?.[0] ?? "");
      setCc2(json.ccEmails?.[1] ?? "");
    } catch (e) {
      setConfig(null);
      setError(e instanceof Error ? e.message : "Erro ao carregar.");
    } finally {
      setLoading(false);
    }
  }, []);

  const loadTemplate = useCallback(async (key: EmailEventKey) => {
    if (!supportsTemplateOverride(key)) {
      setTpl(null);
      setSubjectTpl("");
      setBodyTpl("");
      setTplStripWarn(false);
      return;
    }
    setTplError(null);
    try {
      const res = await fetch(
        `/api/painel/configuracoes/email/eventos/${encodeURIComponent(key)}/template`,
      );
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(json.error || "Não foi possível carregar o template.");
      }
      const dto = json as TemplateOverrideDto;
      setTpl(dto);
      setSubjectTpl(dto.subjectTemplate ?? TEMPLATE_STARTER_SUBJECT);
      setBodyTpl(dto.bodyTemplate ?? TEMPLATE_STARTER_BODY);
      setTplStripWarn(false);
    } catch (e) {
      setTpl(null);
      setTplError(
        e instanceof Error ? e.message : "Erro ao carregar template.",
      );
    }
  }, []);

  const loadPreview = useCallback(
    async (
      key: EmailEventKey,
      draft?: { subjectTemplate: string; bodyTemplate: string },
    ) => {
      if (!EMAIL_EVENTS[key].previewSupported) return;
      setPreviewLoading(true);
      setPreviewError(null);
      try {
        const url = `/api/painel/configuracoes/email/eventos/${encodeURIComponent(key)}/preview`;
        const res = draft
          ? await fetch(url, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify(draft),
            })
          : await fetch(url);
        const json = await res.json().catch(() => ({}));
        if (!res.ok) {
          throw new Error(json.error || "Não foi possível gerar o preview.");
        }
        setPreview(json as PreviewDto);
        if (json.sanitizationStripped) setTplStripWarn(true);
      } catch (e) {
        setPreview(null);
        setPreviewError(
          e instanceof Error ? e.message : "Erro ao gerar preview.",
        );
      } finally {
        setPreviewLoading(false);
      }
    },
    [],
  );

  useEffect(() => {
    void loadConfig(selected);
    void loadTemplate(selected);
  }, [selected, loadConfig, loadTemplate]);

  useEffect(() => {
    if (loading || !EMAIL_EVENTS[selected].previewSupported) return;
    void loadPreview(selected);
  }, [selected, loading, loadPreview]);

  const ccPayload = (): string[] => {
    const out: string[] = [];
    const a = cc1.trim();
    const b = cc2.trim();
    if (a) out.push(a);
    if (b) out.push(b);
    return out;
  };

  const uxInvalid =
    !basicEmailOk(cc1) ||
    !basicEmailOk(cc2) ||
    Boolean(
      cc1.trim() &&
        cc2.trim() &&
        cc1.trim().toLowerCase() === cc2.trim().toLowerCase(),
    );

  const save = async () => {
    if (!editable || uxInvalid) return;
    setSaving(true);
    setError(null);
    setOk(null);
    try {
      const res = await fetch(
        `/api/painel/configuracoes/email/eventos/${encodeURIComponent(selected)}`,
        {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ ccEmails: ccPayload() }),
        },
      );
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(json.error || "Não foi possível salvar.");
      }
      setConfig(json as EventConfigDto);
      setCc1(json.ccEmails?.[0] ?? "");
      setCc2(json.ccEmails?.[1] ?? "");
      setOk("Personalizado para este Space");
      setTimeout(() => setOk(null), 3000);
      if (EMAIL_EVENTS[selected].previewSupported) {
        void loadPreview(selected);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Erro ao salvar.");
    } finally {
      setSaving(false);
    }
  };

  const restore = async () => {
    if (!editable) return;
    if (
      !window.confirm(
        "Restaurar o padrão deste Space? Os CCs personalizados serão removidos.",
      )
    ) {
      return;
    }
    setRestoring(true);
    setError(null);
    setOk(null);
    try {
      const res = await fetch(
        `/api/painel/configuracoes/email/eventos/${encodeURIComponent(selected)}`,
        {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ restoreDefault: true }),
        },
      );
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(json.error || "Não foi possível restaurar.");
      }
      setConfig(json as EventConfigDto);
      setCc1("");
      setCc2("");
      setOk("Usando padrão do sistema");
      setTimeout(() => setOk(null), 3000);
      if (EMAIL_EVENTS[selected].previewSupported) {
        void loadPreview(selected);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Erro ao restaurar.");
    } finally {
      setRestoring(false);
    }
  };

  const saveTemplate = async () => {
    if (!templateEditable) return;
    setTplSaving(true);
    setTplError(null);
    setTplOk(null);
    try {
      const res = await fetch(
        `/api/painel/configuracoes/email/eventos/${encodeURIComponent(selected)}/template`,
        {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            subjectTemplate: subjectTpl,
            bodyTemplate: bodyTpl,
          }),
        },
      );
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(json.error || "Não foi possível salvar o template.");
      }
      const dto = json as TemplateOverrideDto;
      setTpl(dto);
      setSubjectTpl(dto.subjectTemplate ?? subjectTpl);
      setBodyTpl(dto.bodyTemplate ?? bodyTpl);
      setTplStripWarn(Boolean(dto.sanitizationStripped));
      setTplOk(
        dto.sanitizationStripped
          ? "Salvo — elementos inseguros foram removidos"
          : "Template personalizado salvo",
      );
      setTimeout(() => setTplOk(null), 4000);
      void loadPreview(selected);
    } catch (e) {
      setTplError(e instanceof Error ? e.message : "Erro ao salvar template.");
    } finally {
      setTplSaving(false);
    }
  };

  const restoreTemplate = async () => {
    if (!templateEditable) return;
    if (
      !window.confirm(
        "Restaurar o template padrão do sistema? O personalizado deste Space será removido.",
      )
    ) {
      return;
    }
    setTplRestoring(true);
    setTplError(null);
    setTplOk(null);
    try {
      const res = await fetch(
        `/api/painel/configuracoes/email/eventos/${encodeURIComponent(selected)}/template`,
        {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ restoreDefault: true }),
        },
      );
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(json.error || "Não foi possível restaurar o template.");
      }
      const dto = json as TemplateOverrideDto;
      setTpl(dto);
      setSubjectTpl(TEMPLATE_STARTER_SUBJECT);
      setBodyTpl(TEMPLATE_STARTER_BODY);
      setTplStripWarn(false);
      setTplOk("Usando padrão do sistema (CODE_RENDERER)");
      setTimeout(() => setTplOk(null), 3000);
      void loadPreview(selected);
    } catch (e) {
      setTplError(
        e instanceof Error ? e.message : "Erro ao restaurar template.",
      );
    } finally {
      setTplRestoring(false);
    }
  };

  const previewDraft = () => {
    if (!templateEditable) {
      void loadPreview(selected);
      return;
    }
    void loadPreview(selected, {
      subjectTemplate: subjectTpl,
      bodyTemplate: bodyTpl,
    });
  };

  return (
    <div className="space-y-4">
      <EmailDeliveryQueuePanel />

      <FunctionalPrimaryRecipientsSettings
        clientScope={space.clientScope}
        spaceName={spaceName}
      />

      <EmailCopyRecipientsSettings
        clientScope={space.clientScope}
        spaceName={spaceName}
      />

      <div className="rounded-2xl border border-white/10 bg-white/5 px-4 py-3">
        <p className="text-xs text-navy-100/50">Space ativo</p>
        <p className="text-sm font-semibold text-white">{spaceName}</p>
        <p className="mt-1 text-xs text-navy-100/40">
          Abaixo: configuração por evento (CC legado continua como fallback
          quando não há destinatário na matriz acima). Destinatário principal
          segue a regra de negócio de cada evento (billing pode usar FINANCE
          funcional ?? e-mail do cadastro).
        </p>
      </div>

      <div className="flex flex-col gap-4 lg:flex-row lg:items-start">
        {/* Lista */}
        <nav
          aria-label="Eventos de e-mail"
          className="w-full shrink-0 space-y-4 lg:w-72"
        >
          {groups.map(({ group, events }) => (
            <div key={group}>
              <h3 className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-navy-100/40">
                {group}
              </h3>
              <ul className="space-y-1">
                {events.map(({ key, meta: m }) => {
                  const active = key === selected;
                  return (
                    <li key={key}>
                      <button
                        type="button"
                        onClick={() => setSelected(key)}
                        className={`flex w-full items-start gap-2 rounded-xl border px-3 py-2.5 text-left transition-colors ${
                          active
                            ? "border-orange-400/40 bg-orange-400/10"
                            : "border-white/10 bg-white/5 hover:bg-white/10"
                        }`}
                      >
                        <Mail
                          className={`mt-0.5 h-3.5 w-3.5 shrink-0 ${
                            active ? "text-orange-300" : "text-navy-100/40"
                          }`}
                          aria-hidden
                        />
                        <span className="min-w-0 flex-1">
                          <span className="block text-xs font-medium text-white">
                            {m.label}
                          </span>
                          <span
                            className={`mt-0.5 inline-block rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                              m.status === "AVAILABLE"
                                ? "bg-emerald-400/15 text-emerald-300"
                                : "bg-navy-100/10 text-navy-100/50"
                            }`}
                          >
                            {m.status === "AVAILABLE"
                              ? "CONFIGURÁVEL"
                              : "RESERVADO"}
                          </span>
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
        </nav>

        {/* Detalhe */}
        <section className="min-w-0 flex-1 rounded-2xl border border-white/10 bg-white/5 p-5">
          {loading ? (
            <p className="flex items-center gap-2 text-sm text-navy-100/40">
              <Loader2 className="h-4 w-4 animate-spin" /> Carregando...
            </p>
          ) : (
            <div className="space-y-5">
              <div>
                <h2 className="text-base font-semibold text-white">
                  {meta.label}
                </h2>
                <p className="mt-1 text-sm text-navy-100/60">
                  {meta.description}
                </p>
                <dl className="mt-3 grid gap-2 text-xs sm:grid-cols-2">
                  <div>
                    <dt className="text-navy-100/40">Módulo</dt>
                    <dd className="text-navy-100/80">{meta.group}</dd>
                  </div>
                  <div>
                    <dt className="text-navy-100/40">Estado</dt>
                    <dd className="text-navy-100/80">
                      {config?.configured
                        ? "Personalizado para este Space"
                        : "Usando padrão do sistema"}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-navy-100/40">Remetente previsto</dt>
                    <dd className="text-navy-100/80">
                      {getEventSenderProfileLabel(selected)}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-navy-100/40">Horário comercial</dt>
                    <dd className="text-navy-100/80">
                      {
                        EMAIL_DELIVERY_POLICY_LABELS[
                          resolveDeliveryPolicy(selected)
                        ]
                      }
                    </dd>
                  </div>
                  <div>
                    <dt className="text-navy-100/40">Cópia (CC)</dt>
                    <dd className="text-navy-100/80">
                      {meta.ccClass === "SAFE_CC"
                        ? "Permitido"
                        : "Não permitido"}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-navy-100/40">Escopo do Space</dt>
                    <dd className="text-navy-100/80">{space.clientScope}</dd>
                  </div>
                </dl>
              </div>

              {!available && (
                <div className="flex items-start gap-2 rounded-lg border border-white/10 bg-navy-950/40 p-3 text-xs text-navy-100/60">
                  <Lock className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
                  <span>
                    {meta.reservedNote ??
                      "Este evento ainda não aceita configuração de CC."}{" "}
                    Não envia e-mail automático nesta etapa.
                  </span>
                </div>
              )}
              {available && !ccEditable && (
                <div className="flex items-start gap-2 rounded-lg border border-amber-400/20 bg-amber-400/5 p-3 text-xs text-amber-100/80">
                  <Lock className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
                  <span>
                    {meta.ccBlockedNote ??
                      "CC bloqueado: o conteúdo deste e-mail é exclusivo do destinatário principal."}
                  </span>
                </div>
              )}

              <div className="space-y-3">
                <div>
                  <p className={labelCls}>Destinatário principal</p>
                  <p className="rounded-lg border border-white/10 bg-navy-950/40 px-3 py-2 text-sm text-navy-100/70">
                    {meta.toDescription}
                  </p>
                  <p className="mt-1 text-[11px] text-navy-100/40">
                    Somente informativo — não é editável aqui.
                  </p>
                </div>
                {meta.replyToDescription && (
                  <div>
                    <p className={labelCls}>Reply-To</p>
                    <p className="rounded-lg border border-white/10 bg-navy-950/40 px-3 py-2 text-sm text-navy-100/70">
                      {meta.replyToDescription}
                    </p>
                  </div>
                )}

                <div>
                  <label className={labelCls} htmlFor="email-cc-1">
                    CC 1
                  </label>
                  <input
                    id="email-cc-1"
                    type="email"
                    autoComplete="off"
                    disabled={!editable}
                    placeholder="gestor@empresa.com.br"
                    className={inputCls}
                    value={cc1}
                    onChange={(e) => setCc1(e.target.value)}
                  />
                </div>
                <div>
                  <label className={labelCls} htmlFor="email-cc-2">
                    CC 2
                  </label>
                  <input
                    id="email-cc-2"
                    type="email"
                    autoComplete="off"
                    disabled={!editable}
                    placeholder="ti@empresa.com.br"
                    className={inputCls}
                    value={cc2}
                    onChange={(e) => setCc2(e.target.value)}
                  />
                </div>
                {uxInvalid && editable && (
                  <p className="text-xs text-amber-300">
                    Informe e-mails válidos e diferentes nos dois CCs.
                  </p>
                )}
              </div>

              {error && (
                <p role="alert" className="text-xs text-red-400">
                  {error}
                </p>
              )}
              {ok && (
                <p
                  role="status"
                  className="inline-flex items-center gap-1.5 text-xs text-emerald-300"
                >
                  <Check className="h-3.5 w-3.5" /> {ok}
                </p>
              )}

              {editable && (
                <div className="flex flex-wrap items-center gap-3 pt-1">
                  <button
                    type="button"
                    onClick={save}
                    disabled={saving || restoring || uxInvalid}
                    className="inline-flex items-center gap-2 rounded-lg bg-gradient-to-r from-orange-500 to-orange-400 px-4 py-2 text-sm font-semibold text-white shadow-lg transition-transform hover:scale-[1.03] disabled:opacity-50 disabled:hover:scale-100"
                  >
                    {saving ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <Save className="h-4 w-4" />
                    )}
                    {saving ? "Salvando..." : "Salvar configuração"}
                  </button>
                  <button
                    type="button"
                    onClick={restore}
                    disabled={saving || restoring || !config?.configured}
                    className="inline-flex items-center gap-2 rounded-lg border border-white/15 px-3 py-2 text-sm text-navy-100/80 hover:bg-white/5 disabled:opacity-40"
                  >
                    {restoring ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <RotateCcw className="h-4 w-4" />
                    )}
                    Restaurar padrão
                  </button>
                </div>
              )}

              {templateEditable && (
                <div className="space-y-3 border-t border-white/10 pt-5">
                  <div>
                    <h3 className="text-sm font-semibold text-white">
                      Template do e-mail
                    </h3>
                    <p className="mt-1 text-[11px] text-navy-100/45">
                      Fonte:{" "}
                      <span className="text-navy-100/80">
                        {tpl?.sourceLabel ?? "Padrão do sistema"}
                      </span>
                      . O conteúdo é um fragmento — header e branding ficam no
                      sistema. Uso em envios reais ainda controlado por feature
                      flag (padrão: desligado).
                    </p>
                  </div>
                  <div>
                    <label className={labelCls} htmlFor="email-tpl-subject">
                      Assunto
                    </label>
                    <input
                      id="email-tpl-subject"
                      type="text"
                      autoComplete="off"
                      className={inputCls}
                      value={subjectTpl}
                      onChange={(e) => setSubjectTpl(e.target.value)}
                      maxLength={200}
                    />
                  </div>
                  <div>
                    <label className={labelCls} htmlFor="email-tpl-body">
                      Conteúdo (fragmento HTML seguro)
                    </label>
                    <textarea
                      id="email-tpl-body"
                      rows={10}
                      spellCheck={false}
                      className={`${inputCls} font-mono text-xs leading-relaxed`}
                      value={bodyTpl}
                      onChange={(e) => setBodyTpl(e.target.value)}
                      placeholder="<p>Texto com {{ticket.protocol}}</p>"
                    />
                    <p className="mt-1 text-[11px] text-navy-100/40">
                      Não envie documento HTML completo — só o miolo do e-mail.
                    </p>
                  </div>
                  {(tpl?.variableDefs?.length ?? 0) > 0 && (
                    <div>
                      <p className={labelCls}>Variáveis disponíveis</p>
                      <ul className="flex flex-wrap gap-1.5">
                        {tpl!.variableDefs.map((v) => (
                          <li
                            key={v.key}
                            className="rounded border border-white/10 bg-navy-950/50 px-2 py-0.5 font-mono text-[10px] text-navy-100/70"
                            title={`${v.label} (${v.type})`}
                          >
                            {`{{${v.key}}}`}
                            <span className="ml-1 text-navy-100/35">
                              {v.type}
                            </span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                  {tplStripWarn && (
                    <p
                      role="status"
                      className="rounded-lg border border-amber-400/25 bg-amber-400/10 px-3 py-2 text-xs text-amber-100/90"
                    >
                      Elementos inseguros foram removidos pela sanitização
                      (script, iframe, handlers, etc.).
                    </p>
                  )}
                  {tplError && (
                    <p role="alert" className="text-xs text-red-400">
                      {tplError}
                    </p>
                  )}
                  {tplOk && (
                    <p
                      role="status"
                      className="inline-flex items-center gap-1.5 text-xs text-emerald-300"
                    >
                      <Check className="h-3.5 w-3.5" /> {tplOk}
                    </p>
                  )}
                  <div className="flex flex-wrap items-center gap-3">
                    <button
                      type="button"
                      onClick={() => void saveTemplate()}
                      disabled={tplSaving || tplRestoring}
                      className="inline-flex items-center gap-2 rounded-lg bg-gradient-to-r from-orange-500 to-orange-400 px-4 py-2 text-sm font-semibold text-white shadow-lg transition-transform hover:scale-[1.03] disabled:opacity-50 disabled:hover:scale-100"
                    >
                      {tplSaving ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <Save className="h-4 w-4" />
                      )}
                      {tplSaving ? "Salvando..." : "Salvar template"}
                    </button>
                    <button
                      type="button"
                      onClick={() => void restoreTemplate()}
                      disabled={tplSaving || tplRestoring || !tpl?.configured}
                      className="inline-flex items-center gap-2 rounded-lg border border-white/15 px-3 py-2 text-sm text-navy-100/80 hover:bg-white/5 disabled:opacity-40"
                    >
                      {tplRestoring ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <RotateCcw className="h-4 w-4" />
                      )}
                      Restaurar template padrão
                    </button>
                  </div>
                </div>
              )}

              {meta.previewSupported && (
                <div className="space-y-3 border-t border-white/10 pt-5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-sm font-semibold text-white">
                      Preview
                    </h3>
                    <button
                      type="button"
                      onClick={previewDraft}
                      disabled={previewLoading}
                      className="inline-flex items-center gap-2 rounded-lg border border-white/15 px-3 py-1.5 text-xs text-navy-100/80 hover:bg-white/5 disabled:opacity-50"
                    >
                      {previewLoading ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : null}
                      {previewLoading ? "Gerando..." : "Atualizar preview"}
                    </button>
                  </div>
                  <p className="flex items-start gap-2 text-[11px] text-navy-100/45">
                    <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
                    Dados fictícios. Nenhum e-mail é enviado.
                  </p>
                  {preview?.sanitizationStripped && (
                    <p className="rounded-lg border border-amber-400/25 bg-amber-400/10 px-3 py-2 text-xs text-amber-100/90">
                      O preview removeu elementos inseguros do HTML.
                    </p>
                  )}
                  {previewError && (
                    <p className="text-xs text-red-400">{previewError}</p>
                  )}
                  {preview && (
                    <div className="space-y-2 overflow-hidden rounded-xl border border-white/10 bg-navy-950/50">
                      <div className="space-y-1 border-b border-white/10 px-3 py-2 text-xs">
                        <p>
                          <span className="text-navy-100/40">Assunto: </span>
                          <span className="text-white">{preview.subject}</span>
                        </p>
                        <p>
                          <span className="text-navy-100/40">Remetente: </span>
                          <span className="text-navy-100/80">
                            {preview.senderProfileLabel ??
                              getEventSenderProfileLabel(selected)}
                          </span>
                        </p>
                        <p>
                          <span className="text-navy-100/40">
                            Fonte do template:{" "}
                          </span>
                          <span className="text-navy-100/80">
                            {preview.templateSourceLabel ?? "Padrão do sistema"}
                          </span>
                        </p>
                        <p>
                          <span className="text-navy-100/40">Para: </span>
                          <span className="text-navy-100/80">
                            {preview.toDescription}
                          </span>
                        </p>
                        {preview.replyToDescription && (
                          <p>
                            <span className="text-navy-100/40">Reply-To: </span>
                            <span className="text-navy-100/80">
                              {preview.replyToDescription}
                            </span>
                          </p>
                        )}
                        <p>
                          <span className="text-navy-100/40">CC: </span>
                          <span className="text-navy-100/80">
                            {preview.ccEmails.length
                              ? preview.ccEmails.join(", ")
                              : "nenhum"}
                          </span>
                        </p>
                        <p className="text-navy-100/40">{preview.note}</p>
                      </div>
                      <iframe
                        title="Preview do e-mail"
                        sandbox=""
                        srcDoc={preview.html}
                        className="h-[420px] w-full bg-white"
                      />
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
