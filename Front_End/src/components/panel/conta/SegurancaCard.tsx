"use client";

import { useState } from "react";
import { startSocialAccountFlow } from "./social-account-client";
import { PasswordInput } from "@/components/ui/PasswordInput";
import {
  ShieldCheck,
  ShieldOff,
  Loader2,
  Copy,
  Check,
  Download,
  KeyRound,
} from "lucide-react";

type Step = "view" | "setup" | "codes";

const inputCls =
  "w-full rounded-lg border border-white/10 bg-navy-950/60 px-3 py-2 text-sm text-white placeholder:text-navy-100/30 focus:border-orange-400/60 focus:outline-none focus:ring-1 focus:ring-orange-400/40";

export function SegurancaCard({
  enabled: initialEnabled,
  backupCount,
  onEnabledChange,
  hasPassword = true,
  reauth = null,
}: {
  email: string;
  enabled: boolean;
  backupCount: number;
  /** Avisa a tela que depende do 2FA (o cadastro libera a organização). */
  onEnabledChange?: (enabled: boolean) => void;
  /**
   * Feature-076.6: conta só social não tem senha; desligar o 2FA pede um novo
   * login no provedor vinculado (`reauth`) e o código.
   */
  hasPassword?: boolean;
  reauth?: {
    provider: "google" | "microsoft";
    label: string;
    /** Já reautenticou neste navegador (ticket válido). */
    done: boolean;
    returnTo: string;
  } | null;
}) {
  const [enabled, setEnabled] = useState(initialEnabled);
  // A prop é a leitura do servidor; depois de ativar, os códigos novos valem.
  const [remaining, setRemaining] = useState(backupCount);
  const [step, setStep] = useState<Step>("view");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // setup
  const [qr, setQr] = useState<string | null>(null);
  const [secret, setSecret] = useState<string>("");
  const [token, setToken] = useState("");
  const [secretCopied, setSecretCopied] = useState(false);

  // backup codes
  const [codes, setCodes] = useState<string[]>([]);
  const [codesCopied, setCodesCopied] = useState(false);

  // disable
  const [disabling, setDisabling] = useState(false);
  const [password, setPassword] = useState("");
  const [disableCode, setDisableCode] = useState("");

  const startSetup = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/painel/conta/2fa/setup", {
        method: "POST",
      });
      const j = await res.json();
      if (!res.ok) throw new Error(j.error || "Falha ao iniciar.");
      setQr(j.qr);
      setSecret(j.secret);
      setToken("");
      setStep("setup");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Erro.");
    } finally {
      setBusy(false);
    }
  };

  const confirmEnable = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/painel/conta/2fa/enable", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token }),
      });
      const j = await res.json();
      if (!res.ok) throw new Error(j.error || "Código inválido.");
      setCodes(j.backupCodes ?? []);
      setRemaining((j.backupCodes ?? []).length);
      setStep("codes");
      setEnabled(true);
      onEnabledChange?.(true);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Erro.");
    } finally {
      setBusy(false);
    }
  };

  const confirmDisable = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/painel/conta/2fa/disable", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          hasPassword ? { password, code: disableCode } : { code: disableCode },
        ),
      });
      const j = await res.json();
      if (!res.ok)
        throw new Error(j.error || "Não foi possível desativar a verificação.");
      setEnabled(false);
      setRemaining(0);
      onEnabledChange?.(false);
      setDisabling(false);
      setPassword("");
      setDisableCode("");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Erro.");
    } finally {
      setBusy(false);
    }
  };

  const copySecret = async () => {
    try {
      await navigator.clipboard.writeText(secret);
      setSecretCopied(true);
      setTimeout(() => setSecretCopied(false), 1500);
    } catch {
      /* ignore */
    }
  };

  const copyCodes = async () => {
    try {
      await navigator.clipboard.writeText(codes.join("\n"));
      setCodesCopied(true);
      setTimeout(() => setCodesCopied(false), 1500);
    } catch {
      /* ignore */
    }
  };

  const downloadCodes = () => {
    const blob = new Blob(
      [`Códigos de backup — LeadForge OS\n\n${codes.join("\n")}\n`],
      { type: "text/plain" },
    );
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "leadforge-codigos-backup.txt";
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="max-w-xl rounded-2xl border border-white/10 bg-white/5 p-6">
      <div className="mb-4 flex items-center gap-3">
        <span
          className={`flex h-10 w-10 items-center justify-center rounded-xl ${
            enabled ? "bg-emerald-500/15" : "bg-white/5"
          }`}
        >
          {enabled ? (
            <ShieldCheck className="h-5 w-5 text-emerald-400" />
          ) : (
            <ShieldOff className="h-5 w-5 text-navy-100/40" />
          )}
        </span>
        <div>
          <h2 className="text-base font-semibold text-white">
            Verificação em duas etapas
          </h2>
          {/* /60 = 5,4:1 sobre o cartão (a /50 dava 4,2:1, abaixo do AA). */}
          <p className="text-xs text-navy-100/60">
            {enabled
              ? "Ativada — o login pede um código do app autenticador."
              : "Proteja sua conta com um código além da senha."}
          </p>
        </div>
      </div>

      {error && (
        <p className="mb-4 rounded-lg bg-red-500/10 px-3 py-2 text-sm text-red-400">
          {error}
        </p>
      )}

      {/* VIEW */}
      {step === "view" && (
        <div className="space-y-3">
          {enabled ? (
            <>
              <p className="text-sm text-navy-100/60">
                Você tem <strong className="text-white">{remaining}</strong>{" "}
                código(s) de backup restante(s).
              </p>
              {!disabling ? (
                <button
                  type="button"
                  onClick={() => {
                    setDisabling(true);
                    setError(null);
                  }}
                  className="inline-flex items-center gap-2 rounded-lg border border-red-500/30 px-4 py-2 text-sm font-medium text-red-300 transition-colors hover:bg-red-500/10"
                >
                  <ShieldOff className="h-4 w-4" />
                  Desativar
                </button>
              ) : (
                <div className="space-y-2 rounded-lg border border-white/10 p-3">
                  <p className="text-xs text-navy-100/60">
                    {hasPassword
                      ? "Confirme a senha e um código do autenticador ou de backup."
                      : `Confirme com ${reauth?.label ?? "o provedor"} e informe um código do autenticador ou de backup.`}
                  </p>
                  {hasPassword ? (
                    <PasswordInput
                      className={inputCls}
                      aria-label="Sua senha"
                      placeholder="Sua senha"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      autoComplete="current-password"
                    />
                  ) : reauth?.done ? (
                    <p className="text-xs text-emerald-300">
                      Identidade confirmada.
                    </p>
                  ) : (
                    <button
                      type="button"
                      disabled={busy || !reauth}
                      onClick={async () => {
                        if (!reauth) return;
                        setBusy(true);
                        setError(null);
                        const r = await startSocialAccountFlow({
                          provider: reauth.provider,
                          finalidade: "reautenticar",
                          returnTo: reauth.returnTo,
                        });
                        if (!r.ok) {
                          setError(r.error);
                          setBusy(false);
                        }
                      }}
                      className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-white/15 px-3 py-1.5 text-xs font-medium text-navy-100/80 hover:bg-white/5 hover:text-white disabled:opacity-50"
                    >
                      Confirmar com {reauth?.label ?? "o provedor"}
                    </button>
                  )}
                  <input
                    className={inputCls}
                    placeholder="Código"
                    value={disableCode}
                    onChange={(e) => setDisableCode(e.target.value)}
                    autoComplete="one-time-code"
                    inputMode="text"
                  />
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={confirmDisable}
                      disabled={
                        busy ||
                        (hasPassword ? !password : !reauth?.done) ||
                        !disableCode.trim()
                      }
                      className="inline-flex items-center gap-1.5 rounded-lg bg-red-500/80 px-3 py-1.5 text-xs font-semibold text-white hover:bg-red-500 disabled:opacity-50"
                    >
                      {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                      Desativar 2FA
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setDisabling(false);
                        setPassword("");
                      }}
                      className="rounded-lg px-3 py-1.5 text-xs text-navy-100/60 hover:text-white"
                    >
                      Cancelar
                    </button>
                  </div>
                </div>
              )}
            </>
          ) : (
            <button
              type="button"
              onClick={startSetup}
              disabled={busy}
              className="inline-flex items-center gap-2 rounded-lg bg-gradient-to-r from-orange-500 to-orange-400 px-4 py-2 text-sm font-semibold text-white shadow-lg transition-transform hover:scale-[1.03] disabled:opacity-50"
            >
              {busy ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <ShieldCheck className="h-4 w-4" />
              )}
              Ativar 2FA
            </button>
          )}
        </div>
      )}

      {/* SETUP */}
      {step === "setup" && (
        <div className="space-y-4">
          <ol className="space-y-1 text-sm text-navy-100/60">
            <li>
              1. Abra seu app autenticador (Google Authenticator, Authy...).
            </li>
            <li>2. Escaneie o QR Code abaixo (ou digite o código manual).</li>
            <li>3. Informe o código de 6 dígitos gerado.</li>
          </ol>

          {qr && (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={qr}
              alt="QR Code 2FA"
              className="mx-auto h-44 w-44 rounded-lg bg-white p-2"
            />
          )}

          <div>
            <p className="mb-1 text-xs text-navy-100/60">Código manual:</p>
            <button
              type="button"
              onClick={copySecret}
              className="flex w-full items-center justify-between gap-2 rounded-lg border border-white/10 bg-navy-950/60 px-3 py-2 text-left font-mono text-xs text-navy-100/80 hover:bg-white/5"
            >
              <span className="break-all">{secret}</span>
              {secretCopied ? (
                <Check className="h-4 w-4 shrink-0 text-emerald-400" />
              ) : (
                <Copy className="h-4 w-4 shrink-0 text-navy-100/40" />
              )}
            </button>
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-navy-100/60">
              Código do app
            </label>
            <input
              inputMode="numeric"
              autoComplete="one-time-code"
              className={inputCls}
              placeholder="000000"
              value={token}
              onChange={(e) => setToken(e.target.value)}
            />
          </div>

          <div className="flex gap-2">
            <button
              type="button"
              onClick={confirmEnable}
              disabled={busy || token.length < 6}
              className="inline-flex items-center gap-1.5 rounded-lg bg-gradient-to-r from-orange-500 to-orange-400 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
            >
              {busy && <Loader2 className="h-4 w-4 animate-spin" />}
              Confirmar e ativar
            </button>
            <button
              type="button"
              onClick={() => {
                setStep("view");
                setError(null);
              }}
              className="rounded-lg px-4 py-2 text-sm text-navy-100/60 hover:text-white"
            >
              Cancelar
            </button>
          </div>
        </div>
      )}

      {/* BACKUP CODES */}
      {step === "codes" && (
        <div className="space-y-4">
          <div className="flex items-start gap-2 rounded-lg bg-amber-500/10 px-3 py-2 text-[11px] text-amber-200/80">
            <KeyRound className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            Guarde estes códigos de backup em local seguro. Cada um serve uma
            vez se você perder o acesso ao app.{" "}
            <strong>Não serão exibidos de novo.</strong>
          </div>
          <div className="grid grid-cols-2 gap-2 rounded-lg border border-white/10 bg-navy-950/60 p-3 font-mono text-sm text-white">
            {codes.map((c) => (
              <span key={c} className="text-center tracking-wider">
                {c}
              </span>
            ))}
          </div>
          {/* flex-wrap: em 360 px o Concluir saía da borda do cartão. */}
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={copyCodes}
              className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 px-3 py-1.5 text-xs font-medium text-navy-100/70 hover:bg-white/5 hover:text-white"
            >
              {codesCopied ? (
                <Check className="h-3.5 w-3.5 text-emerald-400" />
              ) : (
                <Copy className="h-3.5 w-3.5" />
              )}
              Copiar
            </button>
            <button
              type="button"
              onClick={downloadCodes}
              className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 px-3 py-1.5 text-xs font-medium text-navy-100/70 hover:bg-white/5 hover:text-white"
            >
              <Download className="h-3.5 w-3.5" />
              Baixar .txt
            </button>
            <button
              type="button"
              onClick={() => setStep("view")}
              className="ml-auto rounded-lg bg-emerald-500/80 px-4 py-1.5 text-xs font-semibold text-navy-950 hover:bg-emerald-500"
            >
              Concluir
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
