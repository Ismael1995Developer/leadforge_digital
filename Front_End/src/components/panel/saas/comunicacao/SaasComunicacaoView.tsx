"use client";

import { useCallback, useEffect, useState } from "react";
import { usePackageLabels } from "@frontend/components/panel/saas/usePackageLabels";
import { Badge } from "@frontend/components/ui/Badge";
import { Button } from "@frontend/components/ui/Button";
import { Card, CardContent } from "@frontend/components/ui/Card";
import { Skeleton } from "@frontend/components/ui/Skeleton";
import { Modal } from "@frontend/components/panel/Modal";
import { SandboxedHtmlFrame } from "@frontend/components/ui/SandboxedHtmlFrame";
import { toIso, toLocalInput } from "../dates";
import {
  scheduleState,
  type ScheduleState,
} from "@backend/lib/saas-announcements/schedule";
import {
  ANNOUNCEMENT_FRAME_HEIGHT,
  ANNOUNCEMENT_HTML_MAX,
  ANNOUNCEMENT_HTML_TEMPLATES,
  announcementHtmlFromText,
  buildAnnouncementFrame,
  validateAnnouncementHtml,
} from "@backend/lib/saas-announcements/html";
import type {
  AdminAnnouncementDTO,
  AnnouncementFormat,
  AnnouncementKind,
  AnnouncementPlacement,
  AnnouncementStatus,
} from "@backend/lib/saas-announcements/types";

const URL_BASE = "/api/painel/saas/anuncios";

const fieldCls =
  "w-full rounded-lg border border-white/10 bg-navy-950/60 px-3 py-2 text-sm text-white focus:border-orange-400/60 focus:outline-none focus:ring-1 focus:ring-orange-400/40";

const FORMAT_LABEL: Record<AnnouncementFormat, string> = {
  STRIP: "Faixa (abaixo do topo)",
  CORNER: "Cartão de canto",
  MODAL: "Popup (só na Início)",
};
const PLACEMENT_LABEL: Record<AnnouncementPlacement, string> = {
  DASHBOARD: "Painel do cliente",
  LANDING: "Landing",
  PLANS: "Página de planos",
  UPGRADE: "Oferta de upgrade",
  SITE: "Todas as páginas do site",
};
const STATUS_LABEL: Record<AnnouncementStatus, string> = {
  DRAFT: "Rascunho",
  ACTIVE: "No ar",
  PAUSED: "Pausado",
};
const STATUS_VARIANT = {
  DRAFT: "default",
  ACTIVE: "success",
  PAUSED: "warning",
} as const;

/**
 * Bug-036: "No ar" só quando está DENTRO da janela de datas — a mesma regra
 * que decide se o site e o painel do cliente mostram (`scheduleState`).
 */
const SCHEDULE_BADGE: Record<
  Exclude<ScheduleState, "LIVE">,
  { label: string; variant: "info" | "default" }
> = {
  SCHEDULED: { label: "Agendado", variant: "info" },
  ENDED: { label: "Encerrado", variant: "default" },
};

const fmtWhen = (iso: string) =>
  new Date(iso).toLocaleString("pt-BR", {
    dateStyle: "short",
    timeStyle: "short",
  });

function scheduleText(row: AdminAnnouncementDTO, state: ScheduleState) {
  if (state === "SCHEDULED" && row.startsAt)
    return `Começa em ${fmtWhen(row.startsAt)}`;
  if (state === "ENDED" && row.endsAt)
    return `Terminou em ${fmtWhen(row.endsAt)}`;
  if (row.endsAt) return `No ar até ${fmtWhen(row.endsAt)}`;
  return null;
}

function AnnouncementStatusBadge({ row }: { row: AdminAnnouncementDTO }) {
  const state = row.status === "ACTIVE" ? scheduleState(row, new Date()) : null;
  if (state && state !== "LIVE") {
    const badge = SCHEDULE_BADGE[state];
    return (
      <Badge variant={badge.variant} size="sm">
        {badge.label}
      </Badge>
    );
  }
  return (
    <Badge variant={STATUS_VARIANT[row.status]} size="sm">
      {STATUS_LABEL[row.status]}
    </Badge>
  );
}

