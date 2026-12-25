"use client";

import { useEffect, useState, type FormEvent } from "react";
import { Check, KeyRound, Loader2, LogOut, Smartphone } from "lucide-react";
import { FaTelegram } from "react-icons/fa";
import { cn } from "@/utils/utils";
import { getSpace } from "@backend/lib/spaces/config";
import {
  connectTelegram,
  fetchTelegramAccounts,
  logoutTelegram,
  submitTelegramPassword,
  telegramStreamUrl,
} from "@backend/lib/telegram/account/client";
import {
  tgErrorText,
  tgStatusInfo,
  type TgAccountList,
  type TgAccountState,
} from "@backend/lib/telegram/account/types";
import { Button } from "@frontend/components/ui/Button";
import { PasswordInput } from "@frontend/components/ui/PasswordInput";
import { QrImage } from "@frontend/components/panel/whatsapp/QrImage";

/** Conexão da conta do Telegram por QR (uma por espaço). Admin. Feature-010.1. */
export function TelegramSettings() {
  const [list, setList] = useState<TgAccountList | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  useEffect(() => {
    fetchTelegramAccounts()
      .then(setList)
      .catch((e: unknown) =>
        setLoadError(
          e instanceof Error ? e.message : "Falha ao carregar o Telegram.",
        ),
      );
  }, []);

  if (loadError) {
    return (
      <p role="alert" className="text-sm text-red-300">
        {loadError}
      </p>
    );
  }
  if (!list) {
    return (
      <div className="flex items-center gap-2 py-4 text-sm text-navy-100/50">
        <Loader2 className="h-4 w-4 animate-spin" /> Carregando…
      </div>
    );
  }
  if (!list.enabled) {
    return (
      <p className="text-sm leading-relaxed text-navy-100/60">
        A integração com o Telegram está desligada no servidor. Para ligar, o
        gateway precisa de <code>TELEGRAM_API_ID</code>,{" "}
        <code>TELEGRAM_API_HASH</code>, <code>TG_SESSION_KEY</code> e{" "}
        <code>TG_ALLOWED_SESSIONS</code> (passo a passo em{" "}
        <code>docs/telegram-ativacao.md</code>).
      </p>
    );
  }
  if (list.sessions.length === 0) {
    return (
      <p className="text-sm text-navy-100/50">
        Nenhuma conta do Telegram liberada para este espaço.
      </p>
    );
  }
  return (
    <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
      {list.sessions.map((state) => (
        <TelegramAccountCard key={state.id} initial={state} />
      ))}
    </div>
  );
}

