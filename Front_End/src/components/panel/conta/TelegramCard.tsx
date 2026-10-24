"use client";

import { useEffect, useState } from "react";
import { Loader2, Copy, Check, ExternalLink } from "lucide-react";
import { FaTelegramPlane } from "react-icons/fa";
import { telegramBotLink } from "@backend/lib/telegram/config";

type TelegramStatus = "CONNECTED" | "NOT_CONNECTED" | "PENDING";

/** mm:ss até `expiresAt` — "00:00" quando já passou. */
function formatCountdown(expiresAt: string): string {
  const remainingMs = new Date(expiresAt).getTime() - Date.now();
  const totalSeconds = Math.max(0, Math.floor(remainingMs / 1000));
  const mm = String(Math.floor(totalSeconds / 60)).padStart(2, "0");
  const ss = String(totalSeconds % 60).padStart(2, "0");
  return `${mm}:${ss}`;
}

/**
 * Card "Telegram" na tela Conta (Fase 14) — mesmo padrão visual/estrutural
 * de `SegurancaCard.tsx` (card + estado + ações). Faz o vínculo de identidade
 * (`User.telegramChatId`); por este canal sai, hoje, só o aviso de ausência
 * de atividade (`lib/notificacoes/telegramDispatch.ts`).
 *
 * `botUsername` vem do servidor (`TELEGRAM_BOT_USERNAME`, já validado). Com
 * ele, o card mostra o @ do bot e o link `t.me` que já leva o código no
 * deep link; sem ele, só a instrução genérica.
 */
