// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { WaitlistForm } from "./WaitlistForm";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const list = {
  title: "Módulo novo",
  description: "Em breve",
  ctaLabel: "Quero entrar na lista",
  purpose: "Avisar do lançamento",
  consentText: "Autorizo o contato sobre o lançamento.",
  consentVersion: 3,
  interests: ["processos"],
  open: true,
  noindex: true,
};

function mockApi(status = 200) {
  const calls: Array<{ url: string; body?: string }> = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url, body: init?.body as string | undefined });
      if (url === "/api/turnstile") {
        return { ok: true, json: async () => ({ siteKey: null }) };
      }
      return {
        ok: status === 200,
        status,
        json: async () =>
          status === 200 ? { ok: true } : { error: "Mensagem do servidor" },
      };
    }),
  );
  return calls;
}

describe("WaitlistForm", () => {
  it("só envia com nome, e-mail e aceite; mostra finalidade e texto do aceite", async () => {
    mockApi();
    render(<WaitlistForm slug="lp" list={list} />);
    expect(screen.getByText("Avisar do lançamento")).toBeInTheDocument();
    expect(
      screen.getByText("Autorizo o contato sobre o lançamento."),
    ).toBeInTheDocument();
    const enviar = screen.getByRole("button", {
      name: "Quero entrar na lista",
    });
    expect(enviar).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Nome"), {
      target: { value: "Maria Silva" },
    });
    fireEvent.change(screen.getByLabelText("E-mail"), {
      target: { value: "maria@exemplo.test" },
    });
    expect(enviar).toBeDisabled();
    fireEvent.click(screen.getByRole("checkbox"));
    await waitFor(() => expect(enviar).not.toBeDisabled());
  });

  it("envia a versão do aceite que a pessoa viu e mostra sucesso uniforme", async () => {
    const calls = mockApi();
    render(<WaitlistForm slug="lp" list={list} />);
    fireEvent.change(screen.getByLabelText("Nome"), {
      target: { value: "Maria Silva" },
    });
    fireEvent.change(screen.getByLabelText("E-mail"), {
      target: { value: "maria@exemplo.test" },
    });
    fireEvent.click(screen.getByRole("checkbox"));
    fireEvent.click(
      screen.getByRole("button", { name: "Quero entrar na lista" }),
    );
    expect(
      await screen.findByText(/Recebemos o seu pedido/),
    ).toBeInTheDocument();
    const post = calls.find(
      (c) => c.url === "/api/public/saas/lista-espera/lp",
    )!;
    expect(JSON.parse(post.body!)).toMatchObject({
      consent: true,
      consentVersion: 3,
      email: "maria@exemplo.test",
    });
  });

  it("erro do servidor aparece e o formulário continua", async () => {
    mockApi(409);
    render(<WaitlistForm slug="lp" list={list} />);
    fireEvent.change(screen.getByLabelText("Nome"), {
      target: { value: "Maria Silva" },
    });
    fireEvent.change(screen.getByLabelText("E-mail"), {
      target: { value: "maria@exemplo.test" },
    });
    fireEvent.click(screen.getByRole("checkbox"));
    fireEvent.click(
      screen.getByRole("button", { name: "Quero entrar na lista" }),
    );
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Mensagem do servidor",
    );
  });

  it("lista fechada não mostra o formulário", () => {
    mockApi();
    render(<WaitlistForm slug="lp" list={{ ...list, open: false }} />);
    expect(
      screen.getByText("Esta lista não está recebendo inscrições agora."),
    ).toBeInTheDocument();
    expect(screen.queryByLabelText("Nome")).toBeNull();
  });

  it("descadastro pede só o e-mail e responde sem confirmar se existia", async () => {
    const calls = mockApi();
    render(<WaitlistForm slug="lp" list={list} mode="unsubscribe" />);
    expect(screen.queryByLabelText("Nome")).toBeNull();
    fireEvent.change(screen.getByLabelText("E-mail"), {
      target: { value: "maria@exemplo.test" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Remover meu e-mail" }));
    expect(
      await screen.findByText(/Se este e-mail estava na lista/),
    ).toBeInTheDocument();
    expect(
      calls.some(
        (c) => c.url === "/api/public/saas/lista-espera/lp/descadastro",
      ),
    ).toBe(true);
  });
});
