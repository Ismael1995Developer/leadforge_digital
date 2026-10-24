"use client";

import { useEffect, useRef, useState } from "react";
import { Check, Loader2, Globe, Upload, X } from "lucide-react";
import type {
  ProvaSocialStatsDTO,
  VideoUploadSlot,
} from "@backend/lib/provaSocial/types";
import { ClientLogosSettings } from "./ClientLogosSettings";

const inputCls =
  "w-full rounded-lg border border-white/10 bg-navy-950/60 px-3 py-2 text-sm text-white placeholder:text-navy-100/30 focus:border-orange-400/60 focus:outline-none focus:ring-1 focus:ring-orange-400/40 disabled:opacity-40";
const labelCls = "mb-1 block text-xs font-medium text-navy-100/60";

const EMPTY: ProvaSocialStatsDTO = {
  negociosAtendidos: "",
  leadsProcessados: "",
  tempoRespostaMedio: "",
  videoDemoUrl: "",
  videoDemoTitle: "",
  videoFunilUrl: "",
  videoTarefasUrl: "",
  videoDemoUploaded: false,
  videoFunilUploaded: false,
  videoTarefasUploaded: false,
  notifyEmailOnContact: true,
};

const VIDEO_MAX_MB = 25;

/**
 * URL colada (YouTube/Vimeo/MP4 externo) OU um arquivo enviado direto —
 * enviado tem prioridade (ver lib/provaSocial/repository.ts), então o campo
 * de URL fica desabilitado enquanto houver upload ativo nesse slot.
 */