export function TelegramCard({
  initialStatus,
  initialExpiresAt,
  botUsername,
}: {
  initialStatus: TelegramStatus;
  initialExpiresAt?: string;
  botUsername: string | null;
}) {
  const [status, setStatus] = useState<TelegramStatus>(initialStatus);
  const [code, setCode] = useState<string | null>(null);
  const [expiresAt, setExpiresAt] = useState<string | null>(
    initialExpiresAt ?? null,
  );
  const [countdown, setCountdown] = useState<string>(
    initialExpiresAt ? formatCountdown(initialExpiresAt) : "00:00",
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  // Contagem regressiva — client-only (Date.now()), sem risco de mismatch de
  // hidratação porque o valor inicial (00:00/servidor) só é substituído
  // depois de montar, igual ao truque de ThemeToggle.tsx.
  useEffect(() => {
    if (!expiresAt) return;
    const tick = () => {
      const remaining = formatCountdown(expiresAt);
      setCountdown(remaining);
      if (remaining === "00:00") {
        // Expirou enquanto a tela estava aberta — sem código pra reexibir,
        // volta pro estado "desconectado" (gerar de novo é a única saída).
        setStatus("NOT_CONNECTED");
        setCode(null);
        setExpiresAt(null);
      }
    };
    tick();
    const interval = setInterval(tick, 1000);
    return () => clearInterval(interval);
  }, [expiresAt]);

  const gerarCodigo = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/painel/conta/telegram/codigo", {
        method: "POST",
      });
      const j = await res.json();
      if (!res.ok) throw new Error(j.error || "Falha ao gerar código.");
      setCode(j.code);
      setExpiresAt(j.expiresAt);
      setStatus("PENDING");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Erro.");
    } finally {
      setBusy(false);
    }
  };

  const desconectar = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/painel/conta/telegram/desconectar", {
        method: "POST",
      });
      const j = await res.json();
      if (!res.ok) throw new Error(j.error || "Falha ao desconectar.");
      setStatus("NOT_CONNECTED");
      setCode(null);
      setExpiresAt(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Erro.");
    } finally {
      setBusy(false);
    }
  };

  const copiarCodigo = async () => {
    if (!code) return;
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      /* ignore */
    }
  };

  return (
    <div className="max-w-xl rounded-2xl border border-white/10 bg-white/5 p-6">
      <div className="mb-4 flex items-center gap-3">
        <span
          className={`flex h-10 w-10 items-center justify-center rounded-xl ${
            status === "CONNECTED" ? "bg-sky-500/15" : "bg-white/5"
          }`}
        >
          <FaTelegramPlane
            className={`h-5 w-5 ${
              status === "CONNECTED" ? "text-sky-400" : "text-navy-100/40"
            }`}
          />
        </span>
        <div>
          <h2 className="text-base font-semibold text-white">Telegram</h2>
          <p className="text-xs text-navy-100/50">
            {status === "CONNECTED"
              ? "Telegram conectado. Você recebe aqui o aviso de jornada sem tarefa em andamento."
              : "Conecte para receber no Telegram o aviso de jornada sem tarefa em andamento."}
          </p>
        </div>
      </div>

      {error && (
        <p className="mb-4 rounded-lg bg-red-500/10 px-3 py-2 text-sm text-red-400">
          {error}
        </p>
      )}

      {status === "CONNECTED" && (
        <button
          type="button"
          onClick={desconectar}
          disabled={busy}
          className="inline-flex items-center gap-2 rounded-lg border border-red-500/30 px-4 py-2 text-sm font-medium text-red-300 transition-colors hover:bg-red-500/10 disabled:opacity-50"
        >
          {busy && <Loader2 className="h-4 w-4 animate-spin" />}
          Desconectar
        </button>
      )}

      {status === "NOT_CONNECTED" && (
        <button
          type="button"
          onClick={gerarCodigo}
          disabled={busy}
          className="inline-flex items-center gap-2 rounded-lg bg-gradient-to-r from-sky-500 to-sky-400 px-4 py-2 text-sm font-semibold text-white shadow-lg transition-transform hover:scale-[1.03] disabled:opacity-50"
        >
          {busy ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : (
            <FaTelegramPlane className="h-4 w-4" />
          )}
          Conectar Telegram
        </button>
      )}

      {status === "PENDING" && (
        <div className="space-y-3">
          {code ? (
            <>
              <div>
                <p className="mb-1 text-xs text-navy-100/40">Código:</p>
                <button
                  type="button"
                  onClick={copiarCodigo}
                  className="flex w-full items-center justify-between gap-2 rounded-lg border border-white/10 bg-navy-950/60 px-3 py-2 text-left font-mono text-lg tracking-widest text-white hover:bg-white/5"
                >
                  <span>{code}</span>
                  {copied ? (
                    <Check className="h-4 w-4 shrink-0 text-emerald-400" />
                  ) : (
                    <Copy className="h-4 w-4 shrink-0 text-navy-100/40" />
                  )}
                </button>
              </div>
              <p className="text-xs text-navy-100/50">
                Expira em: <span className="text-white">{countdown}</span>
              </p>
              {botUsername && (
                <a
                  href={telegramBotLink(botUsername, code)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-2 rounded-lg bg-gradient-to-r from-sky-500 to-sky-400 px-4 py-2 text-sm font-semibold text-white shadow-lg transition-transform hover:scale-[1.03]"
                >
                  <FaTelegramPlane className="h-4 w-4" />
                  Abrir no Telegram
                  <ExternalLink className="h-3.5 w-3.5" />
                </a>
              )}
              <p className="text-sm text-navy-100/60">
                {botUsername ? "Ou envie " : "Envie "}
                <span className="font-mono text-white">
                  /vincular {code}
                </span>{" "}
                {botUsername ? (
                  <>
                    para{" "}
                    <a
                      href={telegramBotLink(botUsername)}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="font-medium text-sky-300 hover:text-sky-200"
                    >
                      @{botUsername}
                    </a>{" "}
                    no Telegram.
                  </>
                ) : (
                  "para o bot da LeadForge no Telegram."
                )}
              </p>
            </>
          ) : (
            <p className="text-sm text-navy-100/60">
              Há um código pendente (expira em {countdown}), mas ele só pode ser
              exibido uma vez. Gere um novo pra continuar.
            </p>
          )}
          <button
            type="button"
            onClick={gerarCodigo}
            disabled={busy}
            className="inline-flex items-center gap-2 rounded-lg border border-white/15 px-4 py-2 text-sm font-medium text-navy-100/70 transition-colors hover:bg-white/5 hover:text-white disabled:opacity-50"
          >
            {busy && <Loader2 className="h-4 w-4 animate-spin" />}
            Gerar novo código
          </button>
        </div>
      )}
    </div>
  );
}
