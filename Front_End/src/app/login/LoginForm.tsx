"use client";

import { useCallback, useEffect, useState } from "react";
import Image from "next/image";
import { useRouter } from "next/navigation";
import { getSession, signIn } from "next-auth/react";
import { TurnstileWidget } from "@frontend/components/TurnstileWidget";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { Eye, EyeOff, Loader2 } from "lucide-react";
import { SHORT_SESSION_HOURS } from "@backend/lib/monitoramento/revocation";
import type { PublicSocialProvider } from "@backend/lib/auth/social/providers";
import { SocialSignInButtons } from "@frontend/components/ui/SocialSignInButtons";
import { goAfterLogin } from "./safe-next";

const schema = z.object({
  email: z.string().email("E-mail inválido"),
  password: z.string().min(1, "Senha obrigatória"),
  token: z.string().trim().optional(),
});

type FormData = z.infer<typeof schema>;

const REMEMBER_KEY = "leadforge_remembered_email";

export function LoginForm({
  produto,
  next = null,
  notice = null,
  socialProviders = [],
  autoStartProvider = null,
}: {
  produto?: "flow";
  /** Destino interno já validado por `safeNextPath` (029.5). */
  next?: string | null;
  /** Feature-076.4: aviso fixo do retorno do login social. */
  notice?: string | null;
  /** Feature-076.7: provedores ligados (do servidor); vazio = sem botões. */
  socialProviders?: readonly PublicSocialProvider[];
  /** Feature-076.8: vindo do LegisPro com `via`, abre este provedor sozinho. */
  autoStartProvider?: PublicSocialProvider["key"] | null;
}) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [show2fa, setShow2fa] = useState(false);
  const [remember, setRemember] = useState(true);
  const [stayConnected, setStayConnected] = useState(true);
  const [trustDevice, setTrustDevice] = useState(true);
  const [siteKey, setSiteKey] = useState<string | null>(null);
  const [turnstileToken, setTurnstileToken] = useState("");
  const [tsReset, setTsReset] = useState(0);

  const {
    register,
    handleSubmit,
    setValue,
    setFocus,
    formState: { errors },
  } = useForm<FormData>({ resolver: zodResolver(schema) });

  // Pré-preenche o e-mail lembrado e foca direto na senha no 2º acesso.
  useEffect(() => {
    const saved =
      typeof window !== "undefined"
        ? window.localStorage.getItem(REMEMBER_KEY)
        : null;
    if (saved) {
      setValue("email", saved);
      setRemember(true);
      setFocus("password");
    }
  }, [setValue, setFocus]);

  // Carrega a site key do Turnstile (anti-bot). Null = desligado.
  useEffect(() => {
    fetch("/api/turnstile")
      .then((r) => (r.ok ? r.json() : { siteKey: null }))
      .then((j) => setSiteKey(j.siteKey ?? null))
      .catch(() => setSiteKey(null));
  }, []);

  const onToken = useCallback((t: string) => setTurnstileToken(t), []);

  const onSubmit = async (data: FormData) => {
    setLoading(true);
    setError(null);

    if (remember) {
      window.localStorage.setItem(REMEMBER_KEY, data.email);
    } else {
      window.localStorage.removeItem(REMEMBER_KEY);
    }

    const result = await signIn("credentials", {
      email: data.email,
      password: data.password,
      token: data.token,
      turnstileToken,
      // Credenciais chegam ao servidor como texto — por isso "true"/"false".
      stayConnected: stayConnected ? "true" : "false",
      redirect: false,
    });

    setLoading(false);

    if (result?.error) {
      setError("E-mail, senha ou código de verificação incorretos.");
      setShow2fa(true); // revela o campo 2FA para quem o ativou
      setTsReset((k) => k + 1); // novo desafio anti-bot para a próxima tentativa
    } else {
      // Login que passou pelo 2FA + "confiar" marcado → sela o dispositivo 20d.
      if (data.token?.trim() && trustDevice) {
        await fetch("/api/trust-device", { method: "POST" }).catch(
          () => undefined,
        );
      }
      const session = await getSession();
      const signup = (session?.user as { saasSignup?: boolean } | undefined)
        ?.saasSignup;
      goAfterLogin(
        router,
        signup ? "/cadastro/painel" : (next ?? "/dashboard"),
      );
    }
  };

  return (
    <main className="min-h-screen bg-navy-950 flex items-center justify-center p-4">
      <div className="w-full max-w-md">
        {/* Logo */}
        {produto === "flow" ? (
          <div className="text-center mb-10">
            <Image
              src="/brand/leadforge-flow/logo.png"
              alt="LeadForge Flow"
              width={128}
              height={128}
              priority
              className="mx-auto mb-3 h-32 w-32 rounded-2xl bg-white p-1 shadow-lg shadow-black/30"
            />
            <p className="text-navy-100/60 text-sm">
              Gestão comercial: contatos, funil e tarefas
            </p>
          </div>
        ) : (
          <div className="text-center mb-10">
            <div className="inline-flex items-center gap-3 mb-3">
              <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-orange-500 to-orange-400 flex items-center justify-center shadow-lg shadow-orange-500/30">
                <span className="text-white font-black text-lg leading-none">
                  L
                </span>
              </div>
              <span className="text-2xl font-bold text-white">
                LeadForge{" "}
                <span className="bg-gradient-to-r from-orange-400 to-orange-300 bg-clip-text text-transparent">
                  OS
                </span>
              </span>
            </div>
            <p className="text-navy-100/60 text-sm">
              Sistema interno de gestão
            </p>
          </div>
        )}

        {/* Card */}
        <div className="bg-white/5 backdrop-blur-xl border border-white/10 rounded-2xl p-8 shadow-2xl shadow-black/40">
          <h1 className="text-lg font-bold text-white mb-6">
            {produto === "flow"
              ? "Entrar no LeadForge Flow"
              : "Entrar na plataforma"}
          </h1>

          {/* Feature-076.4: retorno do login social (texto fixo). 076.7: no
              topo, perto do botão que a pessoa usou. */}
          {notice && !error && (
            <div
              role="status"
              className="mb-5 rounded-xl bg-white/5 border border-white/10 px-4 py-3"
            >
              <p className="text-navy-100/80 text-sm">{notice}</p>
            </div>
          )}

          {/* Feature-076.7: acima do formulário; o login com senha continua
              igual (Turnstile, 2FA e regras de acesso no servidor). */}
          {socialProviders.length > 0 && (
            <div className="mb-5">
              <SocialSignInButtons
                providers={socialProviders}
                request={{ next }}
                variant="dark"
                autoStart={autoStartProvider}
              />
            </div>
          )}

          <form onSubmit={handleSubmit(onSubmit)} className="space-y-4">
            {/* Email */}
            <div>
              <label className="block text-sm font-medium text-navy-100/70 mb-1.5">
                E-mail
              </label>
              <input
                type="email"
                autoComplete="email"
                {...register("email")}
                placeholder="seu@email.com"
                className="w-full px-4 py-3 rounded-xl bg-white/5 border border-white/10 text-white placeholder-navy-100/30 focus:outline-none focus:border-orange-500/50 focus:bg-white/8 transition-all text-sm"
              />
              {errors.email && (
                <p className="text-red-400 text-xs mt-1">
                  {errors.email.message}
                </p>
              )}
            </div>

            {/* Senha */}
            <div>
              <label className="block text-sm font-medium text-navy-100/70 mb-1.5">
                Senha
              </label>
              <div className="relative">
                <input
                  type={showPassword ? "text" : "password"}
                  autoComplete="current-password"
                  {...register("password")}
                  placeholder="••••••••"
                  className="w-full px-4 py-3 pr-12 rounded-xl bg-white/5 border border-white/10 text-white placeholder-navy-100/30 focus:outline-none focus:border-orange-500/50 focus:bg-white/8 transition-all text-sm"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((v) => !v)}
                  aria-label={showPassword ? "Ocultar senha" : "Mostrar senha"}
                  className="absolute right-4 top-1/2 -translate-y-1/2 text-navy-100/40 hover:text-navy-100/80 transition-colors"
                >
                  {showPassword ? (
                    <EyeOff className="h-4 w-4" />
                  ) : (
                    <Eye className="h-4 w-4" />
                  )}
                </button>
              </div>
              {errors.password && (
                <p className="text-red-400 text-xs mt-1">
                  {errors.password.message}
                </p>
              )}
            </div>

            {/* Código 2FA (opcional — só quem ativou) */}
            {show2fa ? (
              <div>
                <label className="block text-sm font-medium text-navy-100/70 mb-1.5">
                  Código de verificação (2FA)
                </label>
                <input
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  {...register("token")}
                  placeholder="000000 ou código de backup"
                  className="w-full px-4 py-3 rounded-xl bg-white/5 border border-white/10 text-white placeholder-navy-100/30 focus:outline-none focus:border-orange-500/50 focus:bg-white/8 transition-all text-sm"
                />
                <p className="mt-1 text-xs text-navy-100/60">
                  Use o código do seu app autenticador ou um código de backup.
                </p>
                <label className="mt-3 flex cursor-pointer select-none items-center gap-2.5 text-sm text-navy-100/70">
                  <input
                    type="checkbox"
                    checked={trustDevice}
                    onChange={(e) => setTrustDevice(e.target.checked)}
                    className="h-4 w-4 cursor-pointer rounded border-white/20 bg-white/5 accent-orange-500"
                  />
                  Confiar neste dispositivo por 20 dias
                </label>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setShow2fa(true)}
                className="text-xs text-navy-100/60 transition-colors hover:text-orange-300"
              >
                Tenho um código de verificação (2FA)
              </button>
            )}

            {/* Lembrar de mim */}
            <label className="flex cursor-pointer select-none items-center gap-2.5 text-sm text-navy-100/70">
              <input
                type="checkbox"
                checked={remember}
                onChange={(e) => setRemember(e.target.checked)}
                className="h-4 w-4 cursor-pointer rounded border-white/20 bg-white/5 accent-orange-500"
              />
              Lembrar meu e-mail neste dispositivo
            </label>

            {/* Permanecer conectado — desmarcado, a sessão tem prazo curto */}
            <label className="flex cursor-pointer select-none items-start gap-2.5 text-sm text-navy-100/70">
              <input
                type="checkbox"
                checked={stayConnected}
                onChange={(e) => setStayConnected(e.target.checked)}
                className="mt-0.5 h-4 w-4 shrink-0 cursor-pointer rounded border-white/20 bg-white/5 accent-orange-500"
              />
              <span>
                Permanecer conectado
                <span className="mt-0.5 block text-xs text-navy-100/60">
                  Em computador compartilhado, desmarque: a sessão termina em{" "}
                  {SHORT_SESSION_HOURS} horas.
                </span>
              </span>
            </label>

            <div className="text-right -mt-1">
              <a
                href="/recuperar-senha"
                className="text-xs text-navy-100/60 hover:text-orange-300 transition-colors"
              >
                Esqueci minha senha
              </a>
            </div>

            {/* Erro de autenticação */}
            {error && (
              <div className="rounded-xl bg-red-500/10 border border-red-500/20 px-4 py-3">
                <p className="text-red-400 text-sm">{error}</p>
              </div>
            )}

            {/* Anti-bot (Cloudflare Turnstile) — só aparece se configurado */}
            {siteKey && (
              <TurnstileWidget
                siteKey={siteKey}
                onToken={onToken}
                resetKey={tsReset}
              />
            )}

            {/* Botão */}
            <button
              type="submit"
              disabled={loading}
              className="w-full py-3 px-6 rounded-xl bg-gradient-to-r from-orange-500 to-orange-400 text-white font-semibold text-sm hover:from-orange-600 hover:to-orange-500 transition-all disabled:opacity-60 disabled:cursor-not-allowed flex items-center justify-center gap-2 shadow-lg shadow-orange-500/20 mt-2"
            >
              {loading ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Entrando...
                </>
              ) : (
                "Entrar"
              )}
            </button>
          </form>
        </div>

        <p className="text-center text-navy-100/60 text-xs mt-6">
          LeadForge Digital · Acesso restrito
        </p>
      </div>
    </main>
  );
}
