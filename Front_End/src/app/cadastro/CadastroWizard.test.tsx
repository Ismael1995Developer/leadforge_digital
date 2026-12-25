// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import "@testing-library/jest-dom/vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";

// O desafio real carrega script da Cloudflare: aqui um botão entrega o token.
vi.mock("@frontend/components/TurnstileWidget", () => ({
  TurnstileWidget: ({ onToken }: { onToken: (token: string) => void }) => (
    <button type="button" onClick={() => onToken("token-de-teste")}>
      resolver desafio
    </button>
  ),
}));

import { CadastroWizard } from "./CadastroWizard";

type FetchMock = ReturnType<typeof vi.fn>;

function stubFetch(
  handlers: Record<string, () => Response | Promise<Response>>,
) {
  const mock: FetchMock = vi.fn(async (url: string) => {
    const key = Object.keys(handlers).find((k) => String(url).includes(k));
    return key
      ? handlers[key]!()
      : new Response(JSON.stringify({}), { status: 404 });
  });
  vi.stubGlobal("fetch", mock);
  return mock;
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status });

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function type(label: string | RegExp, value: string) {
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
}

/** Feature-049: data de nascimento de adulto + declaração do ECA Digital. */
function fillAdult(birthDate = "1990-05-07") {
  type("Data de nascimento", birthDate);
  fireEvent.click(screen.getByLabelText(/Declaro, sob minha responsabilidade/));
}

async function reachAccessStep() {
  await screen.findByLabelText("Nome da organização");
  type("Nome da organização", "Escritório Teste");
  fireEvent.click(screen.getByRole("button", { name: "Continuar" }));
  type("Nome completo", "Maria da Silva");
  type("CPF", "52998224725");
  type(/Telefone/, "51999990000");
  fillAdult();
  fireEvent.click(screen.getByRole("button", { name: "Continuar" }));
  type("CEP", "90010000");
  await screen.findByLabelText("Rua");
  type("Rua", "Rua das Flores");
  type("Número", "100");
  type("Bairro", "Centro");
  type("Cidade", "Porto Alegre");
  type("UF", "RS");
  fireEvent.click(screen.getByRole("button", { name: "Continuar" }));
  await screen.findByLabelText("E-mail");
}