function TelegramAccountCard({ initial }: { initial: TgAccountState }) {
  const [state, setState] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [password, setPassword] = useState("");
  const [confirmingLogout, setConfirmingLogout] = useState(false);
  const account = state.id;
  const st = tgStatusInfo(state.status);

  // Estado ao vivo: QR renovado, pedido de senha, conexão e revogação.
  useEffect(() => {
    const es = new EventSource(telegramStreamUrl(account));
    es.addEventListener("status", (ev) => {
      try {
        setState(
          (JSON.parse((ev as MessageEvent).data) as { state: TgAccountState })
            .state,
        );
      } catch {
        /* evento malformado: ignora */
      }
    });
    return () => es.close();
  }, [account]);

  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await action();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Falha na operação.");
    } finally {
      setBusy(false);
    }
  };

  const doConnect = () =>
    run(async () => setState(await connectTelegram(account)));

  const doPassword = (e: FormEvent) => {
    e.preventDefault();
    const typed = password;
    setPassword(""); // a senha não fica na tela nem no estado
    void run(async () =>
      setState(await submitTelegramPassword(account, typed)),
    );
  };

  const doLogout = () =>
    run(async () => {
      const result = await logoutTelegram(account);
      setConfirmingLogout(false);
      if (result.hadSession && !result.revoked) {
        setNotice(
          "Sessão apagada daqui, mas o Telegram não confirmou o encerramento. Confira em Telegram → Configurações → Dispositivos.",
        );
      } else if (result.revoked) {
        setNotice("Conta desconectada e sessão revogada no Telegram.");
      }
    });

  const shownError = error ?? (state.error ? tgErrorText(state.error) : null);

  return (
    <div className="rounded-2xl border border-white/10 bg-white/5 p-5">
      <div className="mb-4 flex items-center gap-2.5">
        <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-sky-500/10 text-sky-400">
          <FaTelegram className="h-5 w-5" />
        </span>
        <div className="min-w-0">
          <p className="truncate text-sm font-semibold text-white">
            {getSpace(account).name}
          </p>
          <span className="inline-flex items-center gap-1.5 text-xs">
            <span className={cn("h-2 w-2 rounded-full", st.dot)} />
            <span className={st.text}>{st.label}</span>
          </span>
        </div>
      </div>

      {state.status === "connected" && state.me && (
        <div className="mb-4 flex items-center gap-2 rounded-lg bg-emerald-500/10 px-3 py-2 text-sm text-emerald-200">
          <Check className="h-4 w-4 shrink-0" />
          <span className="truncate">
            {state.me.name}
            {state.me.username && (
              <span className="text-emerald-200/60">
                {" "}
                · @{state.me.username}
              </span>
            )}
          </span>
        </div>
      )}

      {state.status === "qr_ready" && state.qr && (
        <div className="mb-4 flex flex-col items-center gap-3">
          <QrImage value={state.qr} alt="QR code do Telegram" />
          <p className="max-w-[17rem] text-center text-xs leading-relaxed text-navy-100/50">
            No celular:{" "}
            <strong className="text-navy-100/80">
              Telegram → Configurações → Dispositivos → Conectar dispositivo
            </strong>{" "}
            e aponte para o código. Ele se renova sozinho.
          </p>
        </div>
      )}

      {state.status === "password_needed" && (
        <form onSubmit={doPassword} className="mb-4 flex flex-col gap-2">
          <label
            htmlFor={`tg-password-${account}`}
            className="text-xs text-navy-100/70"
          >
            Esta conta tem senha de duas etapas. Digite-a para concluir — ela é
            usada uma vez e não fica salva.
          </label>
          <PasswordInput
            variant="ui"
            id={`tg-password-${account}`}
            autoComplete="off"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            maxLength={256}
            disabled={busy}
            className="border-white/10 bg-navy-900 text-white"
          />
          <Button type="submit" size="sm" disabled={busy || !password}>
            {busy ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <KeyRound className="h-4 w-4" />
            )}
            Confirmar senha
          </Button>
        </form>
      )}

      {state.status === "connecting" && (
        <div className="mb-4 flex items-center justify-center gap-2 py-4 text-sm text-navy-100/50">
          <Loader2 className="h-4 w-4 animate-spin" /> Conectando…
        </div>
      )}

      {shownError && (
        <p role="alert" className="mb-3 text-xs leading-relaxed text-red-300">
          {shownError}
        </p>
      )}
      {notice && (
        <p
          role="status"
          className="mb-3 text-xs leading-relaxed text-navy-100/70"
        >
          {notice}
        </p>
      )}

      {(state.status === "disconnected" ||
        (state.status === "error" && state.error?.retryable !== false)) && (
        <Button
          size="sm"
          className="w-full bg-sky-600 hover:bg-sky-500"
          onClick={doConnect}
          disabled={busy}
        >
          {busy ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : (
            <Smartphone className="h-4 w-4" />
          )}
          {state.status === "error" ? "Tentar de novo" : "Conectar Telegram"}
        </Button>
      )}

      {state.status !== "disconnected" &&
        state.status !== "connecting" &&
        (confirmingLogout ? (
          <div className="mt-2 flex gap-2">
            <Button
              size="sm"
              variant="destructive"
              className="flex-1"
              onClick={doLogout}
              disabled={busy}
            >
              {busy ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <LogOut className="h-4 w-4" />
              )}
              Confirmar
            </Button>
            <Button
              size="sm"
              variant="secondary"
              onClick={() => setConfirmingLogout(false)}
              disabled={busy}
            >
              Voltar
            </Button>
          </div>
        ) : (
          <Button
            size="sm"
            variant="secondary"
            className="mt-2 w-full"
            onClick={() => setConfirmingLogout(true)}
            disabled={busy}
          >
            <LogOut className="h-4 w-4" />
            {state.status === "connected" ? "Desconectar" : "Cancelar e limpar"}
          </Button>
        ))}
    </div>
  );
}
