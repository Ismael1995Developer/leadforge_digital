"use client";

import { useEffect, useState } from "react";
import {
  AlertTriangle,
  Check,
  Loader2,
  LogOut,
  RefreshCw,
  ShieldAlert,
  Smartphone,
} from "lucide-react";
import { FaWhatsapp } from "react-icons/fa";
import { cn } from "@/utils/utils";
import type { SpaceId } from "@backend/lib/spaces/config";
import {
  fetchAccountConfig,
  resyncAccount,
  saveAccountConfig,
} from "@backend/lib/whatsapp/client";
import { sessionErrorMessage, statusInfo } from "@backend/lib/whatsapp/ui";
import { QrImage } from "@frontend/components/panel/whatsapp/QrImage";
import { useWhatsApp } from "@frontend/components/panel/whatsapp/WhatsAppProvider";

const INPUT_CLS =
  "w-full rounded-lg border border-white/10 bg-navy-900 px-3 py-2 text-sm text-white placeholder:text-navy-100/30 focus:border-emerald-500/50 focus:outline-none";

/** Conexão + configuração dos números de WhatsApp (uma conta por espaço). Admin. */
export function WhatsAppSettings() {
  const { accountIds } = useWhatsApp();

  if (accountIds.length === 0) {
    return (
      <p className="text-sm text-navy-100/50">
        Nenhuma conta de WhatsApp disponível para o seu acesso.
      </p>
    );
  }

  return (
    <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
      {accountIds.map((id) => (
        <AccountCard key={id} account={id} />
      ))}
    </div>
  );
}

