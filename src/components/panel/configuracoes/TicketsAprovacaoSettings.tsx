"use client";

import { useEffect, useState } from "react";
import { Check, History, Loader2, ShieldCheck, ShieldOff } from "lucide-react";

const inputCls =
  "w-full rounded-lg border border-white/10 bg-navy-950/60 px-3 py-2 text-sm text-white placeholder:text-navy-100/30 focus:border-orange-400/60 focus:outline-none focus:ring-1 focus:ring-orange-400/40";
const labelCls = "mb-1 block text-xs font-medium text-navy-100/60";

type Mode = "LEGACY_EXPOSURE" | "REQUIRED" | "DISABLED";

interface ConfigDTO {
  primaryEmail: string | null;
  primaryName: string | null;
  secondaryEmail: string | null;
  secondaryName: string | null;
  responseDeadlineHours: number;
  requireExternalApproval: boolean;
}

/**
 * Exigir (ou não) aprovação externa dos chamados deste espaço.
 *
 * São TRÊS estados, não dois, e a diferença importa na tela: um espaço que
 * nunca foi configurado (`LEGACY_EXPOSURE`) não escolheu dispensar
 * aprovação — ele apenas não escolheu nada, e segue o comportamento
 * anterior, em que só o limite de exposição decide. Mostrar isso como
 * "desativado" faria o dono da conta achar que alguém desligou o controle.
 *
 * O limite de exposição continua valendo NAS TRÊS opções: desativar a
 * aprovação dispensa o aval operacional, nunca a autorização financeira.
 * O texto abaixo diz isso explicitamente porque é a leitura errada mais
 * provável de quem clica em "Não exigir".
 */
