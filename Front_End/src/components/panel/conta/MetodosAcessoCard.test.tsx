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

const nav = vi.hoisted(() => ({ push: vi.fn(), refresh: vi.fn() }));
const authMock = vi.hoisted(() => ({ signIn: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => nav }));
vi.mock("next-auth/react", () => authMock);

import type { AccessMethodsView } from "@backend/lib/auth/social/account";
import { MetodosAcessoCard } from "./MetodosAcessoCard";

const calls: { url: string; body: Record<string, unknown> }[] = [];
let reply: { status: number; body: Record<string, unknown> } = {
  status: 200,
  body: { ok: true },
};

beforeEach(() => {
  calls.length = 0;
  reply = { status: 200, body: { ok: true } };
  nav.refresh.mockReset();
  authMock.signIn.mockReset();
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url, body: JSON.parse(String(init?.body ?? "{}")) });
      return new Response(JSON.stringify(reply.body), {
        status: reply.status,
      });
    }),
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function view(over: Partial<AccessMethodsView> = {}): AccessMethodsView {
  return {
    email: "pessoa@gmail.com",
    hasPassword: false,
    twoFactorEnabled: false,
    eligible: true,
    identities: [
      {
        id: "id-google",
        provider: "google",
        label: "Google",
        email: "pessoa@gmail.com",
        createdAt: "2026-12-18T12:00:00.000Z",
        lastUsedAt: null,
        removable: false,
        providerEnabled: true,
      },
    ],
    linkable: [],
    pendingLink: null,
    reauthenticated: false,
    reauthCode: "email",
    ...over,
  };
}

describe("MetodosAcessoCard (076.6)", () => {
  it("conta só social: único acesso não tem botão de remover e oferece definir senha", async () => {
    render(
      <MetodosAcessoCard
        methods={view()}
        notice={null}
        returnTo="/flow/configuracoes"
      />,
    );
    expect(screen.getByText("Sem senha")).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /Desvincular/ }),
    ).not.toBeInTheDocument();
    expect(screen.getByText(/Único jeito de entrar/)).toBeInTheDocument();
    // Provedor desligado não aparece como botão de vincular.
    expect(
      screen.queryByRole("button", { name: /Vincular/ }),
    ).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Definir senha" }));
    await waitFor(() =>
      expect(calls[0]).toEqual({
        url: "/api/auth/recuperar",
        body: { email: "pessoa@gmail.com" },
      }),
    );
    expect(await screen.findByRole("status")).toHaveTextContent(
      "pessoa@gmail.com",
    );
  });

  it("vincular pede a senha e o código e só então sai para o provedor", async () => {
    reply = {
      status: 200,
      body: {
        ok: true,
        authjsId: "google",
        authorizationParams: { prompt: "select_account" },
      },
    };
    render(
      <MetodosAcessoCard
        methods={view({
          hasPassword: true,
          twoFactorEnabled: true,
          identities: [],
          linkable: [{ provider: "google", label: "Google" }],
        })}
        notice={null}
        returnTo="/flow/configuracoes"
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: /Vincular Google/ }));
    const submit = screen.getByRole("button", { name: "Continuar" });
    expect(submit).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Senha atual"), {
      target: { value: "minha-senha" },
    });
    fireEvent.change(screen.getByLabelText(/Código do app/), {
      target: { value: "123456" },
    });
    // O olho alterna o campo sem enviar nada; a senha segue intacta no envio.
    const senha = screen.getByLabelText("Senha atual");
    expect(senha).toHaveAttribute("type", "password");
    fireEvent.click(screen.getByRole("button", { name: "Mostrar senha" }));
    expect(senha).toHaveAttribute("type", "text");
    fireEvent.click(screen.getByRole("button", { name: "Ocultar senha" }));
    expect(senha).toHaveAttribute("type", "password");
    expect(calls).toHaveLength(0);
    fireEvent.click(submit);
    await waitFor(() => expect(authMock.signIn).toHaveBeenCalled());
    expect(calls[0]).toEqual({
      url: "/api/painel/conta/identidades/iniciar",
      body: {
        provider: "google",
        finalidade: "vincular",
        returnTo: "/flow/configuracoes",
        password: "minha-senha",
        code: "123456",
      },
    });
    expect(authMock.signIn).toHaveBeenCalledWith(
      "google",
      { redirectTo: "/flow/configuracoes" },
      { prompt: "select_account" },
    );
  });

  it("vínculo pendente: confirmar chama a rota e atualiza a tela", async () => {
    render(
      <MetodosAcessoCard
        methods={view({
          hasPassword: true,
          identities: [],
          pendingLink: {
            provider: "google",
            label: "Google",
            email: "nova@gmail.com",
          },
        })}
        notice="Confira e confirme o novo acesso abaixo."
        returnTo="/flow/configuracoes"
      />,
    );
    expect(screen.getByText(/nova@gmail.com/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Confirmar vínculo" }));
    await waitFor(() => expect(nav.refresh).toHaveBeenCalled());
    expect(calls[0]?.url).toBe("/api/painel/conta/identidades/confirmar");
  });

  it("erro do servidor aparece como alerta, sem detalhe técnico", async () => {
    reply = {
      status: 409,
      body: { error: "Este é o único jeito de entrar na sua conta." },
    };
    render(
      <MetodosAcessoCard
        methods={view({
          hasPassword: true,
          identities: [{ ...view().identities[0]!, removable: true }],
        })}
        notice={null}
        returnTo="/flow/configuracoes"
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: /Desvincular/ }));
    fireEvent.change(screen.getByLabelText("Senha atual"), {
      target: { value: "minha-senha" },
    });
    fireEvent.click(
      screen.getAllByRole("button", { name: "Desvincular" }).at(-1)!,
    );
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "único jeito de entrar",
    );
    expect(calls[0]?.body).toEqual({
      identityId: "id-google",
      password: "minha-senha",
    });
  });

  it("conta sem senha nem 2FA: depois do provedor, pede o código do e-mail", async () => {
    render(
      <MetodosAcessoCard
        methods={view({
          reauthenticated: true,
          identities: [
            { ...view().identities[0]!, removable: true },
            {
              ...view().identities[0]!,
              id: "id-ms",
              provider: "microsoft",
              label: "Microsoft",
              removable: true,
            },
          ],
        })}
        notice={null}
        returnTo="/flow/configuracoes"
      />,
    );
    fireEvent.click(
      screen.getAllByRole("button", { name: /Desvincular/ }).at(-1)!,
    );
    const submit = screen
      .getAllByRole("button", { name: "Desvincular" })
      .at(-1)!;
    expect(submit).toBeDisabled();
    fireEvent.change(
      screen.getByLabelText("Código enviado para pessoa@gmail.com"),
      { target: { value: "654321" } },
    );
    fireEvent.click(submit);
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0]).toEqual({
      url: "/api/painel/conta/identidades/desvincular",
      body: { identityId: "id-ms", code: "654321" },
    });
  });
});