function ScheduleLine({ row }: { row: AdminAnnouncementDTO }) {
  if (row.status !== "ACTIVE") return null;
  const text = scheduleText(row, scheduleState(row, new Date()));
  return text ? <p className="text-xs text-navy-100/60">{text}</p> : null;
}
const PACKAGES = ["free", "plus", "premium"] as const;
const PRODUCTS = [
  { key: "leadforge_flow", label: "LeadForge Flow" },
  { key: "erp_juridico", label: "Legispro" },
] as const;

interface FormState {
  kind: AnnouncementKind;
  format: AnnouncementFormat;
  title: string;
  body: string;
  /** Feature-039: HTML opcional (CSS, sem JavaScript). Vazio = só texto. */
  bodyHtml: string;
  /** Feature-038.4: onde aparece e o cupom promovido. */
  placements: AnnouncementPlacement[];
  couponCode: string;
  linkLabel: string;
  linkUrl: string;
  packages: string[];
  products: string[];
  startsAt: string;
  endsAt: string;
  priority: string;
  status: AnnouncementStatus;
}

const EMPTY: FormState = {
  kind: "PROMO",
  format: "STRIP",
  title: "",
  body: "",
  bodyHtml: "",
  placements: [],
  couponCode: "",
  linkLabel: "",
  linkUrl: "",
  packages: [],
  products: [],
  startsAt: "",
  endsAt: "",
  priority: "0",
  status: "DRAFT",
};

function fromRow(row: AdminAnnouncementDTO): FormState {
  return {
    kind: row.kind,
    format: row.format,
    title: row.title,
    body: row.body,
    bodyHtml: row.bodyHtml ?? "",
    placements: row.placements ?? [],
    couponCode: row.couponCode ?? "",
    linkLabel: row.linkLabel ?? "",
    linkUrl: row.linkUrl ?? "",
    packages: row.packages,
    products: row.products,
    startsAt: toLocalInput(row.startsAt),
    endsAt: toLocalInput(row.endsAt),
    priority: String(row.priority),
    status: row.status,
  };
}

function toBody(form: FormState) {
  return {
    kind: form.kind,
    // Novidade não é exibida em um formato: vai para a central de novidades.
    format: form.kind === "NEWS" ? ("STRIP" as const) : form.format,
    status: form.status,
    title: form.title.trim(),
    // Anúncio é só em código: o texto fica vazio (a novidade continua em texto).
    body: form.kind === "PROMO" ? "" : form.body.trim(),
    // Novidade não tem formato visual: o HTML só vale para anúncio.
    bodyHtml:
      form.kind === "PROMO" && form.bodyHtml.trim()
        ? form.bodyHtml.trim()
        : null,
    // Posições e cupom só valem para anúncio (novidade vai para a central).
    placements: form.kind === "PROMO" ? form.placements : [],
    couponCode:
      form.kind === "PROMO" && form.couponCode.trim()
        ? form.couponCode.trim().toUpperCase()
        : null,
    // Anúncio em código leva o link dentro do HTML; o campo é da novidade.
    linkLabel:
      form.kind === "NEWS" && form.linkUrl.trim()
        ? form.linkLabel.trim() || null
        : null,
    linkUrl: form.kind === "NEWS" ? form.linkUrl.trim() || null : null,
    packages: form.packages,
    products: form.products,
    startsAt: toIso(form.startsAt),
    endsAt: toIso(form.endsAt),
    priority: Number(form.priority) || 0,
  };
}

function audience(
  row: AdminAnnouncementDTO,
  labels: Record<string, string>,
): string {
  const packs = row.packages.length
    ? row.packages.map((p) => labels[p as keyof typeof labels] ?? p).join(", ")
    : "Todos os planos";
  const prods = row.products.length
    ? row.products
        .map((p) => PRODUCTS.find((x) => x.key === p)?.label ?? p)
        .join(", ")
    : "todos os produtos";
  return `${packs} · ${prods}`;
}

/** Como o cliente vê, em caixa clara (o /flow usa o tema claro): o código
 * isolado, exatamente como o painel e o site o exibem. */
