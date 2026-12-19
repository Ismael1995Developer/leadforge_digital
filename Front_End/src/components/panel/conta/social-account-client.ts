"use client";

import { signIn } from "next-auth/react";

/**
 * Feature-076.6 — começo da ida ao provedor pela segurança da conta. A rota
 * com sessão confere a reautenticação (no `vincular`) e grava a intenção; só
 * então o navegador segue para o provedor. O callback devolve para
 * `returnTo` com `?social=…`.
 */
export async function startSocialAccountFlow(input: {
  provider: "google" | "microsoft";
  finalidade: "vincular" | "reautenticar";
  returnTo: string;
  password?: string;
  code?: string;
}): Promise<{ ok: true } | { ok: false; error: string }> {
  const res = await fetch("/api/painel/conta/identidades/iniciar", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      provider: input.provider,
      finalidade: input.finalidade,
      returnTo: input.returnTo,
      ...(input.password ? { password: input.password } : {}),
      ...(input.code ? { code: input.code } : {}),
    }),
  });
  const body = (await res.json().catch(() => ({}))) as {
    authjsId?: string;
    authorizationParams?: Record<string, string>;
    error?: string;
  };
  if (!res.ok || !body.authjsId) {
    return { ok: false, error: body.error ?? "Não foi possível continuar." };
  }
  await signIn(
    body.authjsId,
    { redirectTo: input.returnTo },
    body.authorizationParams ?? {},
  );
  return { ok: true };
}