function AccountCard({ account }: { account: SpaceId }) {
  const { labelOf, statusOf, phoneOf, qrOf, errorOf, connect, reset, logout } =
    useWhatsApp();
  const status = statusOf(account);
  const qr = qrOf(account);
  const phone = phoneOf(account);
  const sessionError = errorOf(account);
  const st = statusInfo(status);
  const [busy, setBusy] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmingLogout, setConfirmingLogout] = useState(false);
  const [confirmingReset, setConfirmingReset] = useState(false);
  const [resyncing, setResyncing] = useState(false);
  const [resyncDone, setResyncDone] = useState(false);

  // Um reset em andamento (no gateway ou disparado daqui) bloqueia os botões,
  // para dois cliques não virarem dois fluxos.
  const isResetting = resetting || status === "resetting";
  // Só gira o spinner enquanto existe tentativa viva. Em `error` a conexão
  // parou de verdade — mostrar "Conectando…" ali era a tela travada.
  const isPending = status === "connecting" || (status === "qr_ready" && !qr);
  const errorText = sessionError
    ? sessionErrorMessage(sessionError)
    : (error ?? null);

  const doConnect = async () => {
    setBusy(true);
    setError(null);
    try {
      await connect(account);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Falha ao conectar.");
    } finally {
      setBusy(false);
    }
  };

  const doReset = async () => {
    if (isResetting) return; // clique repetido durante o reset
    setResetting(true);
    setError(null);
    try {
      await reset(account);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Falha ao resetar a sessão.");
    } finally {
      setResetting(false);
      setConfirmingReset(false);
    }
  };

  const doLogout = async () => {
    setBusy(true);
    try {
      await logout(account);
    } finally {
      setBusy(false);
      setConfirmingLogout(false);
    }
  };

  const doResync = async () => {
    setResyncing(true);
    setResyncDone(false);
    setError(null);
    try {
      await resyncAccount(account);
      setResyncDone(true);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Falha ao ressincronizar.");
    } finally {
      setResyncing(false);
    }
  };

  return (
    <div className="rounded-2xl border border-white/10 bg-white/5 p-5">
      <div className="mb-4 flex items-center gap-2.5">
        <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-emerald-500/10 text-emerald-400">
          <FaWhatsapp className="h-5 w-5" />
        </span>
        <div className="min-w-0">
          <p className="truncate text-sm font-semibold text-white">
            {labelOf(account)}
          </p>
          <span className="inline-flex items-center gap-1.5 text-xs">
            <span className={cn("h-2 w-2 rounded-full", st.dot)} />
            <span className={st.text}>{st.label}</span>
            {phone && status === "connected" && (
              <span className="text-navy-100/40">· {phone}</span>
            )}
          </span>
        </div>
      </div>

      {status === "connected" ? (
        confirmingLogout ? (
          <div className="flex gap-2">
            <button
              type="button"
              onClick={doLogout}
              disabled={busy}
              className="flex flex-1 items-center justify-center gap-2 rounded-lg bg-red-500/90 px-3 py-2 text-sm font-medium text-white transition-colors hover:bg-red-500 disabled:opacity-60"
            >
              {busy ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <LogOut className="h-4 w-4" />
              )}
              Confirmar
            </button>
            <button
              type="button"
              onClick={() => setConfirmingLogout(false)}
              disabled={busy}
              className="rounded-lg border border-white/10 px-3 py-2 text-sm text-navy-100/70 transition-colors hover:bg-white/5 hover:text-white"
            >
              Cancelar
            </button>
          </div>
        ) : (
          <div className="flex flex-col gap-2">
            <button
              type="button"
              onClick={() => setConfirmingLogout(true)}
              className="flex w-full items-center justify-center gap-2 rounded-lg border border-white/10 px-4 py-2 text-sm font-medium text-navy-100/70 transition-colors hover:bg-white/5 hover:text-white"
            >
              <LogOut className="h-4 w-4" />
              Desconectar número
            </button>
            <button
              type="button"
              onClick={doResync}
              disabled={resyncing}
              className="flex w-full items-center justify-center gap-2 rounded-lg border border-white/10 px-3 py-2 text-xs font-medium text-navy-100/50 transition-colors hover:bg-white/5 hover:text-navy-100/80 disabled:opacity-60"
            >
              {resyncing ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <RefreshCw className="h-3.5 w-3.5" />
              )}
              {resyncDone
                ? "Histórico ressincronizado"
                : "Ressincronizar histórico"}
            </button>
          </div>
        )
      ) : status === "qr_ready" && qr ? (
        <div className="flex flex-col items-center gap-3">
          <QrImage value={qr} size={200} />
          <p className="max-w-[17rem] text-center text-xs leading-relaxed text-navy-100/50">
            No celular:{" "}
            <strong className="text-navy-100/80">
              WhatsApp → Aparelhos conectados → Conectar aparelho
            </strong>{" "}
            e aponte para o código. Ele renova sozinho.
          </p>
        </div>
      ) : isResetting ? (
        <div className="flex items-center justify-center gap-2 py-6 text-sm text-navy-100/50">
          <Loader2 className="h-4 w-4 animate-spin" />
          Resetando a sessão e gerando um novo QR…
        </div>
      ) : isPending ? (
        <div className="flex items-center justify-center gap-2 py-6 text-sm text-navy-100/50">
          <Loader2 className="h-4 w-4 animate-spin" />
          Iniciando conexão…
        </div>
      ) : (
        <button
          type="button"
          onClick={doConnect}
          disabled={busy || isResetting}
          className="flex w-full items-center justify-center gap-2 rounded-lg bg-gradient-to-br from-emerald-500 to-emerald-600 px-4 py-2.5 text-sm font-semibold text-white shadow-lg transition-transform hover:scale-[1.01] active:scale-95 disabled:opacity-60"
        >
          {busy ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : (
            <Smartphone className="h-4 w-4" />
          )}
          {status === "error"
            ? "Tentar conectar de novo"
            : "Conectar por QR code"}
        </button>
      )}

      {/* O reset continua disponível depois de um erro — é justamente a saída
          de um 405 (credenciais apagadas + QR novo). */}
      {status !== "connected" &&
        (confirmingReset ? (
          <div className="mt-3 flex gap-2">
            <button
              type="button"
              onClick={doReset}
              disabled={isResetting}
              className="flex flex-1 items-center justify-center gap-2 rounded-lg bg-red-500/90 px-3 py-2 text-sm font-medium text-white transition-colors hover:bg-red-500 disabled:opacity-60"
            >
              {isResetting ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <RefreshCw className="h-4 w-4" />
              )}
              Confirmar reset
            </button>
            <button
              type="button"
              onClick={() => setConfirmingReset(false)}
              disabled={isResetting}
              className="rounded-lg border border-white/10 px-3 py-2 text-sm text-navy-100/70 transition-colors hover:bg-white/5 hover:text-white disabled:opacity-60"
            >
              Cancelar
            </button>
          </div>
        ) : (
          <button
            type="button"
            onClick={() => setConfirmingReset(true)}
            disabled={isResetting}
            className="mt-3 flex w-full items-center justify-center gap-2 rounded-lg border border-white/10 px-3 py-2 text-xs font-medium text-navy-100/50 transition-colors hover:bg-white/5 hover:text-navy-100/80 disabled:opacity-60"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Travado ou não conecta? Resetar sessão e gerar novo QR
          </button>
        ))}

      {errorText && (
        <p className="mt-3 flex items-start gap-2 rounded-lg bg-red-500/10 px-3 py-2 text-xs leading-relaxed text-red-300">
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <span>{errorText}</span>
        </p>
      )}

      <p className="mt-3 flex items-center gap-1.5 text-[11px] text-navy-100/30">
        <ShieldAlert className="h-3.5 w-3.5 shrink-0" />
        Use um número dedicado ao atendimento (risco de bloqueio).
      </p>

      <AccountConfigForm account={account} />
    </div>
  );
}