function Preview({ form }: { form: FormState }) {
  const html = form.bodyHtml.trim();
  const htmlOk = html !== "" && validateAnnouncementHtml(html).length === 0;
  return (
    <div
      aria-label="Pré-visualização"
      className="rounded-lg border border-slate-300 bg-white p-3 text-sm text-slate-900"
    >
      <p className="mb-2 text-xs text-slate-500">
        Pré-visualização: {FORMAT_LABEL[form.format]} (isolado como no cliente)
      </p>
      {htmlOk ? (
        <div
          className={
            form.format === "CORNER"
              ? "ml-auto max-w-xs overflow-hidden rounded-lg border border-slate-300 shadow"
              : form.format === "MODAL"
                ? "mx-auto max-w-sm overflow-hidden rounded-2xl border border-slate-300 shadow-lg"
                : "overflow-hidden rounded"
          }
        >
          <SandboxedHtmlFrame
            title="Pré-visualização do anúncio"
            doc={buildAnnouncementFrame(html)}
            height={ANNOUNCEMENT_FRAME_HEIGHT[form.format]}
          />
        </div>
      ) : (
        <p className={html ? "text-red-600" : "text-slate-500"}>
          {html
            ? "Corrija o código para ver a pré-visualização."
            : "Escreva o código ou use um modelo para ver a pré-visualização."}
        </p>
      )}
    </div>
  );
}

