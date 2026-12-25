"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { KeyRound, Link2, Loader2, Unlink } from "lucide-react";

import type { AccessMethodsView } from "@backend/lib/auth/social/account";

import { startSocialAccountFlow } from "./social-account-client";
import { PasswordInput } from "@/components/ui/PasswordInput";

/**
 * Feature-076.6 — métodos de acesso da própria conta: senha e provedores
 * (Google; Microsoft quando ligada). Só aparecem botões de provedores LIGADOS.
 * Vincular e desvincular pedem reautenticação (senha, ou novo login no
 * provedor já vinculado) e o código do 2FA quando ligado. A regra do último
 * método vale no servidor; aqui ela só esconde o botão.
 */

const inputCls =
  "w-full rounded-lg border border-white/10 bg-navy-950/60 px-3 py-2 text-sm text-white placeholder:text-navy-100/30 focus:border-orange-400/60 focus:outline-none focus:ring-1 focus:ring-orange-400/40";
const buttonCls =
  "inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-white/15 px-3 py-2 text-xs font-medium text-navy-100/80 hover:bg-white/5 hover:text-white disabled:opacity-50";
const primaryCls =
  "inline-flex min-h-[44px] items-center gap-1.5 rounded-lg bg-gradient-to-r from-orange-500 to-orange-400 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50";

type Action =
  | { kind: "link"; provider: "google" | "microsoft"; label: string }
  | { kind: "unlink"; identityId: string; label: string };

function formatDate(iso: string): string {
  return new Date(iso).toLocaleDateString("pt-BR");
}