export function TicketsAprovacaoSettings() {
  const [mode, setMode] = useState<Mode>("LEGACY_EXPOSURE");
  const [exigir, setExigir] = useState(false);
  const [config, setConfig] = useState<ConfigDTO | null>(null);
  const [primaryEmail, setPrimaryEmail] = useState("");
  const [secondaryEmail, setSecondaryEmail] = useState("");
  const [prazo, setPrazo] = useState(48);

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetch("/api/painel/tickets/aprovadores")
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => {
        if (!j) return;
        setMode(j.mode as Mode);
        setExigir(j.mode === "REQUIRED");
        const c = j.config as ConfigDTO | null;
        setConfig(c);
        setPrimaryEmail(c?.primaryEmail ?? "");
        setSecondaryEmail(c?.secondaryEmail ?? "");
        setPrazo(c?.responseDeadlineHours ?? 48);
      })
      .finally(() => setLoading(false));
  }, []);

  const save = async () => {
    setSaving(true);
    setError(null);
    setSaved(false);
    try {
      const res = await fetch("/api/painel/tickets/aprovadores", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          requireExternalApproval: exigir,
          primaryEmail: primaryEmail.trim(),
          secondaryEmail: secondaryEmail.trim() || null,
          responseDeadlineHours: prazo,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Erro ao salvar");
      setMode(json.mode as Mode);
      setConfig(json.config as ConfigDTO);
      setSaved(true);
      setTimeout(() => setSaved(false), 2500);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Erro ao salvar");
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return <p className="text-sm text-navy-100/40">Carregando...</p>;
  }

  // Exigir aprovação sem ter para quem mandar deixaria todo chamado
  // faturável parado esperando um e-mail que nunca sai. O servidor recusa de
  // qualquer jeito; desabilitar aqui é para a pessoa entender ANTES de tentar.
  const semAprovador = !primaryEmail.trim().includes("@");
  const bloqueado = exigir && semAprovador;

  return (
    <div className="max-w-xl space-y-5 rounded-2xl border border-white/10 bg-white/5 p-5">
      {mode === "LEGACY_EXPOSURE" && (
        <div className="flex items-start gap-2 rounded-lg border border-sky-400/30 bg-sky-400/10 p-3">
          <History className="mt-0.5 h-4 w-4 shrink-0 text-sky-300" />
          <p className="text-xs text-sky-100">
            <strong>Comportamento herdado.</strong> Este espaço nunca foi
            configurado, então vale a regra original: o chamado só vai ao
            solicitante quando o valor passa do limite de exposição em aberto.
            Salvar abaixo passa a valer a sua escolha.
          </p>
        </div>
      )}

      <fieldset className="space-y-2">
        <legend className="mb-2 text-xs font-medium text-navy-100/60">
          Chamados faturáveis deste espaço
        </legend>

        <label className="flex cursor-pointer items-start gap-2.5 rounded-lg border border-white/10 p-3 hover:bg-white/5">
          <input
            type="radio"
            name="exigir-aprovacao"
            checked={exigir}
            onChange={() => setExigir(true)}
            className="mt-0.5 h-4 w-4 accent-orange-500"
          />
          <span>
            <span className="flex items-center gap-1.5 text-sm text-white">
              <ShieldCheck className="h-4 w-4 text-emerald-300" />
              Exigir aprovação do solicitante
            </span>
            <span className="mt-0.5 block text-xs text-navy-100/50">
              Todo chamado com cobrança espera o aval antes de entrar na fila,
              mesmo abaixo do limite.
            </span>
          </span>
        </label>

        <label className="flex cursor-pointer items-start gap-2.5 rounded-lg border border-white/10 p-3 hover:bg-white/5">
          <input
            type="radio"
            name="exigir-aprovacao"
            checked={!exigir}
            onChange={() => setExigir(false)}
            className="mt-0.5 h-4 w-4 accent-orange-500"
          />
          <span>
            <span className="flex items-center gap-1.5 text-sm text-white">
              <ShieldOff className="h-4 w-4 text-navy-100/60" />
              Não exigir — liberar após a triagem
            </span>
            <span className="mt-0.5 block text-xs text-navy-100/50">
              A triagem libera direto para a fila e o solicitante recebe só um
              aviso do que foi analisado.
            </span>
          </span>
        </label>
      </fieldset>

      {/* A leitura errada mais provável de "Não exigir". Dizer isso aqui
          custa uma linha; descobrir depois custa um limite furado. */}
      <p className="rounded-lg border border-white/10 bg-navy-950/40 p-3 text-xs text-navy-100/60">
        Em qualquer das duas opções, um chamado que passa do{" "}
        <strong className="text-navy-100/80">
          limite de exposição em aberto
        </strong>{" "}
        continua esperando autorização. Desativar dispensa o aval de rotina, não
        o controle financeiro.
      </p>

      <div className="space-y-3">
        <div>
          <label className={labelCls} htmlFor="aprovador-principal">
            Aprovador principal (e-mail){exigir ? " *" : ""}
          </label>
          <input
            id="aprovador-principal"
            type="email"
            autoComplete="off"
            placeholder="responsavel@cliente.com.br"
            className={inputCls}
            value={primaryEmail}
            onChange={(e) => setPrimaryEmail(e.target.value)}
          />
          {bloqueado && (
            <p className="mt-1 text-xs text-amber-300">
              Cadastre o aprovador antes de exigir aprovação — sem ele, todo
              chamado faturável ficaria parado sem ninguém ser avisado.
            </p>
          )}
        </div>

        <div>
          <label className={labelCls} htmlFor="aprovador-secundario">
            Aprovador secundário (opcional)
          </label>
          <input
            id="aprovador-secundario"
            type="email"
            autoComplete="off"
            placeholder="diretor@cliente.com.br"
            className={inputCls}
            value={secondaryEmail}
            onChange={(e) => setSecondaryEmail(e.target.value)}
          />
          <p className="mt-1 text-xs text-navy-100/40">
            Recebe o pedido quando o principal não responde no prazo. Sem ele,
            não há encaminhamento — e isso é uma escolha válida.
          </p>
        </div>

        <div>
          <label className={labelCls} htmlFor="aprovador-prazo">
            Prazo de resposta (horas úteis)
          </label>
          <input
            id="aprovador-prazo"
            type="number"
            min={1}
            max={720}
            className={inputCls}
            value={prazo}
            onChange={(e) =>
              setPrazo(Math.min(720, Math.max(1, Number(e.target.value) || 1)))
            }
          />
          <p className="mt-1 text-xs text-navy-100/40">
            Contado no horário de atendimento configurado na aba Jornada.
          </p>
        </div>
      </div>

      {/* Mudar a configuração vale do próximo chamado em diante. Quem espera
          o contrário mexe aqui achando que resolve uma pendência de hoje. */}
      <p className="text-xs text-navy-100/40">
        A mudança vale para as próximas triagens. Cada pedido de aprovação já
        enviado guarda o prazo e o aprovador secundário com que foi emitido:
        alterar o prazo, trocar ou remover o secundário não adianta, adia nem
        redireciona esses pedidos. Os que já foram liberados não voltam atrás.
      </p>

      {error && <p className="text-xs text-red-400">{error}</p>}

      <div className="flex items-center gap-3 pt-1">
        <button
          type="button"
          onClick={save}
          disabled={saving || bloqueado}
          className="inline-flex items-center gap-2 rounded-lg bg-gradient-to-r from-orange-500 to-orange-400 px-4 py-2 text-sm font-semibold text-white shadow-lg transition-transform hover:scale-[1.03] disabled:opacity-50 disabled:hover:scale-100"
        >
          {saving && <Loader2 className="h-4 w-4 animate-spin" />}
          {saving ? "Salvando..." : "Salvar"}
        </button>
        {saved && (
          <span className="inline-flex items-center gap-1.5 text-xs text-emerald-300">
            <Check className="h-3.5 w-3.5" /> Salvo!
          </span>
        )}
        {config && !saved && (
          <span className="text-xs text-navy-100/40">
            {config.requireExternalApproval
              ? "Hoje: exigindo aprovação."
              : "Hoje: liberando após a triagem."}
          </span>
        )}
      </div>
    </div>
  );
}
