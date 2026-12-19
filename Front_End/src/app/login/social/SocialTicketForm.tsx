"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { getSession, signIn } from "next-auth/react";
import { Loader2 } from "lucide-react";
import { goAfterLogin } from "../safe-next";

const FAILED =
  "Não foi possível concluir o acesso. Confira o código ou comece de novo.";
const CODE_NOW_REQUIRED =
  "Por segurança, informe o código de verificação para concluir o acesso.";

/**
 * Feature-076.4 — confirmação do login social (Google ou Microsoft). A sessão
 * só nasce no `social-ticket`, com o ticket de uso único deste navegador.
 */
export function SocialTicketForm({
  valid,
  needsCode,
  next = null,
}: {
  valid: boolean;
  needsCode: boolean;
  /** Destino interno já validado por `safeNextPath`. */
  next?: string | null;
}) {
  const router = useRouter();
  const [code, setCode] = useState("");
  const [stayConnected, setStayConnected] = useState(true);
  const [trustDevice, setTrustDevice] = useState(true);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // O servidor pode passar a exigir o código no meio da tentativa (sinal de
  // risco do login). Depois de uma recusa a tela relê o estado do ticket (sem
  // consumir); se o código passou a ser exigido, explica e mostra o campo em
  // vez de "código incorreto". Quem decide continua sendo o servidor.
  const previousNeedsCode = useRef(needsCode);
  useEffect(() => {
    if (needsCode && !previousNeedsCode.current) {
      setError(null);
      setNotice(CODE_NOW_REQUIRED);
    }
    previousNeedsCode.current = needsCode;
  }, [needsCode]);

  async function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (needsCode && !code.trim()) {
      setError("Informe o código de verificação.");
      return;
    }
    setLoading(true);
    setError(null);
    const result = await signIn("social-ticket", {
      token: needsCode ? code : undefined,
      stayConnected: stayConnected ? "true" : "false",
      redirect: false,
    });
    if (result?.error) {
      setLoading(false);
      setNotice(null);
      setError(FAILED);
      router.refresh();
      return;
    }
    if (needsCode && trustDevice) {
      await fetch("/api/trust-device", { method: "POST" }).catch(
        () => undefined,
      );
    }
    const session = await getSession();
    const signup = (session?.user as { saasSignup?: boolean } | undefined)
      ?.saasSignup;
    goAfterLogin(router, signup ? "/cadastro/painel" : (next ?? "/dashboard"));
  }

  return (
    <main className="min-h-screen bg-navy-950 flex items-center justify-center p-4">
      <div className="w-full max-w-md rounded-2xl border border-white/10 bg-white/5 p-6">
        <h1 className="text-lg font-semibold text-white">Concluir acesso</h1>
        {!valid ? (
          <div className="mt-4 space-y-4">
            <p role="status" className="text-sm text-navy-100/80">
              Este acesso expirou ou já foi usado. Tente entrar de novo.
            </p>
            <a
              href="/login"
              className="inline-flex min-h-11 items-center rounded-xl bg-orange-500 px-4 text-sm font-semibold text-white hover:bg-orange-600 focus-visible:outline focus-visible:outline-2 focus-visible:outline-orange-300"
            >
              Voltar para o login
            </a>
          </div>
        ) : (
          <form onSubmit={onSubmit} className="mt-4 space-y-4" noValidate>
            {needsCode && (
              <div className="space-y-2">
                <label
                  htmlFor="social-code"
                  className="block text-sm text-navy-100/80"
                >
                  Código de verificação (app autenticador ou código de backup)
                </label>
                <input
                  id="social-code"
                  name="token"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  autoFocus
                  value={code}
                  onChange={(e) => setCode(e.target.value)}
                  className="w-full min-h-11 rounded-xl border border-white/10 bg-navy-900 px-3 text-white focus:outline-none focus:ring-2 focus:ring-orange-400"
                />
                <label className="flex min-h-11 items-center gap-2 text-sm text-navy-100/80">
                  <input
                    type="checkbox"
                    checked={trustDevice}
                    onChange={(e) => setTrustDevice(e.target.checked)}
                  />
                  Confiar neste dispositivo
                </label>
              </div>
            )}
            <label className="flex min-h-11 items-center gap-2 text-sm text-navy-100/80">
              <input
                type="checkbox"
                checked={stayConnected}
                onChange={(e) => setStayConnected(e.target.checked)}
              />
              Permanecer conectado
            </label>
            {notice && !error && (
              <p role="status" className="text-sm text-navy-100/80">
                {notice}
              </p>
            )}
            {error && (
              <p role="alert" className="text-sm text-red-400">
                {error}
              </p>
            )}
            <button
              type="submit"
              disabled={loading}
              aria-busy={loading}
              className="flex w-full min-h-11 items-center justify-center gap-2 rounded-xl bg-orange-500 px-6 text-sm font-semibold text-white hover:bg-orange-600 disabled:opacity-60"
            >
              {loading ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
                  Entrando...
                </>
              ) : (
                "Continuar"
              )}
            </button>
            <a
              href="/login"
              className="block text-center text-xs text-navy-100/60 hover:text-orange-300"
            >
              Entrar de outro jeito
            </a>
          </form>
        )}
      </div>
    </main>
  );
}