function HtmlField({
  value,
  format,
  legacy,
  onChange,
}: {
  value: string;
  format: AnnouncementFormat;
  /** Anúncio antigo, só em texto: base para gerar o código. */
  legacy: {
    title: string;
    body: string;
    linkLabel: string;
    linkUrl: string;
  } | null;
  onChange: (value: string) => void;
}) {
  const issues = value.trim() ? validateAnnouncementHtml(value.trim()) : [];
  const height = ANNOUNCEMENT_FRAME_HEIGHT[format];
  return (
    <div className="space-y-2 rounded-lg border border-white/10 p-3">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <label
            htmlFor="an-html"
            className="block text-xs font-medium text-navy-100/80"
          >
            Código do anúncio (HTML)
          </label>
          <p className="text-xs text-navy-100/60">
            O conteúdo do anúncio é este código: texto, link e visual. Cor,
            gradiente e movimento por CSS. Sem JavaScript, formulário ou recurso
            externo; links só https. Altura fixa de {height}px neste formato.
          </p>
        </div>
        <select
          aria-label="Modelo de HTML"
          className={`${fieldCls} !w-auto`}
          value=""
          onChange={(e) => {
            const model = ANNOUNCEMENT_HTML_TEMPLATES.find(
              (t) => t.id === e.target.value,
            );
            if (model) onChange(model.html);
          }}
        >
          <option value="">Usar um modelo…</option>
          {ANNOUNCEMENT_HTML_TEMPLATES.map((t) => (
            <option key={t.id} value={t.id}>
              {t.label}
            </option>
          ))}
        </select>
      </div>
      {!value.trim() && legacy ? (
        <div
          role="status"
          className="flex flex-wrap items-center gap-2 rounded-md border border-amber-300/40 bg-amber-300/10 p-2 text-xs text-amber-100"
        >
          <span className="min-w-0 flex-1">
            Este anúncio foi criado só com texto. Anúncios agora são só em
            código: gere o código a partir do texto atual e revise antes de
            salvar.
          </span>
          <Button
            type="button"
            variant="outline"
            onClick={() => onChange(announcementHtmlFromText(legacy, format))}
          >
            Gerar código a partir do texto
          </Button>
        </div>
      ) : null}
      <textarea
        id="an-html"
        aria-required="true"
        className={`${fieldCls} font-mono text-xs`}
        rows={8}
        spellCheck={false}
        maxLength={ANNOUNCEMENT_HTML_MAX}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
      <div className="flex items-center justify-between text-xs text-navy-100/60">
        <span>
          {value.length}/{ANNOUNCEMENT_HTML_MAX}
        </span>
        {value ? (
          <button
            type="button"
            className="underline"
            onClick={() => onChange("")}
          >
            Limpar código
          </button>
        ) : null}
      </div>
      {issues.length ? (
        <ul role="alert" className="list-disc pl-5 text-xs text-red-300">
          {issues.map((issue) => (
            <li key={issue}>{issue}</li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

/**
 * Posições, cupom promovido e imagem do anúncio (Feature-038.4). A imagem só
 * pode ser enviada depois de salvar (precisa do id); o servidor confere o
 * formato pelos bytes (PNG, JPG ou WebP) e o tamanho. Como o anúncio é só em
 * código, a imagem entra no HTML pelo endereço público (https).
 */
/** O código só aceita https: a imagem entra pelo endereço completo. */
function absoluteUrl(path: string): string {
  return new URL(path, window.location.origin).toString();
}

function PromoFields({
  form,
  editingId,
  imageUrl,
  set,
  onImageChanged,
}: {
  form: FormState;
  editingId: string | null;
  imageUrl: string | null;
  set: <K extends keyof FormState>(key: K, value: FormState[K]) => void;
  onImageChanged: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  async function upload(file: File) {
    if (!editingId) return;
    setBusy(true);
    setMsg(null);
    try {
      const data = new FormData();
      data.set("file", file);
      const res = await fetch(`/api/painel/anuncios-saas/${editingId}/imagem`, {
        method: "POST",
        body: data,
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as {
          error?: string;
        } | null;
        throw new Error(body?.error ?? "Não foi possível enviar a imagem.");
      }
      setMsg("Imagem enviada.");
      onImageChanged();
    } catch (error) {
      setMsg((error as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    if (!editingId) return;
    setBusy(true);
    try {
      await fetch(`/api/painel/anuncios-saas/${editingId}/imagem`, {
        method: "DELETE",
      });
      setMsg("Imagem removida.");
      onImageChanged();
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-3 rounded-lg border border-white/10 p-3">
      <fieldset className="space-y-2">
        <legend className="text-xs text-navy-100/60">
          Onde aparece (sem nenhuma marcada, só no painel do cliente)
        </legend>
        <div className="flex flex-wrap gap-x-4 gap-y-2">
          {(Object.keys(PLACEMENT_LABEL) as AnnouncementPlacement[]).map(
            (p) => (
              <Check
                key={p}
                id={`an-pos-${p}`}
                label={PLACEMENT_LABEL[p]}
                checked={form.placements.includes(p)}
                onChange={(on) =>
                  set(
                    "placements",
                    toggle(form.placements, p, on) as AnnouncementPlacement[],
                  )
                }
              />
            ),
          )}
        </div>
        {/* Bug-036: o público não tem plano — anúncio segmentado por plano
            nunca aparece nas posições públicas (site, landing, planos, upgrade). */}
        {form.packages.length > 0 &&
        form.placements.some((p) => p !== "DASHBOARD") ? (
          <p role="alert" className="text-xs text-amber-300">
            Com um plano marcado, este anúncio não aparece nas páginas públicas
            (site, landing, planos e upgrade): o visitante não tem plano. Deixe
            &ldquo;Todos os planos&rdquo; para ele aparecer lá.
          </p>
        ) : null}
      </fieldset>
      <div>
        <label
          htmlFor="an-cupom"
          className="mb-1 block text-xs text-navy-100/60"
        >
          Cupom promovido (opcional, código já cadastrado)
        </label>
        <input
          id="an-cupom"
          className={fieldCls}
          maxLength={40}
          value={form.couponCode}
          onChange={(e) => set("couponCode", e.target.value.toUpperCase())}
        />
        <p className="mt-1 text-xs text-navy-100/60">
          Na landing e nas páginas de contratar, o botão do anúncio leva o cupom
          em <code>/assinar?produto=…&amp;cupom=CÓDIGO</code>.
        </p>
      </div>
      <div className="space-y-2">
        <p className="text-xs text-navy-100/60">
          Imagem para usar no código (PNG, JPG ou WebP, até 2MB). Ela só carrega
          quando o anúncio está no ar; antes disso a pré-visualização mostra o
          espaço vazio.
        </p>
        {editingId ? (
          <div className="flex flex-wrap items-center gap-3">
            {imageUrl ? (
              // eslint-disable-next-line @next/next/no-img-element -- imagem pública servida pela API
              <img
                src={imageUrl}
                alt=""
                className="max-h-20 rounded-md border border-white/10"
              />
            ) : null}
            <label className="text-sm">
              <span className="sr-only">Enviar imagem</span>
              <input
                type="file"
                accept="image/png,image/jpeg,image/webp"
                disabled={busy}
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) void upload(file);
                  e.target.value = "";
                }}
              />
            </label>
            {imageUrl ? (
              <button
                type="button"
                className="text-xs underline"
                disabled={busy}
                onClick={() => void remove()}
              >
                Remover imagem
              </button>
            ) : null}
            {imageUrl ? (
              <button
                type="button"
                className="text-xs underline"
                onClick={() =>
                  set(
                    "bodyHtml",
                    `${form.bodyHtml}${form.bodyHtml ? "\n" : ""}<img src="${absoluteUrl(imageUrl)}" alt="" style="max-width:100%">`,
                  )
                }
              >
                Inserir no código
              </button>
            ) : null}
          </div>
        ) : (
          <p className="text-xs text-navy-100/60">
            Salve o anúncio primeiro; depois edite para enviar a imagem.
          </p>
        )}
        {msg ? (
          <p role="status" className="text-xs">
            {msg}
          </p>
        ) : null}
      </div>
    </div>
  );
}

function Check({
  id,
  label,
  checked,
  onChange,
}: {
  id: string;
  label: string;
  checked: boolean;
  onChange: (on: boolean) => void;
}) {
  return (
    <label htmlFor={id} className="flex items-center gap-2 text-sm">
      <input
        id={id}
        type="checkbox"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        className="h-4 w-4 accent-orange-400"
      />
      {label}
    </label>
  );
}

function toggle(list: string[], value: string, on: boolean): string[] {
  return on ? [...new Set([...list, value])] : list.filter((v) => v !== value);
}

/**
 * Aba Comunicação da Gestão SaaS (Feature-019.7): anúncios no `/flow`
 * segmentados por plano. Cria, edita, coloca no ar, pausa e apaga (soft
 * delete). A regra de quem vê o quê é do servidor.
 */
export function SaasComunicacaoView({
  scope = "todos",
}: {
  /**
   * `anuncios` (Crescimento › Anúncios): só promoções. `novidades`
   * (Comunicação): só a central de novidades. `todos`: os dois (padrão).
   */
  scope?: "anuncios" | "novidades" | "todos";
} = {}) {
  const packageLabels = usePackageLabels();
  const [items, setItems] = useState<AdminAnnouncementDTO[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [reload, setReload] = useState(0);
  const [editing, setEditing] = useState<{
    id: string | null;
    form: FormState;
  } | null>(null);
  const [removing, setRemoving] = useState<AdminAnnouncementDTO | null>(null);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError(false);
    (async () => {
      try {
        const res = await fetch(URL_BASE, { signal: controller.signal });
        if (!res.ok) throw new Error("api");
        const body = (await res.json()) as { items: AdminAnnouncementDTO[] };
        setItems(body.items);
      } catch (e) {
        if ((e as Error).name !== "AbortError") setError(true);
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    })();
    return () => controller.abort();
  }, [reload]);

  const closeForm = useCallback(() => {
    setEditing(null);
    setFormError(null);
  }, []);

  async function save() {
    if (!editing) return;
    setSaving(true);
    setFormError(null);
    try {
      const res = await fetch(
        editing.id ? `${URL_BASE}/${editing.id}` : URL_BASE,
        {
          method: editing.id ? "PATCH" : "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(toBody(editing.form)),
        },
      );
      if (res.ok) {
        setDone(editing.id ? "Anúncio atualizado." : "Anúncio criado.");
        closeForm();
        setReload((n) => n + 1);
        return;
      }
      setFormError(
        res.status === 400
          ? "Confira os campos: título, texto, link (https) e as datas."
          : "Não foi possível salvar agora. Tente de novo.",
      );
    } catch {
      setFormError("Não foi possível salvar agora. Tente de novo.");
    } finally {
      setSaving(false);
    }
  }

  async function setStatus(
    row: AdminAnnouncementDTO,
    status: AnnouncementStatus,
  ) {
    setMessage(null);
    setDone(null);
    try {
      const res = await fetch(`${URL_BASE}/${row.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status }),
      });
      if (!res.ok) throw new Error("api");
      setDone(status === "ACTIVE" ? "Anúncio no ar." : "Anúncio pausado.");
      setReload((n) => n + 1);
    } catch {
      setMessage("Não foi possível alterar o anúncio agora.");
    }
  }

  async function remove() {
    if (!removing) return;
    setSaving(true);
    try {
      const res = await fetch(`${URL_BASE}/${removing.id}`, {
        method: "DELETE",
      });
      if (!res.ok) throw new Error("api");
      setDone("Anúncio excluído.");
      setRemoving(null);
      setReload((n) => n + 1);
    } catch {
      setMessage("Não foi possível excluir agora.");
      setRemoving(null);
    } finally {
      setSaving(false);
    }
  }

  const form = editing?.form;
  const visible = items?.filter(
    (row) =>
      scope === "todos" ||
      (scope === "novidades" ? row.kind === "NEWS" : row.kind === "PROMO"),
  );
  const newForm = (): FormState => ({
    ...EMPTY,
    kind: scope === "novidades" ? "NEWS" : "PROMO",
  });
  const set = <K extends keyof FormState>(key: K, value: FormState[K]) =>
    setEditing((e) => (e ? { ...e, form: { ...e.form, [key]: value } } : e));

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="max-w-2xl text-sm text-navy-100/70">
          {scope === "novidades"
            ? "Novidades da central do sistema: o cliente vê a lista no ícone de novidades e marca como lida. Os anúncios (faixa, cartão, popup) ficam em Crescimento › Anúncios."
            : "Anúncios mostrados aos clientes dentro do sistema e nas páginas de contratar, por plano e posição. O cliente sempre pode dispensar, e vê no máximo um por formato."}
        </p>
        <Button
          type="button"
          onClick={() => {
            setDone(null);
            setEditing({ id: null, form: newForm() });
          }}
        >
          {scope === "novidades" ? "Nova novidade" : "Novo anúncio"}
        </Button>
      </div>

      {done ? (
        <p role="status" className="text-sm text-emerald-300">
          {done}
        </p>
      ) : null}
      {message ? (
        <p role="alert" className="text-sm text-orange-200">
          {message}
        </p>
      ) : null}

      {loading ? (
        <div aria-busy="true" aria-live="polite" className="space-y-3">
          <Skeleton className="h-20 w-full bg-white/10" />
          <span className="sr-only">Carregando anúncios</span>
        </div>
      ) : null}

      {!loading && error ? (
        <div role="alert" className="space-y-3">
          <p className="text-sm text-orange-200">
            Não foi possível carregar os anúncios.
          </p>
          <Button
            type="button"
            variant="outline"
            className="text-orange-300"
            onClick={() => setReload((n) => n + 1)}
          >
            Tentar de novo
          </Button>
        </div>
      ) : null}

      {!loading && !error && visible && visible.length === 0 ? (
        <p role="status" className="text-sm text-navy-100/70">
          Nenhum anúncio ainda. Crie o primeiro para falar com os clientes
          dentro do sistema.
        </p>
      ) : null}

      {!loading && !error && visible && visible.length > 0 ? (
        <ul className="space-y-3">
          {visible.map((row) => (
            <li key={row.id}>
              <Card className="border-white/10 bg-white/5">
                <CardContent className="space-y-2 p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h2 className="min-w-0 break-words text-base font-semibold">
                      {row.title}
                    </h2>
                    <div className="flex items-center gap-2">
                      <Badge variant="info" size="sm">
                        {row.kind === "NEWS"
                          ? "Novidade"
                          : FORMAT_LABEL[row.format]}
                      </Badge>
                      <AnnouncementStatusBadge row={row} />
                    </div>
                  </div>
                  {row.kind === "PROMO" && !row.bodyHtml ? (
                    <p className="text-xs text-amber-300">
                      Só em texto: edite para gerar o código.
                    </p>
                  ) : row.body ? (
                    <p className="whitespace-pre-line text-sm text-navy-100/80">
                      {row.body}
                    </p>
                  ) : null}
                  <p className="text-xs text-navy-100/60">
                    {audience(row, packageLabels)}
                    {row.kind === "PROMO"
                      ? ` · ${(row.placements.length ? row.placements : ["DASHBOARD"]).map((p) => PLACEMENT_LABEL[p as AnnouncementPlacement]).join(", ")}`
                      : ""}
                    {row.couponCode ? ` · cupom ${row.couponCode}` : ""}
                  </p>
                  <ScheduleLine row={row} />
                  {row.imageUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element -- imagem pública servida pela API, tamanho livre
                    <img
                      src={row.imageUrl}
                      loading="lazy"
                      decoding="async"
                      alt=""
                      className="max-h-24 rounded-md border border-white/10"
                    />
                  ) : null}
                  <div className="flex flex-wrap gap-2">
                    {row.status === "ACTIVE" ? (
                      <Button
                        type="button"
                        variant="outline"
                        onClick={() => setStatus(row, "PAUSED")}
                      >
                        Pausar
                      </Button>
                    ) : (
                      <Button
                        type="button"
                        variant="outline"
                        onClick={() => setStatus(row, "ACTIVE")}
                      >
                        Colocar no ar
                      </Button>
                    )}
                    <Button
                      type="button"
                      variant="ghost"
                      onClick={() => {
                        setDone(null);
                        setEditing({ id: row.id, form: fromRow(row) });
                      }}
                    >
                      Editar
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      className="text-red-300"
                      onClick={() => setRemoving(row)}
                    >
                      Excluir
                    </Button>
                  </div>
                </CardContent>
              </Card>
            </li>
          ))}
        </ul>
      ) : null}

      {editing && form ? (
        <Modal
          title={editing.id ? "Editar anúncio" : "Novo anúncio"}
          onClose={() => (saving ? undefined : closeForm())}
          contentClassName="max-w-3xl"
          footer={
            <div className="flex justify-end gap-2">
              <Button
                type="button"
                variant="outline"
                disabled={saving}
                onClick={closeForm}
              >
                Cancelar
              </Button>
              <Button
                type="button"
                disabled={
                  saving ||
                  !form.title.trim() ||
                  (form.kind === "PROMO"
                    ? !form.bodyHtml.trim() ||
                      validateAnnouncementHtml(form.bodyHtml.trim()).length > 0
                    : !form.body.trim())
                }
                onClick={save}
              >
                {saving ? "Salvando…" : "Salvar"}
              </Button>
            </div>
          }
        >
          <div className="space-y-4 text-sm">
            <div className="grid gap-3 sm:grid-cols-3">
              <div className={scope === "todos" ? undefined : "hidden"}>
                <label
                  htmlFor="an-tipo"
                  className="mb-1 block text-xs text-navy-100/60"
                >
                  Tipo
                </label>
                <select
                  id="an-tipo"
                  className={fieldCls}
                  value={form.kind}
                  onChange={(e) =>
                    set("kind", e.target.value as AnnouncementKind)
                  }
                >
                  <option value="PROMO">Anúncio (aparece como aviso)</option>
                  <option value="NEWS">Novidade (central de novidades)</option>
                </select>
              </div>
              {form.kind === "PROMO" ? (
                <div>
                  <label
                    htmlFor="an-formato"
                    className="mb-1 block text-xs text-navy-100/60"
                  >
                    Formato
                  </label>
                  <select
                    id="an-formato"
                    className={fieldCls}
                    value={form.format}
                    onChange={(e) =>
                      set("format", e.target.value as AnnouncementFormat)
                    }
                  >
                    {(Object.keys(FORMAT_LABEL) as AnnouncementFormat[]).map(
                      (f) => (
                        <option key={f} value={f}>
                          {FORMAT_LABEL[f]}
                        </option>
                      ),
                    )}
                  </select>
                </div>
              ) : null}
              <div>
                <label
                  htmlFor="an-status"
                  className="mb-1 block text-xs text-navy-100/60"
                >
                  Situação
                </label>
                <select
                  id="an-status"
                  className={fieldCls}
                  value={form.status}
                  onChange={(e) =>
                    set("status", e.target.value as AnnouncementStatus)
                  }
                >
                  {(Object.keys(STATUS_LABEL) as AnnouncementStatus[]).map(
                    (s) => (
                      <option key={s} value={s}>
                        {STATUS_LABEL[s]}
                      </option>
                    ),
                  )}
                </select>
              </div>
            </div>

            <div>
              <label
                htmlFor="an-titulo"
                className="mb-1 block text-xs text-navy-100/60"
              >
                {form.kind === "PROMO"
                  ? "Nome do anúncio (até 80; aparece na lista e para leitores de tela)"
                  : "Título (até 80)"}
              </label>
              <input
                id="an-titulo"
                className={fieldCls}
                maxLength={80}
                value={form.title}
                onChange={(e) => set("title", e.target.value)}
              />
            </div>
            {form.kind === "NEWS" ? (
              <div>
                <label
                  htmlFor="an-texto"
                  className="mb-1 block text-xs text-navy-100/60"
                >
                  Texto (até 280, sem formatação)
                </label>
                <textarea
                  id="an-texto"
                  className={fieldCls}
                  rows={3}
                  maxLength={280}
                  value={form.body}
                  onChange={(e) => set("body", e.target.value)}
                />
              </div>
            ) : null}
            {form.kind === "PROMO" ? (
              <HtmlField
                value={form.bodyHtml}
                format={form.format}
                legacy={
                  editing && form.body.trim()
                    ? {
                        title: form.title,
                        body: form.body,
                        linkLabel: form.linkLabel,
                        linkUrl: form.linkUrl,
                      }
                    : null
                }
                onChange={(v) => set("bodyHtml", v)}
              />
            ) : null}
            {form.kind === "PROMO" ? (
              <PromoFields
                form={form}
                editingId={editing?.id ?? null}
                imageUrl={
                  items?.find((row) => row.id === editing?.id)?.imageUrl ?? null
                }
                set={set}
                onImageChanged={() => setReload((n) => n + 1)}
              />
            ) : null}
            {form.kind === "NEWS" ? (
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label
                    htmlFor="an-link-texto"
                    className="mb-1 block text-xs text-navy-100/60"
                  >
                    Texto do link (opcional)
                  </label>
                  <input
                    id="an-link-texto"
                    className={fieldCls}
                    maxLength={30}
                    value={form.linkLabel}
                    onChange={(e) => set("linkLabel", e.target.value)}
                  />
                </div>
                <div>
                  <label
                    htmlFor="an-link-url"
                    className="mb-1 block text-xs text-navy-100/60"
                  >
                    Endereço do link (https)
                  </label>
                  <input
                    id="an-link-url"
                    type="url"
                    className={fieldCls}
                    placeholder="https://"
                    value={form.linkUrl}
                    onChange={(e) => set("linkUrl", e.target.value)}
                  />
                </div>
              </div>
            ) : null}

            <fieldset className="space-y-2">
              <legend className="text-xs text-navy-100/60">
                Quem vê (sem nenhum marcado, todos veem)
              </legend>
              <div className="flex flex-wrap gap-x-4 gap-y-2">
                {PACKAGES.map((p) => (
                  <Check
                    key={p}
                    id={`an-plano-${p}`}
                    label={`Plano ${packageLabels[p]}`}
                    checked={form.packages.includes(p)}
                    onChange={(on) =>
                      set("packages", toggle(form.packages, p, on))
                    }
                  />
                ))}
              </div>
              <div className="flex flex-wrap gap-x-4 gap-y-2">
                {PRODUCTS.map((p) => (
                  <Check
                    key={p.key}
                    id={`an-produto-${p.key}`}
                    label={p.label}
                    checked={form.products.includes(p.key)}
                    onChange={(on) =>
                      set("products", toggle(form.products, p.key, on))
                    }
                  />
                ))}
              </div>
            </fieldset>

            <div className="grid gap-3 sm:grid-cols-3">
              <div>
                <label
                  htmlFor="an-inicio"
                  className="mb-1 block text-xs text-navy-100/60"
                >
                  Começa em (opcional)
                </label>
                <input
                  id="an-inicio"
                  type="datetime-local"
                  className={fieldCls}
                  value={form.startsAt}
                  onChange={(e) => set("startsAt", e.target.value)}
                />
              </div>
              <div>
                <label
                  htmlFor="an-fim"
                  className="mb-1 block text-xs text-navy-100/60"
                >
                  Termina em (opcional)
                </label>
                <input
                  id="an-fim"
                  type="datetime-local"
                  className={fieldCls}
                  value={form.endsAt}
                  onChange={(e) => set("endsAt", e.target.value)}
                />
              </div>
              <div>
                <label
                  htmlFor="an-prioridade"
                  className="mb-1 block text-xs text-navy-100/60"
                >
                  Prioridade
                </label>
                <input
                  id="an-prioridade"
                  type="number"
                  min={-100}
                  max={100}
                  className={fieldCls}
                  value={form.priority}
                  onChange={(e) => set("priority", e.target.value)}
                />
              </div>
            </div>

            {form.kind === "PROMO" ? <Preview form={form} /> : null}

            {formError ? (
              <p role="alert" className="text-orange-200">
                {formError}
              </p>
            ) : null}
          </div>
        </Modal>
      ) : null}

      {removing ? (
        <Modal
          title="Excluir anúncio?"
          onClose={() => (saving ? undefined : setRemoving(null))}
          footer={
            <div className="flex justify-end gap-2">
              <Button
                type="button"
                variant="outline"
                disabled={saving}
                onClick={() => setRemoving(null)}
                autoFocus
              >
                Cancelar
              </Button>
              <Button
                type="button"
                variant="destructive"
                disabled={saving}
                onClick={remove}
              >
                {saving ? "Excluindo…" : "Excluir"}
              </Button>
            </div>
          }
        >
          <p className="text-sm">
            O anúncio <strong>{removing.title}</strong> sai do ar e some da
            lista. O histórico fica guardado.
          </p>
        </Modal>
      ) : null}
    </div>
  );
}