/** Nome exibido + resposta automática da conta. */
function AccountConfigForm({ account }: { account: SpaceId }) {
  const [loaded, setLoaded] = useState(false);
  const [displayName, setDisplayName] = useState("");
  const [autoReply, setAutoReply] = useState(false);
  const [autoReplyText, setAutoReplyText] = useState("");
  const [notify, setNotify] = useState(true);
  const [sendPaused, setSendPaused] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    let active = true;
    fetchAccountConfig(account)
      .then((c) => {
        if (!active) return;
        setDisplayName(c.displayName ?? "");
        setAutoReply(c.autoReply);
        setAutoReplyText(c.autoReplyText ?? "");
        setNotify(c.notify);
        setSendPaused(c.sendPaused === true);
        setLoaded(true);
      })
      .catch(() => active && setLoaded(true));
    return () => {
      active = false;
    };
  }, [account]);

  const save = async () => {
    setSaving(true);
    setSaved(false);
    try {
      await saveAccountConfig(account, {
        displayName,
        autoReply,
        autoReplyText,
        notify,
        sendPaused,
      });
      setSaved(true);
      setTimeout(() => setSaved(false), 2000);
    } catch {
      /* silencioso */
    } finally {
      setSaving(false);
    }
  };

  if (!loaded) return null;

  return (
    <div className="mt-4 space-y-3 border-t border-white/10 pt-4">
      <div>
        <label className="mb-1 block text-[11px] font-medium text-navy-100/50">
          Nome exibido
        </label>
        <input
          value={displayName}
          onChange={(e) => setDisplayName(e.target.value)}
          placeholder="Ex.: Atendimento LeadForge"
          maxLength={40}
          className={INPUT_CLS}
        />
      </div>

      <label className="flex cursor-pointer items-center gap-2 text-sm text-white">
        <input
          type="checkbox"
          checked={notify}
          onChange={(e) => setNotify(e.target.checked)}
          className="h-4 w-4 accent-emerald-500"
        />
        Notificações no navegador
      </label>

      <div>
        <label className="flex cursor-pointer items-center gap-2 text-sm text-white">
          <input
            type="checkbox"
            checked={autoReply}
            onChange={(e) => setAutoReply(e.target.checked)}
            className="h-4 w-4 accent-emerald-500"
          />
          Resposta automática
        </label>
        {autoReply && (
          <textarea
            value={autoReplyText}
            onChange={(e) => setAutoReplyText(e.target.value)}
            rows={2}
            maxLength={1000}
            placeholder="Mensagem enviada automaticamente a quem chamar"
            className={`mt-2 ${INPUT_CLS} resize-none`}
          />
        )}
        <p className="mt-1 text-[11px] text-navy-100/30">
          Enviada 1× por conversa a cada 6h, só em conversas individuais.
        </p>
      </div>

      <div
        className={
          sendPaused
            ? "rounded-lg border border-amber-500/30 bg-amber-500/10 p-3"
            : undefined
        }
      >
        <label className="flex cursor-pointer items-center gap-2 text-sm text-white">
          <input
            type="checkbox"
            checked={sendPaused}
            onChange={(e) => setSendPaused(e.target.checked)}
            className="h-4 w-4 accent-amber-500"
          />
          Pausar envios desta conta
        </label>
        <p className="mt-1 text-[11px] text-navy-100/40">
          Nada sai por este número: painel, agentes de IA, fluxos, resposta
          automática e ausência são recusados. Receber mensagens continua normal
          e as outras contas não são afetadas. O que for recusado não é enviado
          depois.
        </p>
        {sendPaused && (
          <p className="mt-2 text-xs font-medium text-amber-200">
            Envio pausado — lembre de retomar quando o atendimento voltar.
          </p>
        )}
      </div>

      <button
        type="button"
        onClick={save}
        disabled={saving}
        className="inline-flex items-center gap-2 rounded-lg bg-white/10 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-white/15 disabled:opacity-50"
      >
        {saving ? (
          <Loader2 className="h-4 w-4 animate-spin" />
        ) : saved ? (
          <Check className="h-4 w-4 text-emerald-300" />
        ) : null}
        {saved ? "Salvo" : "Salvar configurações"}
      </button>
    </div>
  );
}
