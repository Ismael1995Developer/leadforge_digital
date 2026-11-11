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
import type { SupportRequestDTO } from "@backend/lib/saas-support/types";
import { FlowSuporte } from "./FlowSuporte";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const item: SupportRequestDTO = {
  id: "cm" + "a".repeat(23),
  category: "BILLING",
  subject: "Cobrança duplicada",
  status: "OPEN",
  protocol: "OS-2026-0042",
  createdAt: "2026-11-10T12:00:00.000Z",
};

function stub(items: SupportRequestDTO[] | number, post = 201) {
  vi.stubGlobal("crypto", {
    randomUUID: () => "11111111-2222-3333-4444-555555555555",
  });
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    if (init?.method === "POST") {
      return {
        ok: post < 400,
        status: post,
        json: async () =>
          post < 400 ? { request: item } : { error: "Muitas tentativas." },
      };
    }
    if (String(url).endsWith(item.id)) {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          request: {
            ...item,
            description: "Vi duas cobranças do mesmo plano.",
          },
        }),
      };
    }
    if (typeof items === "number") {
      return { ok: false, status: items, json: async () => ({ error: "x" }) };
    }
    return { ok: true, status: 200, json: async () => ({ items }) };
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

describe("FlowSuporte", () => {
  it("lista os chamados com situação em palavras e protocolo", async () => {
    stub([item]);
    render(<FlowSuporte />);
    expect(await screen.findByText("Cobrança duplicada")).toBeInTheDocument();
    expect(screen.getByText("Em análise")).toBeInTheDocument();
    expect(screen.getByText(/Protocolo OS-2026-0042/)).toBeInTheDocument();
    expect(screen.getByText(/Financeiro e cobranças · /)).toBeInTheDocument();
  });

  it("estado vazio e erro com nova tentativa", async () => {
    stub([]);
    const a = render(<FlowSuporte />);
    expect(await screen.findByText("Nenhum chamado ainda")).toBeInTheDocument();
    a.unmount();
    stub(500);
    render(<FlowSuporte />);
    expect(
      await screen.findByRole("button", { name: "Tentar de novo" }),
    ).toBeInTheDocument();
  });

  it("só habilita o envio com assunto e descrição, e envia a categoria e a chave de idempotência", async () => {
    const fetchMock = stub([]);
    render(<FlowSuporte />);
    const enviar = await screen.findByRole("button", {
      name: "Enviar chamado",
    });
    expect(enviar).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Sobre o quê?"), {
      target: { value: "COUPON" },
    });
    fireEvent.change(screen.getByLabelText("Assunto"), {
      target: { value: "Cupom não aplicou" },
    });
    fireEvent.change(screen.getByLabelText(/O que aconteceu/), {
      target: { value: "Digitei o cupom e nada mudou no valor." },
    });
    expect(enviar).toBeEnabled();
    fireEvent.click(enviar);
    await waitFor(() =>
      expect(screen.getByRole("status", { name: "" })).toBeDefined(),
    );
    const post = fetchMock.mock.calls.find(([, i]) => i?.method === "POST")!;
    expect(post[0]).toBe("/api/flow/chamados");
    expect(JSON.parse(String(post[1]?.body))).toEqual({
      category: "COUPON",
      subject: "Cupom não aplicou",
      description: "Digitei o cupom e nada mudou no valor.",
      idempotencyKey: "flow-11111111222233334444555555555555",
    });
    expect(await screen.findByText(/Chamado enviado/)).toBeInTheDocument();
    // o formulário limpa
    expect(screen.getByLabelText("Assunto")).toHaveValue("");
  });

  it("limite de envios (429) mostra o aviso e não marca sucesso", async () => {
    stub([], 429);
    render(<FlowSuporte />);
    fireEvent.change(await screen.findByLabelText("Assunto"), {
      target: { value: "Algo errado" },
    });
    fireEvent.change(screen.getByLabelText(/O que aconteceu/), {
      target: { value: "Descrição com mais de dez letras." },
    });
    fireEvent.click(screen.getByRole("button", { name: "Enviar chamado" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "muitos chamados",
    );
    expect(screen.queryByText(/Chamado enviado/)).not.toBeInTheDocument();
  });

  it("ver detalhes carrega a descrição só quando pedido", async () => {
    const fetchMock = stub([item]);
    render(<FlowSuporte />);
    fireEvent.click(
      await screen.findByRole("button", { name: "Ver detalhes" }),
    );
    expect(await screen.findByText(/Vi duas cobranças/)).toBeInTheDocument();
    expect(
      fetchMock.mock.calls.some(([u]) => String(u).endsWith(item.id)),
    ).toBe(true);
  });
});
