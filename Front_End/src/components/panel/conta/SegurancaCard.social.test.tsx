// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "@testing-library/jest-dom/vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";

const authMock = vi.hoisted(() => ({ signIn: vi.fn() }));
vi.mock("next-auth/react", () => authMock);

import { SegurancaCard } from "./SegurancaCard";

const calls: { url: string; body: Record<string, unknown> }[] = [];

beforeEach(() => {
  calls.length = 0;
  authMock.signIn.mockReset();
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url, body: JSON.parse(String(init?.body ?? "{}")) });
      const body = url.endsWith("/identidades/iniciar")
        ? {
            ok: true,
            authjsId: "google",
            authorizationParams: { prompt: "select_account" },
          }
        : { ok: true };
      return new Response(JSON.stringify(body), { status: 200 });
    }),
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const REAUTH = {
  provider: "google" as const,
  label: "Google",
  returnTo: "/flow/configuracoes",
};

describe("SegurancaCard em conta com senha", () => {
  it("o olho mostra e oculta a senha sem enviar; o valor vai intacto ao desativar", async () => {
    render(
      <SegurancaCard
        email="pessoa@exemplo.test"
        enabled
        backupCount={3}
        hasPassword
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: /Desativar/ }));
    const senha = screen.getByLabelText("Sua senha");
    expect(senha).toHaveAttribute("type", "password");
    fireEvent.change(senha, { target: { value: "Senha@Ficticia1" } });
    fireEvent.change(screen.getByPlaceholderText("Código"), {
      target: { value: "123456" },
    });

    fireEvent.click(screen.getByRole("button", { name: "Mostrar senha" }));
    expect(senha).toHaveAttribute("type", "text");
    expect(senha).toHaveValue("Senha@Ficticia1");
    fireEvent.click(screen.getByRole("button", { name: "Ocultar senha" }));
    expect(senha).toHaveAttribute("type", "password");
    expect(calls).toHaveLength(0);

    fireEvent.click(screen.getByRole("button", { name: "Desativar 2FA" }));
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0]).toEqual({
      url: "/api/painel/conta/2fa/disable",
      body: { password: "Senha@Ficticia1", code: "123456" },
    });
  });
});

describe("SegurancaCard em conta só social (076.6)", () => {
  it("sem senha: não pede senha e leva ao Google para confirmar", async () => {
    render(
      <SegurancaCard
        email="pessoa@exemplo.test"
        enabled
        backupCount={3}
        hasPassword={false}
        reauth={{ ...REAUTH, done: false }}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: /Desativar/ }));
    expect(screen.queryByPlaceholderText("Sua senha")).toBeNull();
    fireEvent.change(screen.getByPlaceholderText("Código"), {
      target: { value: "123456" },
    });
    // Sem a volta do provedor, o botão final fica travado.
    expect(
      screen.getByRole("button", { name: "Desativar 2FA" }),
    ).toBeDisabled();
    fireEvent.click(
      screen.getByRole("button", { name: "Confirmar com Google" }),
    );
    await waitFor(() => expect(authMock.signIn).toHaveBeenCalledTimes(1));
    expect(calls[0]).toEqual({
      url: "/api/painel/conta/identidades/iniciar",
      body: {
        provider: "google",
        finalidade: "reautenticar",
        returnTo: "/flow/configuracoes",
      },
    });
    expect(authMock.signIn).toHaveBeenCalledWith(
      "google",
      { redirectTo: "/flow/configuracoes" },
      { prompt: "select_account" },
    );
  });

  it("de volta do Google: envia só o código, nunca uma senha", async () => {
    render(
      <SegurancaCard
        email="pessoa@exemplo.test"
        enabled
        backupCount={3}
        hasPassword={false}
        reauth={{ ...REAUTH, done: true }}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: /Desativar/ }));
    expect(screen.getByText("Identidade confirmada.")).toBeInTheDocument();
    fireEvent.change(screen.getByPlaceholderText("Código"), {
      target: { value: "123456" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Desativar 2FA" }));
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: /Ativar/ }),
      ).toBeInTheDocument(),
    );
    expect(calls).toEqual([
      { url: "/api/painel/conta/2fa/disable", body: { code: "123456" } },
    ]);
  });
});