describe("CadastroWizard", () => {
  it("divide os dados em pessoais e endereço (5 etapas)", async () => {
    stubFetch({ "/api/turnstile": () => json({ siteKey: "k" }) });
    render(<CadastroWizard />);
    await screen.findByLabelText("Nome da organização");
    expect(screen.getByText("Etapa 1 de 5")).toBeInTheDocument();
    expect(screen.getByText("Endereço")).toBeInTheDocument();
  });

  it("menor de 18 não avança e vê a mensagem; a declaração nunca vem marcada (Feature-049)", async () => {
    stubFetch({ "/api/turnstile": () => json({ siteKey: "k" }) });
    render(<CadastroWizard />);
    await screen.findByLabelText("Nome da organização");
    type("Nome da organização", "Escritório Teste");
    fireEvent.click(screen.getByRole("button", { name: "Continuar" }));
    expect(
      screen.getByLabelText(/Declaro, sob minha responsabilidade/),
    ).not.toBeChecked();
    type("Nome completo", "Maria da Silva");
    type("CPF", "52998224725");
    type(/Telefone/, "51999990000");
    fillAdult("2015-01-01");
    expect(
      screen.getByText(/destinado exclusivamente a pessoas com 18 anos/),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Continuar" })).toBeDisabled();
    type("Data de nascimento", "1990-05-07");
    expect(screen.getByRole("button", { name: "Continuar" })).toBeEnabled();
  });

  it("preenche o endereço pelo CEP e a UF é uma lista", async () => {
    // Feature-036: o CEP vem da rota do servidor (ViaCEP → BrasilAPI).
    stubFetch({
      "/api/turnstile": () => json({ siteKey: "k" }),
      "/api/public/cep/90010000": () =>
        json({
          status: "ok",
          address: {
            address: "Rua dos Andradas",
            neighborhood: "Centro Histórico",
            city: "Porto Alegre",
            state: "RS",
          },
        }),
    });
    render(<CadastroWizard />);
    await screen.findByLabelText("Nome da organização");
    type("Nome da organização", "Escritório Teste");
    fireEvent.click(screen.getByRole("button", { name: "Continuar" }));
    type("Nome completo", "Maria da Silva");
    type("CPF", "52998224725");
    type(/Telefone/, "51999990000");
    fillAdult();
    fireEvent.click(screen.getByRole("button", { name: "Continuar" }));
    type("CEP", "90010000");
    await waitFor(() =>
      expect(screen.getByLabelText("Rua")).toHaveValue("Rua dos Andradas"),
    );
    expect(screen.getByLabelText("Bairro")).toHaveValue("Centro Histórico");
    expect(screen.getByLabelText("Cidade")).toHaveValue("Porto Alegre");
    const uf = screen.getByLabelText("UF") as HTMLSelectElement;
    expect(uf.tagName).toBe("SELECT");
    expect(uf).toHaveValue("RS");
  });

  it("CEP não encontrado não bloqueia: aviso e preenchimento manual", async () => {
    stubFetch({
      "/api/turnstile": () => json({ siteKey: "k" }),
      "/api/public/cep/99999999": () => json({ status: "not_found" }, 404),
    });
    render(<CadastroWizard />);
    await screen.findByLabelText("Nome da organização");
    type("Nome da organização", "Escritório Teste");
    fireEvent.click(screen.getByRole("button", { name: "Continuar" }));
    type("Nome completo", "Maria da Silva");
    type("CPF", "52998224725");
    type(/Telefone/, "51999990000");
    fillAdult();
    fireEvent.click(screen.getByRole("button", { name: "Continuar" }));
    type("CEP", "99999999");
    expect(await screen.findByText(/CEP não encontrado/)).toBeInTheDocument();
    type("Rua", "Rua Manual");
    expect(screen.getByLabelText("Rua")).toHaveValue("Rua Manual");
  });

  it("busca de CEP fora do ar é diferente de CEP inexistente e não bloqueia", async () => {
    stubFetch({
      "/api/turnstile": () => json({ siteKey: "k" }),
      "/api/public/cep/95080330": () => json({ status: "unavailable" }, 503),
    });
    render(<CadastroWizard />);
    await screen.findByLabelText("Nome da organização");
    type("Nome da organização", "Escritório Teste");
    fireEvent.click(screen.getByRole("button", { name: "Continuar" }));
    type("Nome completo", "Maria da Silva");
    type("CPF", "52998224725");
    type(/Telefone/, "51999990000");
    fillAdult();
    fireEvent.click(screen.getByRole("button", { name: "Continuar" }));
    type("CEP", "95080330");
    expect(
      await screen.findByText(/Não deu para buscar o CEP agora/),
    ).toBeInTheDocument();
    type("Rua", "Rua Manual");
    expect(screen.getByLabelText("Rua")).toHaveValue("Rua Manual");
  });

  it("o botão fica travado até o aceite dos termos e o token do Turnstile", async () => {
    stubFetch({ "/api/turnstile": () => json({ siteKey: "k" }) });
    render(<CadastroWizard />);
    await reachAccessStep();
    type("E-mail", "ismael@gmail.com");
    type("Senha", "senha-longa-123");
    const criar = screen.getByRole("button", { name: "Criar conta" });
    expect(criar).toBeDisabled();
    fireEvent.click(screen.getByLabelText(/Li e aceito/));
    expect(criar).toBeDisabled(); // ainda sem o token
    fireEvent.click(screen.getByRole("button", { name: "resolver desafio" }));
    expect(criar).toBeEnabled();
    expect(screen.getByRole("link", { name: "Termos de Uso" })).toHaveAttribute(
      "href",
      "/politicas/termos",
    );
    expect(
      screen.getByRole("link", { name: "Política de Privacidade" }),
    ).toHaveAttribute("href", "/politicas/privacidade");
  });

  it("o olho mostra e oculta a senha sem enviar o cadastro nem perder o valor", async () => {
    const fetchMock = stubFetch({
      "/api/turnstile": () => json({ siteKey: "k" }),
    });
    render(<CadastroWizard />);
    await reachAccessStep();
    type("E-mail", "pessoa@exemplo.test");
    type("Senha", "senha-longa-123");
    // Formulário pronto para enviar: se o olho fosse submit, o cadastro sairia.
    fireEvent.click(screen.getByLabelText(/Li e aceito/));
    fireEvent.click(screen.getByRole("button", { name: "resolver desafio" }));
    const senha = screen.getByLabelText("Senha");
    expect(senha).toHaveAttribute("type", "password");

    fireEvent.click(screen.getByRole("button", { name: "Mostrar senha" }));
    expect(senha).toHaveAttribute("type", "text");
    expect(senha).toHaveValue("senha-longa-123");
    fireEvent.click(screen.getByRole("button", { name: "Ocultar senha" }));
    expect(senha).toHaveAttribute("type", "password");
    expect(senha).toHaveValue("senha-longa-123");

    const chamadas = fetchMock.mock.calls.map(([url]) => String(url));
    expect(chamadas.some((url) => url.includes("/api/auth/cadastro"))).toBe(
      false,
    );
    expect(screen.getByRole("button", { name: "Criar conta" })).toBeEnabled();
  });

  it("sem chave do Turnstile não deixa enviar e avisa", async () => {
    stubFetch({ "/api/turnstile": () => json({ siteKey: null }) });
    render(<CadastroWizard />);
    await reachAccessStep();
    expect(
      await screen.findByText(/verificação de segurança/),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Criar conta" })).toBeDisabled();
  });

  it("etapa do e-mail mostra o endereço mascarado e Trocar e-mail volta ao acesso", async () => {
    const mock = stubFetch({
      "/api/turnstile": () => json({ siteKey: "k" }),
      "/api/auth/cadastro": () => json({ ok: true }),
    });
    render(<CadastroWizard />);
    await reachAccessStep();
    type("E-mail", "ismael@gmail.com");
    type("Senha", "senha-longa-123");
    fireEvent.click(screen.getByLabelText(/Li e aceito/));
    fireEvent.click(screen.getByRole("button", { name: "resolver desafio" }));
    fireEvent.click(screen.getByRole("button", { name: "Criar conta" }));
    await screen.findByText("Confirme seu e-mail");
    expect(screen.getByText("is***@gmail.com")).toBeInTheDocument();
    expect(screen.queryByText("ismael@gmail.com")).not.toBeInTheDocument();

    const body = JSON.parse(
      String(
        (
          mock.mock.calls.find((c) =>
            String(c[0]).includes("/api/auth/cadastro"),
          )?.[1] as RequestInit
        ).body,
      ),
    );
    expect(body).toMatchObject({
      acceptTerms: true,
      termsVersion: expect.any(String),
      privacyVersion: expect.any(String),
      birthDate: "1990-05-07",
      adultDeclaration: true,
      adultDeclarationVersion: expect.any(String),
    });

    fireEvent.click(screen.getByRole("button", { name: "Trocar e-mail" }));
    expect(await screen.findByLabelText("E-mail")).toHaveValue(
      "ismael@gmail.com",
    );
    expect(screen.getByText("Etapa 4 de 5")).toBeInTheDocument();
  });
});
