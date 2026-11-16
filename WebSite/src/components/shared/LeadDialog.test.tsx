// @vitest-environment jsdom
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "@testing-library/jest-dom/vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { trackGaLead } from "@backend/lib/tracking";
import { LeadDialog } from "./LeadDialog";

vi.mock("@backend/lib/tracking", () => ({
  trackFbqEvent: vi.fn(),
  trackGaLead: vi.fn(),
}));

/** Quem abre o diálogo, como no site: um botão que passa a origem. */
function Harness({ origin = "FlowHero" }: { origin?: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button onClick={() => setOpen(true)}>Abrir</button>
      <LeadDialog
        isOpen={open}
        onClose={() => setOpen(false)}
        origin={origin}
      />
    </>
  );
}

function abrir() {
  render(<Harness />);
  const abridor = screen.getByRole("button", { name: "Abrir" });
  abridor.focus();
  fireEvent.click(abridor);
  return abridor;
}

const tab = (shiftKey = false) =>
  fireEvent.keyDown(document, { key: "Tab", shiftKey });

beforeEach(() => {
  vi.stubGlobal("crypto", { randomUUID: () => "evt-teste" });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("LeadDialog: foco e teclado (WAI-ARIA)", () => {
  it("ao abrir, o foco entra no diálogo, no primeiro campo", () => {
    abrir();
    const dialog = screen.getByRole("dialog");
    expect(dialog).toHaveAttribute("aria-modal", "true");
    expect(dialog).toHaveAccessibleName("Conversar com a equipe");
    expect(dialog.contains(document.activeElement)).toBe(true);
    expect(document.activeElement).toBe(
      screen.getByPlaceholderText("Como você se chama?"),
    );
  });

  it("Tab no último elemento volta ao primeiro; Shift+Tab no primeiro vai ao último; o honeypot nunca recebe foco", () => {
    abrir();
    const fechar = screen.getByRole("button", { name: "Fechar" });
    const enviar = screen.getByRole("button", { name: /Enviar solicitação/ });
    enviar.focus();
    tab();
    expect(document.activeElement).toBe(fechar);
    tab(true);
    expect(document.activeElement).toBe(enviar);
    const honeypot = document.querySelector<HTMLInputElement>(
      "input[aria-hidden='true']",
    )!;
    expect(honeypot).not.toBeNull();
    expect(honeypot.tabIndex).toBe(-1);
  });

  it("se o foco escapar do diálogo, Tab o traz de volta", () => {
    const abridor = abrir();
    abridor.focus();
    tab();
    expect(screen.getByRole("dialog").contains(document.activeElement)).toBe(
      true,
    );
  });

  it("Esc fecha e o foco volta ao botão que abriu", () => {
    const abridor = abrir();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(abridor);
  });

  it("o botão Fechar também devolve o foco ao acionador", () => {
    const abridor = abrir();
    fireEvent.click(screen.getByRole("button", { name: "Fechar" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(abridor);
  });

  it("Pessoa Física e CNPJ informam o estado ao leitor de tela", () => {
    abrir();
    const pf = screen.getByText("Pessoa Física").closest("button")!;
    const pj = screen.getByText(/CNPJ \(empresa\)/).closest("button")!;
    expect(pf).toHaveAttribute("aria-pressed", "true");
    expect(pj).toHaveAttribute("aria-pressed", "false");
    fireEvent.click(pj);
    expect(pj).toHaveAttribute("aria-pressed", "true");
    expect(pf).toHaveAttribute("aria-pressed", "false");
  });
});

describe("LeadDialog: validação e envio preservados", () => {
  function preencher() {
    fireEvent.change(screen.getByPlaceholderText("Como você se chama?"), {
      target: { value: "Pessoa de teste" },
    });
    fireEvent.change(screen.getByPlaceholderText("(54) 99999-9999"), {
      target: { value: "54999999999" },
    });
    fireEvent.change(screen.getByPlaceholderText("voce@email.com"), {
      target: { value: "teste@example.test" },
    });
    fireEvent.change(screen.getByPlaceholderText(/Ex\.: quero anunciar/), {
      target: { value: "Quero conhecer o produto." },
    });
  }

  it("campos obrigatórios vazios não enviam nada", () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    abrir();
    fireEvent.click(screen.getByRole("button", { name: /Enviar solicitação/ }));
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("envia para /api/public/leads com a origem da página e leva o foco à confirmação", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ eventId: "evt-servidor" }),
    });
    vi.stubGlobal("fetch", fetchMock);
    abrir();
    preencher();
    await act(async () => {
      fireEvent.submit(screen.getByRole("dialog").querySelector("form")!);
    });
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("/api/public/leads");
    const body = JSON.parse(init.body);
    expect(body).toMatchObject({
      origin: "FlowHero",
      nome: "Pessoa de teste",
      email: "teste@example.test",
      personType: "PF",
      website: "",
    });
    await screen.findByText("Recebemos sua solicitação!");
    // Feature-034.4: o lead vira `generate_lead` no GA4, sem dado pessoal
    // (034.5: uma vez por envio — a chave é o eventId devolvido pelo servidor)
    expect(trackGaLead).toHaveBeenCalledTimes(1);
    expect(trackGaLead).toHaveBeenCalledWith("lead_dialog", {
      dedupKey: "evt-servidor",
      extra: { cta_origin: "FlowHero" },
    });
    // o formulário saiu da tela: o foco não pode cair no body
    const ok = document.querySelector<HTMLElement>("[data-autofocus]")!;
    expect(ok).toHaveTextContent("Fechar");
    expect(document.activeElement).toBe(ok);
  });

  it("erro do servidor aparece e o foco segue dentro do diálogo", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: false,
        json: async () => ({ error: "Limite atingido." }),
      }),
    );
    abrir();
    preencher();
    await act(async () => {
      fireEvent.submit(screen.getByRole("dialog").querySelector("form")!);
    });
    expect(await screen.findByText("Limite atingido.")).toBeInTheDocument();
    expect(screen.getByRole("dialog").contains(document.activeElement)).toBe(
      true,
    );
  });
});