function VideoUrlField({
  slot,
  label,
  urlValue,
  uploaded,
  onUrlChange,
  onUploadedChange,
  placeholder,
}: {
  slot: VideoUploadSlot;
  label: string;
  urlValue: string;
  uploaded: boolean;
  onUrlChange: (value: string) => void;
  onUploadedChange: (uploaded: boolean) => void;
  placeholder: string;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const upload = async (file: File) => {
    setBusy(true);
    setError(null);
    try {
      const form = new FormData();
      form.append("file", file);
      const res = await fetch(`/api/painel/website/videos/${slot}`, {
        method: "POST",
        body: form,
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Erro ao enviar vídeo");
      onUploadedChange(true);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Erro ao enviar vídeo");
    } finally {
      setBusy(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  };

  const remove = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/painel/website/videos/${slot}`, {
        method: "DELETE",
      });
      if (!res.ok) throw new Error("Erro ao remover vídeo");
      onUploadedChange(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Erro ao remover vídeo");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div>
      <label className={labelCls} htmlFor={`pv-video-${slot}`}>
        {label}
      </label>
      <input
        id={`pv-video-${slot}`}
        className={inputCls}
        placeholder={placeholder}
        value={urlValue}
        disabled={uploaded}
        onChange={(e) => onUrlChange(e.target.value)}
      />
      <div className="mt-1.5 flex items-center gap-2">
        {uploaded ? (
          <>
            <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[11px] text-emerald-300">
              <Check className="h-3 w-3" /> Vídeo enviado
            </span>
            <button
              type="button"
              onClick={remove}
              disabled={busy}
              className="inline-flex items-center gap-1 text-[11px] text-navy-100/50 transition-colors hover:text-red-300 disabled:opacity-50"
            >
              {busy ? (
                <Loader2 className="h-3 w-3 animate-spin" />
              ) : (
                <X className="h-3 w-3" />
              )}
              Remover
            </button>
          </>
        ) : (
          <label className="inline-flex cursor-pointer items-center gap-1 text-[11px] text-navy-100/50 transition-colors hover:text-white">
            {busy ? (
              <Loader2 className="h-3 w-3 animate-spin" />
            ) : (
              <Upload className="h-3 w-3" />
            )}
            Ou enviar um arquivo (máx. {VIDEO_MAX_MB}MB)
            <input
              ref={fileRef}
              type="file"
              accept="video/mp4,video/webm,video/quicktime"
              className="hidden"
              disabled={busy}
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) upload(file);
              }}
            />
          </label>
        )}
      </div>
      {error && <p className="mt-1 text-[11px] text-red-400">{error}</p>}
    </div>
  );
}

/**
 * Indicadores numéricos exibidos na faixa de prova social da landing page
 * pública /crm-whatsapp-ia (logo abaixo do hero). Campo vazio continua
 * mostrando o placeholder "{{PREENCHER: ...}}" no site até ser preenchido
 * aqui — nunca inventar um número.
 */
export function WebsiteConfigForm() {
  const [data, setData] = useState<ProvaSocialStatsDTO>(EMPTY);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetch("/api/painel/configuracoes/prova-social")
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => j?.stats && setData(j.stats))
      .finally(() => setLoading(false));
  }, []);

  const save = async () => {
    setSaving(true);
    setError(null);
    setSaved(false);
    try {
      const res = await fetch("/api/painel/configuracoes/prova-social", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(data),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Erro ao salvar");
      setData(json.stats);
      setSaved(true);
      setTimeout(() => setSaved(false), 2000);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Erro ao salvar");
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return <p className="text-sm text-navy-100/40">Carregando...</p>;
  }

  return (
    <div className="max-w-xl space-y-4 rounded-2xl border border-white/10 bg-white/5 p-5">
      <div className="flex items-center gap-2 text-navy-100/60">
        <Globe className="h-4 w-4" />
        <p className="text-xs">
          Indicadores exibidos na faixa de prova social de{" "}
          <span className="text-navy-100/80">
            leadforgedigital.com.br/crm-whatsapp-ia
          </span>
          . Deixar em branco mantém o placeholder no site.
        </p>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <div>
          <label className={labelCls} htmlFor="pv-negocios">
            Negócios atendidos
          </label>
          <input
            id="pv-negocios"
            className={inputCls}
            placeholder="ex.: 50+"
            value={data.negociosAtendidos}
            onChange={(e) =>
              setData((prev) => ({
                ...prev,
                negociosAtendidos: e.target.value,
              }))
            }
          />
        </div>
        <div>
          <label className={labelCls} htmlFor="pv-leads">
            Leads processados pela IA
          </label>
          <input
            id="pv-leads"
            className={inputCls}
            placeholder="ex.: 1.200+"
            value={data.leadsProcessados}
            onChange={(e) =>
              setData((prev) => ({
                ...prev,
                leadsProcessados: e.target.value,
              }))
            }
          />
        </div>
        <div>
          <label className={labelCls} htmlFor="pv-tempo">
            Tempo médio de resposta
          </label>
          <input
            id="pv-tempo"
            className={inputCls}
            placeholder="ex.: < 30s"
            value={data.tempoRespostaMedio}
            onChange={(e) =>
              setData((prev) => ({
                ...prev,
                tempoRespostaMedio: e.target.value,
              }))
            }
          />
        </div>
      </div>

      <div className="space-y-3 border-t border-white/10 pt-4">
        <p className="text-xs font-semibold uppercase tracking-wide text-navy-100/50">
          Vídeo de demonstração (LP WhatsApp IA)
        </p>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <div className="sm:col-span-2">
            <VideoUrlField
              slot="demo"
              label="URL de embed"
              placeholder="https://www.youtube.com/embed/{ID}"
              urlValue={data.videoDemoUrl}
              uploaded={data.videoDemoUploaded}
              onUrlChange={(value) =>
                setData((prev) => ({ ...prev, videoDemoUrl: value }))
              }
              onUploadedChange={(uploaded) =>
                setData((prev) => ({ ...prev, videoDemoUploaded: uploaded }))
              }
            />
          </div>
          <div>
            <label className={labelCls} htmlFor="pv-video-title">
              Título do player
            </label>
            <input
              id="pv-video-title"
              className={inputCls}
              placeholder="Demonstração LeadForge Flow"
              value={data.videoDemoTitle}
              onChange={(e) =>
                setData((prev) => ({
                  ...prev,
                  videoDemoTitle: e.target.value,
                }))
              }
            />
          </div>
        </div>
        <p className="text-[11px] text-navy-100/40">
          YouTube (&quot;/embed/{"{ID}"}&quot;), Vimeo (player.vimeo.com) ou MP4
          direto. Vazio mantém o placeholder no site.
        </p>
      </div>

      <div className="space-y-3 border-t border-white/10 pt-4">
        <p className="text-xs font-semibold uppercase tracking-wide text-navy-100/50">
          Vídeos da seção &quot;Plataforma em ação&quot; (LP WhatsApp IA)
        </p>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <VideoUrlField
            slot="funil"
            label="Funil de vendas"
            placeholder="https://www.youtube.com/embed/{ID} ou .mp4"
            urlValue={data.videoFunilUrl}
            uploaded={data.videoFunilUploaded}
            onUrlChange={(value) =>
              setData((prev) => ({ ...prev, videoFunilUrl: value }))
            }
            onUploadedChange={(uploaded) =>
              setData((prev) => ({ ...prev, videoFunilUploaded: uploaded }))
            }
          />
          <VideoUrlField
            slot="tarefas"
            label="Tarefas e organização"
            placeholder="https://www.youtube.com/embed/{ID} ou .mp4"
            urlValue={data.videoTarefasUrl}
            uploaded={data.videoTarefasUploaded}
            onUrlChange={(value) =>
              setData((prev) => ({ ...prev, videoTarefasUrl: value }))
            }
            onUploadedChange={(uploaded) =>
              setData((prev) => ({
                ...prev,
                videoTarefasUploaded: uploaded,
              }))
            }
          />
        </div>
        <p className="text-[11px] text-navy-100/40">
          Mesmo formato do vídeo de demonstração acima. Vazio mantém a gravação
          padrão já publicada no site.
        </p>
      </div>

      <div className="space-y-2 border-t border-white/10 pt-4">
        <p className="text-xs font-semibold uppercase tracking-wide text-navy-100/50">
          Notificações do site
        </p>
        <label className="flex items-center gap-2 text-sm text-navy-100/70">
          <input
            type="checkbox"
            checked={data.notifyEmailOnContact}
            onChange={(e) =>
              setData((prev) => ({
                ...prev,
                notifyEmailOnContact: e.target.checked,
              }))
            }
            className="h-4 w-4 rounded border-white/20 bg-navy-950"
          />
          Enviar e-mail quando um formulário de contato for recebido
        </label>
        <p className="text-[11px] text-navy-100/40">
          Desligado ou não, todo formulário sempre cria um card no CRM — isto
          controla só o aviso por e-mail.
        </p>
      </div>

      <ClientLogosSettings />

      {error && <p className="text-xs text-red-400">{error}</p>}

      <div className="flex items-center gap-3 pt-1">
        <button
          type="button"
          onClick={save}
          disabled={saving}
          className="inline-flex items-center gap-2 rounded-lg bg-gradient-to-r from-orange-500 to-orange-400 px-4 py-2 text-sm font-semibold text-white shadow-lg transition-transform hover:scale-[1.03] disabled:opacity-50"
        >
          {saving && <Loader2 className="h-4 w-4 animate-spin" />}
          {saving ? "Salvando..." : "Salvar"}
        </button>
        {saved && (
          <span className="inline-flex items-center gap-1.5 text-xs text-emerald-300">
            <Check className="h-3.5 w-3.5" /> Salvo!
          </span>
        )}
      </div>
    </div>
  );
}
