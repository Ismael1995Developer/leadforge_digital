/**
 * /login com sessão já aberta (aba nova, "Entrar" do site) vai direto ao
 * painel — antes mostrava o formulário e parecia que a sessão tinha caído.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { auth, redirect } = vi.hoisted(() => ({
  auth: vi.fn(),
  redirect: vi.fn((url: string) => {
    // O `redirect` real interrompe a renderização lançando exceção.
    throw new Error(`NEXT_REDIRECT:${url}`);
  }),
}));

const jar = vi.hoisted(() => new Map<string, string>());
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) =>
      jar.has(name) ? { name, value: jar.get(name)! } : undefined,
  }),
}));

vi.mock("@/auth", () => ({ auth }));
vi.mock("next/navigation", () => ({ redirect }));
// O formulário é client component (next-auth/react, Turnstile): fora daqui.
vi.mock("./LoginForm", () => ({ LoginForm: () => null }));

import { NextRequest } from "next/server";
import LoginPage from "./page";
import { GET as legisproBridge } from "../api/saas/legispro/entrar/route";
import {
  SOCIAL_BIND_COOKIE_BASE,
  SOCIAL_NEXT_COOKIE_BASE,
  SOCIAL_SIGNUP_COOKIE_BASE,
  socialCookieName,
} from "@backend/lib/auth/social/cookies";
import {
  buildSocialSignupContext,
  signSocialSignupContext,
} from "@backend/lib/auth/social/signup-context";
import { newSocialSecret } from "@backend/lib/auth/social/ticket";
import { LoginForm } from "./LoginForm";

beforeEach(() => {
  jar.clear();
  auth.mockReset();
  redirect.mockClear();
});

describe("página /login", () => {
  it("com sessão válida, manda para o painel em vez de pedir login de novo", async () => {
    auth.mockResolvedValue({ user: { id: "u1" } });
    await expect(
      LoginPage({ searchParams: Promise.resolve({}) }),
    ).rejects.toThrow("NEXT_REDIRECT:/dashboard");
    expect(redirect).toHaveBeenCalledWith("/dashboard");
  });

  it("conta do cadastro Free vai para a área dela, não para o painel da agência", async () => {
    auth.mockResolvedValue({ user: { id: "u1", saasSignup: true } });
    await expect(
      LoginPage({ searchParams: Promise.resolve({}) }),
    ).rejects.toThrow("NEXT_REDIRECT:/cadastro/painel");
    expect(redirect).toHaveBeenCalledWith("/cadastro/painel");
  });

  it("sem sessão (ou revogada/vencida — auth() devolve null), mostra o formulário", async () => {
    auth.mockResolvedValue(null);
    const page = await LoginPage({ searchParams: Promise.resolve({}) });
    expect(redirect).not.toHaveBeenCalled();
    expect(page.type).toBe(LoginForm);
  });

  it("?produto=flow troca só a marca do formulário; outro valor é ignorado", async () => {
    auth.mockResolvedValue(null);
    const flow = await LoginPage({
      searchParams: Promise.resolve({ produto: "flow" }),
    });
    expect(flow.props.produto).toBe("flow");
    const outro = await LoginPage({
      searchParams: Promise.resolve({ produto: "qualquer" }),
    });
    expect(outro.props.produto).toBeUndefined();
  });

  it("076.4: aviso do login social só em lista fechada; erro do Auth.js vira o genérico sem repetir o valor", async () => {
    auth.mockResolvedValue(null);
    const ok = await LoginPage({
      searchParams: Promise.resolve({ social: "sem-conta" }),
    });
    expect(ok.props.notice).toMatch(/Não encontramos uma conta/);
    const forged = await LoginPage({
      searchParams: Promise.resolve({ social: "<script>x</script>" }),
    });
    expect(forged.props.notice).toBeNull();
    const authError = await LoginPage({
      searchParams: Promise.resolve({ error: "<b>Configuration</b>" }),
    });
    expect(authError.props.notice).toMatch(/Não foi possível entrar/);
    expect(JSON.stringify(authError.props)).not.toContain("Configuration");
    const none = await LoginPage({ searchParams: Promise.resolve({}) });
    expect(none.props.notice).toBeNull();
  });

  it("076.7: quem desiste na tela do Google volta ao login sem aviso de erro", async () => {
    auth.mockResolvedValue(null);
    for (const error of ["OAuthCallbackError", ["OAuthCallbackError"]]) {
      const page = await LoginPage({
        searchParams: Promise.resolve({ error }),
      });
      expect(page.props.notice).toBeNull();
    }
    // Outro erro do Auth.js continua com o aviso genérico.
    expect(redirect).not.toHaveBeenCalled();
    const other = await LoginPage({
      searchParams: Promise.resolve({ error: "AccessDenied" }),
    });
    expect(other.props.notice).toMatch(/Não foi possível entrar/);
  });

  it("076.7: só provedor ligado vira botão; nada de id ou segredo na tela", async () => {
    auth.mockResolvedValue(null);
    const keys = [
      "SOCIAL_LOGIN_GOOGLE_ENABLED",
      "AUTH_GOOGLE_ID",
      "AUTH_GOOGLE_SECRET",
      "SOCIAL_LOGIN_MICROSOFT_ENABLED",
      "AUTH_MICROSOFT_ENTRA_ID_ID",
      "AUTH_MICROSOFT_ENTRA_ID_SECRET",
    ] as const;
    const saved = Object.fromEntries(keys.map((k) => [k, process.env[k]]));
    try {
      for (const k of keys) delete process.env[k];
      const off = await LoginPage({ searchParams: Promise.resolve({}) });
      expect(off.props.socialProviders).toEqual([]);

      // Primeira versão: Google ligado, Microsoft desligada e sem variáveis.
      process.env.SOCIAL_LOGIN_GOOGLE_ENABLED = "true";
      process.env.AUTH_GOOGLE_ID = "google-client-exemplo";
      process.env.AUTH_GOOGLE_SECRET = "x".repeat(24);
      process.env.SOCIAL_LOGIN_MICROSOFT_ENABLED = "false";
      const google = await LoginPage({ searchParams: Promise.resolve({}) });
      expect(google.props.socialProviders).toEqual([
        { key: "google", label: "Google" },
      ]);
      expect(JSON.stringify(google.props)).not.toContain("google-client");

      // Flag ligada sem credencial continua sem botão.
      process.env.SOCIAL_LOGIN_MICROSOFT_ENABLED = "true";
      const semCredencial = await LoginPage({
        searchParams: Promise.resolve({}),
      });
      expect(
        semCredencial.props.socialProviders.map((p: { key: string }) => p.key),
      ).toEqual(["google"]);
    } finally {
      for (const k of keys) {
        if (saved[k] === undefined) delete process.env[k];
        else process.env[k] = saved[k];
      }
    }
  });

  it("076.7: desistiu no Google vindo do teste grátis → volta ao teste, só com o contexto assinado deste navegador", async () => {
    auth.mockResolvedValue(null);
    process.env.AUTH_SECRET ||= "teste-local-auth-secret-076-7";
    const binding = newSocialSecret();
    const signed = signSocialSignupContext(
      buildSocialSignupContext({
        productKey: "erp_juridico",
        intent: "trial",
      })!,
      binding,
    )!;
    const cancel = {
      searchParams: Promise.resolve({ error: "OAuthCallbackError" }),
    };

    jar.set(socialCookieName(SOCIAL_SIGNUP_COOKIE_BASE), signed);
    jar.set(socialCookieName(SOCIAL_BIND_COOKIE_BASE), binding);
    await expect(LoginPage(cancel)).rejects.toThrow(
      "NEXT_REDIRECT:/checkout?intencao=teste",
    );

    // Contexto de outro navegador (vínculo diferente): fica no login.
    redirect.mockClear();
    jar.set(socialCookieName(SOCIAL_BIND_COOKIE_BASE), newSocialSecret());
    expect((await LoginPage(cancel)).props.notice).toBeNull();
    expect(redirect).not.toHaveBeenCalled();

    // Outro erro do Auth.js com o contexto certo: não volta ao teste.
    jar.set(socialCookieName(SOCIAL_BIND_COOKIE_BASE), binding);
    const other = await LoginPage({
      searchParams: Promise.resolve({ error: "Configuration" }),
    });
    expect(other.props.notice).toMatch(/Não foi possível entrar/);
    expect(redirect).not.toHaveBeenCalled();
  });

  it("076.8: `via` só abre o Google sozinho a caminho da ponte do LegisPro e com o Google ligado", async () => {
    auth.mockResolvedValue(null);
    const keys = [
      "SOCIAL_LOGIN_GOOGLE_ENABLED",
      "AUTH_GOOGLE_ID",
      "AUTH_GOOGLE_SECRET",
    ] as const;
    const saved = Object.fromEntries(keys.map((k) => [k, process.env[k]]));
    const page = (q: Record<string, string>) =>
      LoginPage({ searchParams: Promise.resolve(q) });
    try {
      process.env.SOCIAL_LOGIN_GOOGLE_ENABLED = "true";
      process.env.AUTH_GOOGLE_ID = "google-client-exemplo";
      process.env.AUTH_GOOGLE_SECRET = "s".repeat(24);
      const bridge = { next: "/api/saas/legispro/entrar" };
      expect(
        (await page({ ...bridge, via: "google" })).props.autoStartProvider,
      ).toBe("google");
      // Fora da ponte, provedor fora da lista ou com aviso na tela: não abre.
      expect(
        (await page({ next: "/flow", via: "google" })).props.autoStartProvider,
      ).toBeNull();
      expect(
        (await page({ via: "google" })).props.autoStartProvider,
      ).toBeNull();
      expect(
        (await page({ ...bridge, via: "microsoft" })).props.autoStartProvider,
      ).toBeNull();
      expect(
        (await page({ ...bridge, via: "x" })).props.autoStartProvider,
      ).toBeNull();
      expect(
        (await page({ ...bridge, via: "google", social: "sem-conta" })).props
          .autoStartProvider,
      ).toBeNull();
      // Google desligado: nada abre sozinho.
      delete process.env.SOCIAL_LOGIN_GOOGLE_ENABLED;
      expect(
        (await page({ ...bridge, via: "google" })).props.autoStartProvider,
      ).toBeNull();
    } finally {
      for (const k of keys) {
        if (saved[k] === undefined) delete process.env[k];
        else process.env[k] = saved[k];
      }
    }
  });

  it("076.8: desistiu no Google a caminho do LegisPro → volta ao login do LegisPro", async () => {
    auth.mockResolvedValue(null);
    const savedUrl = process.env.LEGISPRO_PUBLIC_URL;
    const cancel = {
      searchParams: Promise.resolve({ error: "OAuthCallbackError" }),
    };
    try {
      process.env.LEGISPRO_PUBLIC_URL = "https://legispro.exemplo.test";
      jar.set(
        socialCookieName(SOCIAL_NEXT_COOKIE_BASE),
        "/api/saas/legispro/entrar",
      );
      await expect(LoginPage(cancel)).rejects.toThrow(
        "NEXT_REDIRECT:https://legispro.exemplo.test/painel/login",
      );
      // Outro destino no cookie: fica no login daqui, sem aviso.
      redirect.mockClear();
      jar.set(socialCookieName(SOCIAL_NEXT_COOKIE_BASE), "https://evil.test/");
      expect((await LoginPage(cancel)).props.notice).toBeNull();
      expect(redirect).not.toHaveBeenCalled();
      // Sem endereço do LegisPro configurado: fica aqui.
      jar.set(
        socialCookieName(SOCIAL_NEXT_COOKIE_BASE),
        "/api/saas/legispro/entrar",
      );
      delete process.env.LEGISPRO_PUBLIC_URL;
      expect((await LoginPage(cancel)).props.notice).toBeNull();
      expect(redirect).not.toHaveBeenCalled();
    } finally {
      if (savedUrl === undefined) delete process.env.LEGISPRO_PUBLIC_URL;
      else process.env.LEGISPRO_PUBLIC_URL = savedUrl;
    }
  });

  describe("Bug-047: Google a caminho do LegisPro", () => {
    const keys = [
      "SOCIAL_LOGIN_GOOGLE_ENABLED",
      "AUTH_GOOGLE_ID",
      "AUTH_GOOGLE_SECRET",
    ] as const;
    const saved = Object.fromEntries(keys.map((k) => [k, process.env[k]]));
    beforeEach(() => {
      process.env.SOCIAL_LOGIN_GOOGLE_ENABLED = "true";
      process.env.AUTH_GOOGLE_ID = "google-client-exemplo";
      process.env.AUTH_GOOGLE_SECRET = "s".repeat(24);
    });
    afterEach(() => {
      for (const k of keys) {
        if (saved[k] === undefined) delete process.env[k];
        else process.env[k] = saved[k];
      }
    });
    const page = (q: Record<string, string>) =>
      LoginPage({ searchParams: Promise.resolve(q) });

    it("ponte sem sessão com via=google leva a /login com next e via, e o Google abre sozinho", async () => {
      auth.mockResolvedValue(null);
      const res = await legisproBridge(
        new NextRequest(
          "http://localhost:3000/api/saas/legispro/entrar?via=google",
          {
            headers: { host: "localhost:3000" },
          },
        ),
      );
      expect(res.status).toBe(303);
      const location = new URL(res.headers.get("location")!);
      expect(location.pathname).toBe("/login");
      expect(location.searchParams.get("next")).toBe(
        "/api/saas/legispro/entrar",
      );
      expect(location.searchParams.get("via")).toBe("google");

      const login = await page(Object.fromEntries(location.searchParams));
      expect(login.props.next).toBe("/api/saas/legispro/entrar");
      expect(login.props.autoStartProvider).toBe("google");
      expect(login.props.notice).toBeNull();
    });

    it("volta do callback com aviso e o next da ponte: mantém o destino, diz como seguir e não abre o Google sozinho", async () => {
      auth.mockResolvedValue(null);
      const bridge = { next: "/api/saas/legispro/entrar" };
      const existing = await page({ social: "conta-existente", ...bridge });
      expect(existing.props.next).toBe("/api/saas/legispro/entrar");
      expect(existing.props.autoStartProvider).toBeNull();
      expect(existing.props.notice).toMatch(
        /Já existe uma conta com este e-mail\. Entre com e-mail e senha para continuar no LegisPro\./,
      );
      expect(existing.props.notice).toMatch(/Métodos de acesso/);
      for (const social of ["sem-conta", "indisponivel", "expirado"]) {
        const p = await page({ social, ...bridge });
        expect(p.props.next).toBe("/api/saas/legispro/entrar");
        expect(p.props.autoStartProvider).toBeNull();
        expect(p.props.notice).toMatch(/continuar no LegisPro/);
      }
      // Com `via` junto (ninguém manda, mas a URL é pública): aviso vence.
      expect(
        (await page({ social: "conta-existente", via: "google", ...bridge }))
          .props.autoStartProvider,
      ).toBeNull();
    });

    it("next adulterado ou fora da lista fechada é descartado: aviso de sempre, sem destino", async () => {
      auth.mockResolvedValue(null);
      for (const next of [
        "https://evil.example/api/saas/legispro/entrar",
        "//evil.example/api/saas/legispro/entrar",
        "/api/saas/legispro/entrar?x=1",
        "/api/saas/legispro/entrar/x",
        "/api/saas/outro",
      ]) {
        const p = await page({ social: "conta-existente", next });
        expect(p.props.next).toBeNull();
        expect(p.props.notice).toBe(
          "Já existe uma conta com este e-mail. Entre com e-mail e senha.",
        );
      }
      // Destino válido, mas que não é a ponte: aviso de sempre, destino mantido.
      const flow = await page({ social: "conta-existente", next: "/flow" });
      expect(flow.props.next).toBe("/flow");
      expect(flow.props.notice).toBe(
        "Já existe uma conta com este e-mail. Entre com e-mail e senha.",
      );
    });

    it("erro do Auth.js (volta sem next) com o login social a caminho da ponte: mantém o destino e diz como seguir", async () => {
      auth.mockResolvedValue(null);
      jar.set(
        socialCookieName(SOCIAL_NEXT_COOKIE_BASE),
        "/api/saas/legispro/entrar",
      );
      const p = await page({ error: "Configuration" });
      expect(p.props.next).toBe("/api/saas/legispro/entrar");
      expect(p.props.autoStartProvider).toBeNull();
      expect(p.props.notice).toMatch(
        /Não foi possível entrar com essa conta agora\. Entre com e-mail e senha para continuar no LegisPro/,
      );
      expect(JSON.stringify(p.props)).not.toContain("Configuration");
      expect(redirect).not.toHaveBeenCalled();

      // Cookie fora do caminho exato da ponte: aviso de sempre, sem destino.
      for (const forged of [
        "https://evil.example/",
        "/api/saas/legispro/entrar?x=1",
        "/flow",
      ]) {
        jar.set(socialCookieName(SOCIAL_NEXT_COOKIE_BASE), forged);
        const other = await page({ error: "Configuration" });
        expect(other.props.next).toBeNull();
        expect(other.props.notice).toBe(
          "Não foi possível entrar com essa conta agora. Tente de novo ou entre com e-mail e senha.",
        );
      }
      // Sem erro, o cookie sozinho não inventa destino.
      jar.set(
        socialCookieName(SOCIAL_NEXT_COOKIE_BASE),
        "/api/saas/legispro/entrar",
      );
      expect((await page({})).props.next).toBeNull();
    });
  });
});
