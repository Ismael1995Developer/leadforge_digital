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

import { SocialSignupForm } from "./SocialSignupForm";

type Reply = { status: number; body: Record<string, unknown> };
let replies: Reply[] = [];
const posted: Record<string, unknown>[] = [];

beforeEach(() => {
  replies = [];
  posted.length = 0;
  nav.push.mockReset();
  authMock.signIn.mockReset();
  authMock.signIn.mockResolvedValue({ ok: true });
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      if (url === "/api/turnstile") {
        return new Response(JSON.stringify({ siteKey: null }));
      }
      posted.push(JSON.parse(String(init?.body)));
      const next = replies.shift() ?? { status: 500, body: {} };
      return new Response(JSON.stringify(next.body), { status: next.status });
    }),
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function fillRequired() {
  fireEvent.click(screen.getByLabelText(/18 anos/i));
  fireEvent.click(screen.getByRole("checkbox", { name: /Li e aceito/ }));
}

describe("076.5 /cadastro/social", () => {
  it("Gmail comprovado: sem senha, sem produto no corpo; conta criada abre a sessão pelo social-ticket", async () => {
    replies.push({
      status: 200,
      body: { ok: true, step: "entrar", next: "/checkout?intencao=teste" },
    });
    render(
      <SocialSignupForm
        provider="google"
        providerEmail="pessoa@gmail.com"
        emailProven
        name="Pessoa"
        codeEmail={null}
      />,
    );
    expect(screen.queryByLabelText(/senha/i)).toBeNull();
    const button = screen.getByRole("button", {
      name: "Começar o teste grátis",
    });
    await waitFor(() => expect(button).toBeDisabled());
    fillRequired();
    await waitFor(() => expect(button).toBeEnabled());
    fireEvent.click(button);
    await waitFor(() =>
      expect(nav.push).toHaveBeenCalledWith("/checkout?intencao=teste"),
    );
    expect(authMock.signIn).toHaveBeenCalledWith(
      "social-ticket",
      expect.objectContaining({ redirect: false }),
    );
    const body = posted[0]!;
    expect(body.acceptTerms).toBe(true);
    expect(body.adultDeclaration).toBe(true);
    for (const key of ["password", "produto", "intencao", "email", "code"]) {
      expect(body).not.toHaveProperty(key);
    }
  });

  it("e-mail não comprovado: pede o código e reenvia o mesmo formulário com ele", async () => {
    replies.push(
      {
        status: 200,
        body: { ok: true, step: "codigo", email: "pessoa@empresa.example" },
      },
      { status: 400, body: { error: "Código inválido ou expirado." } },
      {
        status: 200,
        body: { ok: true, step: "entrar", next: "/checkout?intencao=teste" },
      },
    );
    render(
      <SocialSignupForm
        provider="microsoft"
        providerEmail="pessoa@empresa.example"
        emailProven={false}
        name={null}
        codeEmail={null}
      />,
    );
    fillRequired();
    fireEvent.click(
      await screen.findByRole("button", { name: "Começar o teste grátis" }),
    );
    const code = await screen.findByLabelText("Código");
    expect(screen.getByRole("status")).toHaveTextContent(
      "pessoa@empresa.example",
    );
    fireEvent.change(code, { target: { value: "12a3456" } });
    expect(code).toHaveValue("123456");
    fireEvent.click(
      screen.getByRole("button", { name: "Confirmar e criar a conta" }),
    );
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Código inválido",
    );
    expect(authMock.signIn).not.toHaveBeenCalled();
    fireEvent.click(
      screen.getByRole("button", { name: "Confirmar e criar a conta" }),
    );
    await waitFor(() => expect(nav.push).toHaveBeenCalled());
    expect(posted[2]).toMatchObject({
      code: "123456",
      acceptTerms: true,
      adultDeclaration: true,
    });
  });

  it("provedor sem e-mail: campo de e-mail obrigatório e enviado", async () => {
    replies.push({
      status: 200,
      body: { ok: true, step: "codigo", email: "eu@exemplo.test" },
    });
    render(
      <SocialSignupForm
        provider="microsoft"
        providerEmail={null}
        emailProven={false}
        name={null}
        codeEmail={null}
      />,
    );
    fillRequired();
    const button = screen.getByRole("button", {
      name: "Começar o teste grátis",
    });
    await waitFor(() => expect(button).toBeDisabled());
    fireEvent.change(screen.getByLabelText("E-mail"), {
      target: { value: "eu@exemplo.test" },
    });
    await waitFor(() => expect(button).toBeEnabled());
    fireEvent.click(button);
    await screen.findByLabelText("Código");
    expect(posted[0]).toMatchObject({ email: "eu@exemplo.test" });
  });

  it("ticket vencido ou conta existente: explica e oferece o login, sem tentar a sessão", async () => {
    replies.push({
      status: 409,
      body: { error: "Já existe uma conta com este e-mail.", existing: true },
    });
    render(
      <SocialSignupForm
        provider="google"
        providerEmail="pessoa@gmail.com"
        emailProven
        name={null}
        codeEmail={null}
      />,
    );
    fillRequired();
    fireEvent.click(
      await screen.findByRole("button", { name: "Começar o teste grátis" }),
    );
    expect(
      await screen.findByRole("link", { name: "Ir para o login" }),
    ).toHaveAttribute("href", "/login");
    expect(authMock.signIn).not.toHaveBeenCalled();
  });
});
