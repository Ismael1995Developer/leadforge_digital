// @vitest-environment jsdom
/**
 * Bug-047 — quem volta do Google com aviso a caminho do LegisPro entra com
 * e-mail e senha na mesma tela e segue para a ponte (`next`), não para o
 * painel. `goAfterLogin` (navegação completa para `/api/…`) tem teste próprio
 * em `safe-next.test.ts`.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "@testing-library/jest-dom/vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";

const nav = vi.hoisted(() => ({ push: vi.fn(), refresh: vi.fn() }));
const authMock = vi.hoisted(() => ({ signIn: vi.fn(), getSession: vi.fn() }));
const go = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({ useRouter: () => nav }));
vi.mock("next-auth/react", () => authMock);
vi.mock("@frontend/components/TurnstileWidget", () => ({
  TurnstileWidget: () => null,
}));
vi.mock("./safe-next", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./safe-next")>()),
  goAfterLogin: go,
}));

import { LoginForm } from "./LoginForm";
import { SOCIAL_NOTICE_LEGISPRO_TEXT } from "@backend/lib/auth/social/cookies";

beforeEach(() => {
  nav.push.mockReset();
  authMock.signIn.mockReset();
  authMock.getSession.mockReset();
  go.mockReset();
  window.localStorage.clear();
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(JSON.stringify({ siteKey: null }))),
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

async function loginWithPassword() {
  fireEvent.change(screen.getByPlaceholderText("seu@email.com"), {
    target: { value: "pessoa@exemplo.test" },
  });
  fireEvent.change(screen.getByPlaceholderText("••••••••"), {
    target: { value: "senha-de-teste" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Entrar" }));
  await waitFor(() => expect(go).toHaveBeenCalledTimes(1));
}

describe("Bug-047 login com senha depois do aviso do Google", () => {
  it("a caminho do LegisPro: mostra como seguir e, entrando com a senha, volta para a ponte", async () => {
    authMock.signIn.mockResolvedValue({ error: undefined });
    authMock.getSession.mockResolvedValue({ user: { id: "u1" } });
    render(
      <LoginForm
        next="/api/saas/legispro/entrar"
        notice={SOCIAL_NOTICE_LEGISPRO_TEXT["conta-existente"]}
      />,
    );
    expect(screen.getByRole("status")).toHaveTextContent(
      /Entre com e-mail e senha para continuar no LegisPro/,
    );
    await loginWithPassword();
    expect(authMock.signIn).toHaveBeenCalledWith(
      "credentials",
      expect.objectContaining({
        email: "pessoa@exemplo.test",
        redirect: false,
      }),
    );
    expect(go).toHaveBeenCalledWith(nav, "/api/saas/legispro/entrar");
  });

  it("sem destino, o login com senha continua indo ao painel", async () => {
    authMock.signIn.mockResolvedValue({ error: undefined });
    authMock.getSession.mockResolvedValue({ user: { id: "u1" } });
    render(<LoginForm notice="Aviso qualquer" />);
    await loginWithPassword();
    expect(go).toHaveBeenCalledWith(nav, "/dashboard");
  });
});
