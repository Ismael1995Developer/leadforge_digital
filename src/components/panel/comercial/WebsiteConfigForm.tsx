"use client";

import { useEffect, useState } from "react";
import { Check, Loader2, Globe } from "lucide-react";
import type { ProvaSocialStatsDTO } from "@/lib/provaSocial/types";
import { ClientLogosSettings } from "./ClientLogosSettings";

const inputCls =
  "w-full rounded-lg border border-white/10 bg-navy-950/60 px-3 py-2 text-sm text-white placeholder:text-navy-100/30 focus:border-orange-400/60 focus:outline-none focus:ring-1 focus:ring-orange-400/40";
const labelCls = "mb-1 block text-xs font-medium text-navy-100/60";

const EMPTY: ProvaSocialStatsDTO = {
  negociosAtendidos: "",
  leadsProcessados: "",
  tempoRespostaMedio: "",
  videoDemoUrl: "",
  videoDemoTitle: "",
  videoFunilUrl: "",
  videoTarefasUrl: "",
  notifyEmailOnContact: true,
};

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
            <label className={labelCls} htmlFor="pv-video-url">
              URL de embed
            </label>
            <input
              id="pv-video-url"
              className={inputCls}
              placeholder="https://www.youtube.com/embed/{ID}"
              value={data.videoDemoUrl}
              onChange={(e) =>
                setData((prev) => ({ ...prev, videoDemoUrl: e.target.value }))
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
          <div>
            <label className={labelCls} htmlFor="pv-video-funil">
              Funil de vendas
            </label>
            <input
              id="pv-video-funil"
              className={inputCls}
              placeholder="https://www.youtube.com/embed/{ID} ou .mp4"
              value={data.videoFunilUrl}
              onChange={(e) =>
                setData((prev) => ({ ...prev, videoFunilUrl: e.target.value }))
              }
            />
          </div>
          <div>
            <label className={labelCls} htmlFor="pv-video-tarefas">
              Tarefas e organização
            </label>
            <input
              id="pv-video-tarefas"
              className={inputCls}
              placeholder="https://www.youtube.com/embed/{ID} ou .mp4"
              value={data.videoTarefasUrl}
              onChange={(e) =>
                setData((prev) => ({
                  ...prev,
                  videoTarefasUrl: e.target.value,
                }))
              }
            />
          </div>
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
