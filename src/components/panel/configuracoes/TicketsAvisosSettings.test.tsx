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
import { TicketsAvisosSettings } from "./TicketsAvisosSettings";

/**
 * O e-mail que recebe os novos chamados — outro cadastro que o do aprovador.
 * A tela não os mistura, e não deixa salvar o que não mudou.
 */

const fetchMock = vi.fn();

function api(atual: string | null, put?: { ok: boolean; body: unknown }) {
  fetchMock.mockImplementation((_url: string, init?: RequestInit) => {
    if (init?.method === "PUT") {
      return Promise.resolve({
        ok: put?.ok ?? true,
        json: async () => put?.body ?? { newTicketEmail: atual },
      });
    }
    return Promise.resolve({
      ok: true,
      json: async () => ({ newTicketEmail: atual }),
    });
  });
}

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const campo = () =>
  screen.getByLabelText(/E-mail que recebe os novos chamados/i);
const salvar = () => screen.getByRole("button", { name: /^Salvar$/ });

describe("TicketsAvisosSettings", () => {
  it("carrega o e-mail já cadastrado", async () => {
    api("atendimento@equipe.test");
    render(<TicketsAvisosSettings />);
    expect(
      await screen.findByDisplayValue("atendimento@equipe.test"),
    ).toBeVisible();
  });

  it("sem cadastro, o campo vem vazio e explica que vale o padrão do espaço", async () => {
    api(null);
    render(<TicketsAvisosSettings />);

    expect(await screen.findByLabelText(/E-mail que recebe/i)).toHaveValue("");
    expect(screen.getByText(/vale o endereço padrão do espaço/i)).toBeVisible();
  });

  it("deixa claro que NÃO é o aprovador", async () => {
    api(null);
    render(<TicketsAvisosSettings />);
    await screen.findByLabelText(/E-mail que recebe/i);

    expect(screen.getByText(/não é o aprovador/i)).toBeVisible();
    expect(screen.getByText(/Chamados — Aprovação/)).toBeVisible();
  });

  it("descreve o que o e-mail contém e que a equipe também é avisada no sino", async () => {
    api(null);
    render(<TicketsAvisosSettings />);
    await screen.findByLabelText(/E-mail que recebe/i);

    expect(
      screen.getByText(
        /número da OS, o título, a categoria, a prioridade informada, a data e o link/i,
      ),
    ).toBeVisible();
    expect(screen.getByText(/pelo sino/i)).toBeVisible();
  });

  it("Salvar fica desabilitado enquanto nada mudou", async () => {
    api("atendimento@equipe.test");
    render(<TicketsAvisosSettings />);
    await screen.findByDisplayValue("atendimento@equipe.test");

    expect(salvar()).toBeDisabled();

    fireEvent.change(campo(), { target: { value: "outro@equipe.test" } });
    expect(salvar()).toBeEnabled();

    fireEvent.change(campo(), { target: { value: "atendimento@equipe.test" } });
    expect(salvar()).toBeDisabled();
  });

  it("salva pelo PUT com o e-mail digitado e mostra a confirmação", async () => {
    api(null, { ok: true, body: { newTicketEmail: "novo@equipe.test" } });
    render(<TicketsAvisosSettings />);
    await screen.findByLabelText(/E-mail que recebe/i);

    fireEvent.change(campo(), { target: { value: "  novo@equipe.test  " } });
    fireEvent.click(salvar());

    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/painel/tickets/avisos",
        expect.objectContaining({ method: "PUT" }),
      ),
    );
    const put = fetchMock.mock.calls.find(([, i]) => i?.method === "PUT");
    expect(JSON.parse(put![1].body)).toEqual({
      newTicketEmail: "novo@equipe.test",
    });
    expect(await screen.findByText(/Salvo!/)).toBeVisible();
    expect(campo()).toHaveValue("novo@equipe.test");
  });

  it("apagar o campo e salvar LIMPA o cadastro (envia null)", async () => {
    api("atendimento@equipe.test", {
      ok: true,
      body: { newTicketEmail: null },
    });
    render(<TicketsAvisosSettings />);
    await screen.findByDisplayValue("atendimento@equipe.test");

    fireEvent.change(campo(), { target: { value: "" } });
    fireEvent.click(salvar());

    await waitFor(() => expect(screen.getByText(/Salvo!/)).toBeVisible());
    const put = fetchMock.mock.calls.find(([, i]) => i?.method === "PUT");
    expect(JSON.parse(put![1].body)).toEqual({ newTicketEmail: null });
  });

  it("mostra o erro do servidor (e-mail inválido) e NÃO afirma que salvou", async () => {
    api(null, {
      ok: false,
      body: {
        error: "Informe um único e-mail válido para receber os novos chamados.",
      },
    });
    render(<TicketsAvisosSettings />);
    await screen.findByLabelText(/E-mail que recebe/i);

    fireEvent.change(campo(), { target: { value: "a@x.com, b@y.com" } });
    fireEvent.click(salvar());

    expect(await screen.findByText(/único e-mail válido/i)).toBeVisible();
    expect(screen.queryByText(/Salvo!/)).not.toBeInTheDocument();
  });
});
