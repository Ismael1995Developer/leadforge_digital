// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";

const authMock = vi.hoisted(() => ({ signIn: vi.fn() }));
vi.mock("next-auth/react", () => authMock);

import { SocialSignInButtons } from "./SocialSignInButtons";

const GOOGLE = { key: "google" as const, label: "Google" };
const MICROSOFT = { key: "microsoft" as const, label: "Microsoft" };

const calls: { url: string; body: Record<string, unknown> }[] = [];
let reply: { status: number; body: Record<string, unknown> };
let hold: Promise<void> | null = null;

beforeEach(() => {
  calls.length = 0;
  hold = null;
  reply = { status: 200, body: { ok: true, authjsId: "google" } };
  authMock.signIn.mockReset();
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url, body: JSON.parse(String(init?.body ?? "{}")) });
      if (hold) await hold;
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

describe("SocialSignInButtons (076.7)", () => {
  it("sem provedor ligado não renderiza nada (nem o divisor)", () => {
    const { container } = render(
      <SocialSignInButtons providers={[]} request={{ next: null }} />,
    );
    expect(container).toBeEmptyDOMElement();
  });

  it("primeira versão: só o Google, com o texto oficial e sem Microsoft", () => {
    render(<SocialSignInButtons providers={[GOOGLE]} request={{}} />);
    const google = screen.getByRole("button", {
      name: "Continuar com o Google",
    });
    expect(google).toHaveAttribute("type", "button");
    expect(screen.queryByText(/Microsoft/)).toBeNull();
    // O logo é decorativo: o nome do botão é só o texto.
    expect(google.querySelector("svg")).toHaveAttribute("aria-hidden", "true");
    expect(screen.getByText("ou com e-mail")).toBeInTheDocument();
  });

  it("login: chama o iniciar com o destino e segue para o Google; enquanto abre, fica ocupado", async () => {
    let release!: () => void;
    hold = new Promise((r) => (release = r));
    render(
      <SocialSignInButtons
        providers={[GOOGLE, MICROSOFT]}
        request={{ next: "/flow" }}
      />,
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Continuar com o Google" }),
    );
    const opening = await screen.findByRole("button", {
      name: "Abrindo o Google…",
    });
    expect(opening).toHaveAttribute("aria-busy", "true");
    expect(opening).toBeDisabled();
    // O outro botão também trava: um clique por vez.
    expect(
      screen.getByRole("button", { name: "Entrar com a Microsoft" }),
    ).toBeDisabled();
    release();
    await waitFor(() => expect(authMock.signIn).toHaveBeenCalledTimes(1));
    expect(calls).toEqual([
      {
        url: "/api/auth/social/iniciar",
        body: { provider: "google", next: "/flow" },
      },
    ]);
    expect(authMock.signIn).toHaveBeenCalledWith("google", {
      redirectTo: "/login/social",
    });
  });

  it("cadastro do teste: manda o contexto do cadastro e volta para /cadastro/social", async () => {
    render(
      <SocialSignInButtons
        providers={[GOOGLE]}
        request={{ cadastro: { produto: "erp_juridico", intencao: "teste" } }}
        variant="light"
      />,
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Continuar com o Google" }),
    );
    await waitFor(() => expect(authMock.signIn).toHaveBeenCalled());
    expect(calls[0]!.body).toEqual({
      provider: "google",
      cadastro: { produto: "erp_juridico", intencao: "teste" },
    });
    expect(authMock.signIn).toHaveBeenCalledWith("google", {
      redirectTo: "/cadastro/social",
    });
  });

  it("provedor recusado pelo servidor: alerta genérico, botão volta e não sai da tela", async () => {
    reply = { status: 404, body: { error: "Indisponível." } };
    render(<SocialSignInButtons providers={[GOOGLE]} request={{}} />);
    fireEvent.click(
      screen.getByRole("button", { name: "Continuar com o Google" }),
    );
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(
      "Não foi possível abrir o Google agora. Tente de novo ou use e-mail e senha.",
    );
    expect(alert).not.toHaveTextContent("Indisponível");
    expect(
      screen.getByRole("button", { name: "Continuar com o Google" }),
    ).toBeEnabled();
    expect(authMock.signIn).not.toHaveBeenCalled();
  });

  it("limite de tentativas: mostra o texto do servidor", async () => {
    reply = {
      status: 429,
      body: { error: "Muitas tentativas. Aguarde alguns minutos." },
    };
    render(<SocialSignInButtons providers={[GOOGLE]} request={{}} />);
    fireEvent.click(
      screen.getByRole("button", { name: "Continuar com o Google" }),
    );
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Muitas tentativas. Aguarde alguns minutos.",
    );
  });

  it("falha de rede: alerta genérico", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new TypeError("offline");
      }),
    );
    render(<SocialSignInButtons providers={[GOOGLE]} request={{}} />);
    fireEvent.click(
      screen.getByRole("button", { name: "Continuar com o Google" }),
    );
    expect(await screen.findByRole("alert")).toHaveTextContent(
      /Não foi possível abrir o Google agora/,
    );
  });

  it("076.8: vindo do LegisPro, abre o Google sozinho uma vez e tira o `via` do endereço", async () => {
    window.history.replaceState(
      null,
      "",
      "/login?next=%2Fapi%2Fsaas%2Flegispro%2Fentrar&via=google",
    );
    const { rerender } = render(
      <SocialSignInButtons
        providers={[GOOGLE]}
        request={{ next: "/api/saas/legispro/entrar" }}
        autoStart="google"
      />,
    );
    await waitFor(() => expect(authMock.signIn).toHaveBeenCalledTimes(1));
    expect(calls[0]!.body).toEqual({
      provider: "google",
      next: "/api/saas/legispro/entrar",
    });
    expect(window.location.search).toBe(
      "?next=%2Fapi%2Fsaas%2Flegispro%2Fentrar",
    );
    rerender(
      <SocialSignInButtons
        providers={[GOOGLE]}
        request={{ next: "/api/saas/legispro/entrar" }}
        autoStart="google"
      />,
    );
    await new Promise((r) => setTimeout(r, 20));
    expect(calls).toHaveLength(1);
  });

  it("076.8: provedor fora da lista não abre sozinho", async () => {
    render(
      <SocialSignInButtons
        providers={[GOOGLE]}
        request={{ next: null }}
        autoStart="microsoft"
      />,
    );
    await new Promise((r) => setTimeout(r, 20));
    expect(calls).toHaveLength(0);
    expect(authMock.signIn).not.toHaveBeenCalled();
  });
});