export function MetodosAcessoCard({
  methods,
  notice,
  returnTo,
}: {
  methods: AccessMethodsView;
  /** Texto do `?social=…` da volta do provedor, já validado no servidor. */
  notice: string | null;
  returnTo: string;
}) {
  const router = useRouter();
  const [action, setAction] = useState<Action | null>(null);
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(notice);

  // Quem reautentica pelo provedor usa um já vinculado e ligado.
  const reauthProvider = methods.identities.find((i) => i.providerEnabled);
  const needsProviderReauth = !methods.hasPassword && !methods.reauthenticated;
  // Segundo elemento da confirmação: o 2FA, se ligado; sem senha nem 2FA, o
  // código que o servidor mandou ao e-mail na volta do provedor.
  const codeKind: "totp" | "email" | null = methods.twoFactorEnabled
    ? "totp"
    : !methods.hasPassword && methods.reauthenticated
      ? "email"
      : null;

  const reset = () => {
    setAction(null);
    setPassword("");
    setCode("");
    setError(null);
  };

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Erro.");
    } finally {
      setBusy(false);
    }
  };

  const reauthenticate = () =>
    run(async () => {
      if (!reauthProvider) throw new Error("Defina uma senha primeiro.");
      const r = await startSocialAccountFlow({
        provider: reauthProvider.provider,
        finalidade: "reautenticar",
        returnTo,
      });
      if (!r.ok) throw new Error(r.error);
    });

  const submit = () =>
    run(async () => {
      if (!action) return;
      if (action.kind === "link") {
        const r = await startSocialAccountFlow({
          provider: action.provider,
          finalidade: "vincular",
          returnTo,
          password: methods.hasPassword ? password : undefined,
          code: codeKind ? code : undefined,
        });
        if (!r.ok) throw new Error(r.error);
        return;
      }
      const res = await fetch("/api/painel/conta/identidades/desvincular", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          identityId: action.identityId,
          ...(methods.hasPassword && password ? { password } : {}),
          ...(codeKind ? { code } : {}),
        }),
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(j.error || "Não foi possível desvincular.");
      reset();
      setInfo(`Acesso com ${action.label} desvinculado.`);
      router.refresh();
    });

  const confirmLink = () =>
    run(async () => {
      const res = await fetch("/api/painel/conta/identidades/confirmar", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{}",
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(j.error || "Não foi possível vincular.");
      setInfo("Acesso vinculado. Você já pode entrar por ele.");
      router.refresh();
    });

  const definePassword = () =>
    run(async () => {
      const res = await fetch("/api/auth/recuperar", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: methods.email }),
      });
      if (!res.ok) throw new Error("Não foi possível enviar agora.");
      setInfo(
        `Enviamos um link para ${methods.email}. Abra o e-mail para definir a senha.`,
      );
    });

  return (
    <div className="rounded-2xl border border-white/10 bg-white/5 p-6">
      <div className="mb-4 flex items-center gap-2">
        <KeyRound className="h-5 w-5 text-orange-400" />
        <h2 className="text-lg font-semibold text-white">Métodos de acesso</h2>
      </div>

      {info && (
        <p role="status" className="mb-4 text-sm text-emerald-300">
          {info}
        </p>
      )}
      {error && (
        <p role="alert" className="mb-4 text-sm text-red-300">
          {error}
        </p>
      )}

      {methods.pendingLink && (
        <div className="mb-4 space-y-3 rounded-lg border border-orange-400/30 bg-orange-500/10 p-3">
          <p className="text-sm text-white">
            Vincular o acesso com {methods.pendingLink.label}
            {methods.pendingLink.email
              ? ` (${methods.pendingLink.email})`
              : ""}{" "}
            à sua conta?
          </p>
          <button
            type="button"
            className={primaryCls}
            onClick={confirmLink}
            disabled={busy}
            aria-busy={busy}
          >
            {busy && <Loader2 className="h-4 w-4 animate-spin" />}
            Confirmar vínculo
          </button>
        </div>
      )}

      <ul className="divide-y divide-white/10">
        <li className="flex flex-wrap items-center justify-between gap-2 py-3">
          <div>
            <p className="text-sm font-medium text-white">E-mail e senha</p>
            <p className="text-xs text-navy-100/60">
              {methods.hasPassword ? "Senha definida" : "Sem senha"}
            </p>
          </div>
          {!methods.hasPassword && (
            <button
              type="button"
              className={buttonCls}
              onClick={definePassword}
              disabled={busy}
            >
              Definir senha
            </button>
          )}
        </li>
        {methods.identities.map((identity) => (
          <li
            key={identity.id}
            className="flex flex-wrap items-center justify-between gap-2 py-3"
          >
            <div>
              <p className="text-sm font-medium text-white">{identity.label}</p>
              <p className="text-xs text-navy-100/60">
                {identity.email ? `${identity.email} · ` : ""}vinculado em{" "}
                {formatDate(identity.createdAt)}
              </p>
            </div>
            {identity.removable ? (
              <button
                type="button"
                className={buttonCls}
                onClick={() => {
                  reset();
                  setAction({
                    kind: "unlink",
                    identityId: identity.id,
                    label: identity.label,
                  });
                }}
                disabled={busy}
              >
                <Unlink className="h-3.5 w-3.5" />
                Desvincular
              </button>
            ) : (
              <p className="max-w-xs text-xs text-navy-100/50">
                Único jeito de entrar. Defina uma senha antes de remover.
              </p>
            )}
          </li>
        ))}
      </ul>

      {methods.linkable.length > 0 && (
        <div className="mt-4 flex flex-wrap gap-2">
          {methods.linkable.map((p) => (
            <button
              key={p.provider}
              type="button"
              className={buttonCls}
              onClick={() => {
                reset();
                setAction({
                  kind: "link",
                  provider: p.provider,
                  label: p.label,
                });
              }}
              disabled={busy}
            >
              <Link2 className="h-3.5 w-3.5" />
              Vincular {p.label}
            </button>
          ))}
        </div>
      )}

      {action && (
        <form
          className="mt-4 space-y-3 rounded-lg border border-white/10 p-3"
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
        >
          <p className="text-sm text-white">
            {action.kind === "link"
              ? `Para vincular ${action.label}, confirme que é você.`
              : `Para desvincular ${action.label}, confirme que é você.`}
          </p>
          {methods.hasPassword ? (
            <div>
              <label
                htmlFor="metodos-senha"
                className="mb-1 block text-xs font-medium text-navy-100/60"
              >
                Senha atual
              </label>
              <PasswordInput
                id="metodos-senha"
                autoComplete="current-password"
                className={inputCls}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
            </div>
          ) : needsProviderReauth ? (
            <button
              type="button"
              className={buttonCls}
              onClick={reauthenticate}
              disabled={busy || !reauthProvider}
            >
              Confirmar com {reauthProvider?.label ?? "o provedor"}
            </button>
          ) : (
            <p className="text-xs text-emerald-300">Identidade confirmada.</p>
          )}
          {codeKind && (
            <div>
              <label
                htmlFor="metodos-codigo"
                className="mb-1 block text-xs font-medium text-navy-100/60"
              >
                {codeKind === "totp"
                  ? "Código do app ou de backup"
                  : `Código enviado para ${methods.email}`}
              </label>
              <input
                id="metodos-codigo"
                inputMode="numeric"
                autoComplete="one-time-code"
                className={inputCls}
                value={code}
                onChange={(e) => setCode(e.target.value)}
              />
            </div>
          )}
          <div className="flex flex-wrap gap-2">
            <button
              type="submit"
              className={primaryCls}
              disabled={
                busy ||
                (methods.hasPassword && !password) ||
                (!methods.hasPassword && needsProviderReauth) ||
                (codeKind !== null && !code)
              }
              aria-busy={busy}
            >
              {busy && <Loader2 className="h-4 w-4 animate-spin" />}
              {action.kind === "link" ? "Continuar" : "Desvincular"}
            </button>
            <button
              type="button"
              className="min-h-[44px] rounded-lg px-4 py-2 text-sm text-navy-100/60 hover:text-white"
              onClick={reset}
            >
              Cancelar
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
