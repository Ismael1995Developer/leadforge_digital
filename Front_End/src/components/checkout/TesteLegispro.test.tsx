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
import { TesteLegispro } from "./TesteLegispro";

// Feature-074.3c — tela do teste grátis: só e-mail e senha.

type Call = { url: string; body: unknown };
let calls: Call[] = [];
let cadastroResponse: { status: number; body: object } = {
  status: 200,
  body: { ok: true },
};

beforeEach(() => {
  calls = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      calls.push({
        url,
        body: init?.body ? JSON.parse(String(init.body)) : undefined,
      });
      if (url === "/api/turnstile") {
        return new Response(JSON.stringify({ siteKey: null }), {
          status: 200,
        });
      }
      if (url === "/api/auth/cadastro") {
        return new Response(JSON.stringify(cadastroResponse.body), {
          status: cadastroResponse.status,
          headers: { "content-type": "application/json" },
        });
      }
      return new Response("{}", { status: 404 });
    }),
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  cadastroResponse = { status: 200, body: { ok: true } };
});

function preencher() {
  fireEvent.change(screen.getByLabelText(/e-mail/i), {
    target: { value: "pessoa@exemplo.test" },
  });
  fireEvent.change(screen.getByLabelText(/^senha/i), {
    target: { value: "x".repeat(12) },
  });
  for (const box of screen.getAllByRole("checkbox")) {
    if (!(box as HTMLInputElement).checked) fireEvent.click(box);
  }
}

describe("TesteLegispro — fase conta", () => {
  it("não pede data de nascimento, CPF, telefone, endereço, plano nem cartão", () => {
    render(<TesteLegispro initial="conta" />);
    expect(screen.queryByLabelText(/nascimento/i)).toBeNull();
    expect(screen.queryByLabelText(/cpf|cnpj/i)).toBeNull();
    expect(screen.queryByLabelText(/telefone/i)).toBeNull();
    expect(screen.queryByLabelText(/cep|endereço/i)).toBeNull();
    expect(screen.queryByText(/cartão de crédito/i)).toBeNull();
    // Nenhuma caixa vem marcada.
    for (const box of screen.getAllByRole("checkbox")) {
      expect(box).not.toBeChecked();
    }
    expect(screen.getByRole("link", { name: "Entrar" })).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "Esqueci a senha" }),
    ).toHaveAttribute("href", "/recuperar-senha");
  });

  it("envia intenção de teste sem data e sem contato; segue para o código", async () => {
    render(<TesteLegispro initial="conta" />);
    await waitFor(() =>
      expect(calls.some((c) => c.url === "/api/turnstile")).toBe(true),
    );
    preencher();
    const botao = screen.getByRole("button", {
      name: "Começar o teste grátis",
    });
    await waitFor(() => expect(botao).toBeEnabled());
    fireEvent.click(botao);
    await waitFor(() =>
      expect(calls.some((c) => c.url === "/api/auth/cadastro")).toBe(true),
    );
    const body = calls.find((c) => c.url === "/api/auth/cadastro")
      ?.body as Record<string, unknown>;
    expect(body.intencao).toBe("teste");
    expect(body.produto).toBe("erp_juridico");
    expect(body).not.toHaveProperty("birthDate");
    expect(body).not.toHaveProperty("contact");
    expect(body).not.toHaveProperty("plano");
    expect(
      await screen.findByRole("button", { name: "Confirmar e continuar" }),
    ).toBeVisible();
  });

  it("teste indisponível no servidor: explica e oferece exemplo e planos", async () => {
    cadastroResponse = {
      status: 409,
      body: { error: "indisponível", trialUnavailable: true },
    };
    render(<TesteLegispro initial="conta" />);
    await waitFor(() =>
      expect(calls.some((c) => c.url === "/api/turnstile")).toBe(true),
    );
    preencher();
    const botao = screen.getByRole("button", {
      name: "Começar o teste grátis",
    });
    await waitFor(() => expect(botao).toBeEnabled());
    fireEvent.click(botao);
    expect(
      await screen.findByRole("link", { name: /ver exemplo de publicação/i }),
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /ver planos/i })).toBeVisible();
  });
});

describe("TesteLegispro — fase pronto", () => {
  it("mostra o fim do teste no horário de Brasília (caso de referência)", () => {
    render(
      <TesteLegispro initial="pronto" endsAt="2026-12-23T13:00:00.000Z" />,
    );
    expect(screen.getByText("23/12/2026 às 10:00")).toBeVisible();
    expect(screen.getByText(/horário de/)).toBeVisible();
  });
});

describe("TesteLegispro com o Google (Feature-076.7)", () => {
  it("sem provedor ligado: só e-mail e senha, nenhum botão social", () => {
    render(<TesteLegispro initial="conta" />);
    expect(screen.queryByRole("button", { name: /Google/ })).toBeNull();
    expect(screen.getByLabelText(/e-mail/i)).toBeInTheDocument();
  });

  it("com o Google ligado: botão acima do formulário, que continua igual", () => {
    render(
      <TesteLegispro
        initial="conta"
        socialProviders={[{ key: "google", label: "Google" }]}
      />,
    );
    const google = screen.getByRole("button", {
      name: "Continuar com o Google",
    });
    const email = screen.getByLabelText(/e-mail/i);
    // O botão vem antes do campo (ordem de leitura e do Tab).
    expect(
      google.compareDocumentPosition(email) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(screen.getByText("ou crie com e-mail e senha")).toBeInTheDocument();
    expect(screen.queryByText(/Microsoft/)).toBeNull();
    expect(screen.getByLabelText(/^senha/i)).toBeInTheDocument();
  });
});
