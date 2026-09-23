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
import { AprovacaoForm } from "./AprovacaoForm";

/**
 * A decisão do aprovador: aprovar, recusar (com motivo) ou adiar (com data e
 * motivo). O servidor recusa o que faltar — estes testes garantem que a TELA
 * não deixa a pessoa gastar o link antes de preencher o que é obrigatório.
 */

const fetchMock = vi.fn();
const TOKEN = "a".repeat(64);

beforeEach(() => {
  fetchMock.mockReset();
  fetchMock.mockResolvedValue({ ok: true, json: async () => ({ ok: true }) });
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const botaoConfirmar = () =>
  screen.getByRole("button", { name: /^Confirmar/ }) as HTMLButtonElement;

function corpoEnviado() {
  return JSON.parse(fetchMock.mock.calls[0][1].body as string);
}

describe("aprovar", () => {
  it("não pede motivo nem data, e envia direto", async () => {
    render(<AprovacaoForm token={TOKEN} preselect="APPROVED" />);

    expect(screen.queryByLabelText(/Motivo/i)).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/Adiar até/i)).not.toBeInTheDocument();
    expect(botaoConfirmar()).toBeEnabled();

    fireEvent.click(botaoConfirmar());
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(corpoEnviado()).toMatchObject({
      token: TOKEN,
      decision: "APPROVED",
      deferredUntil: null,
    });
  });
});

describe("recusar", () => {
  it("trava o botão até haver um motivo de verdade", () => {
    render(<AprovacaoForm token={TOKEN} preselect="REJECTED" />);

    const motivo = screen.getByLabelText(/Motivo da recusa/i);
    expect(botaoConfirmar()).toBeDisabled();

    // "ok" não é motivo — mesmo limite do servidor.
    fireEvent.change(motivo, { target: { value: "ok" } });
    expect(botaoConfirmar()).toBeDisabled();

    fireEvent.change(motivo, {
      target: { value: "Valor acima do orçamento deste mês." },
    });
    expect(botaoConfirmar()).toBeEnabled();
  });

  it("envia o motivo, sem data", async () => {
    render(<AprovacaoForm token={TOKEN} preselect="REJECTED" />);
    fireEvent.change(screen.getByLabelText(/Motivo da recusa/i), {
      target: { value: "Valor acima do orçamento deste mês." },
    });
    fireEvent.click(botaoConfirmar());

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(corpoEnviado()).toMatchObject({
      decision: "REJECTED",
      reason: "Valor acima do orçamento deste mês.",
      deferredUntil: null,
    });
  });
});

describe("adiar", () => {
  it("exige motivo E data", () => {
    render(<AprovacaoForm token={TOKEN} preselect="APPROVED" />);
    fireEvent.click(screen.getByRole("button", { name: /^Adiar$/ }));

    expect(botaoConfirmar()).toBeDisabled();

    fireEvent.change(screen.getByLabelText(/Motivo do adiamento/i), {
      target: { value: "Sem orçamento agora; retomar depois." },
    });
    // Motivo sozinho não basta: adiar sem data é uma recusa disfarçada.
    expect(botaoConfirmar()).toBeDisabled();

    fireEvent.change(screen.getByLabelText(/Adiar até/i), {
      target: { value: "2099-01-10" },
    });
    expect(botaoConfirmar()).toBeEnabled();
  });

  it("o campo de data não aceita hoje nem o passado", () => {
    render(<AprovacaoForm token={TOKEN} preselect="APPROVED" />);
    fireEvent.click(screen.getByRole("button", { name: /^Adiar$/ }));

    const data = screen.getByLabelText(/Adiar até/i) as HTMLInputElement;
    const hoje = new Date();
    const ymd = (d: Date) =>
      `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    // `min` é o dia seguinte — adiar para hoje é não adiar.
    expect(data.min > ymd(hoje)).toBe(true);
  });

  it("envia data e motivo", async () => {
    render(<AprovacaoForm token={TOKEN} preselect="APPROVED" />);
    fireEvent.click(screen.getByRole("button", { name: /^Adiar$/ }));
    fireEvent.change(screen.getByLabelText(/Motivo do adiamento/i), {
      target: { value: "Sem orçamento agora; retomar depois." },
    });
    fireEvent.change(screen.getByLabelText(/Adiar até/i), {
      target: { value: "2099-01-10" },
    });
    fireEvent.click(botaoConfirmar());

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(corpoEnviado()).toMatchObject({
      decision: "DEFERRED",
      reason: "Sem orçamento agora; retomar depois.",
      deferredUntil: "2099-01-10",
    });
    expect(await screen.findByText(/Atendimento adiado/i)).toBeInTheDocument();
  });

  it("trocar de adiar para aprovar NÃO manda a data que sobrou", async () => {
    // Uma data esquecida no estado, enviada junto de uma aprovação, poderia
    // ser lida depois como adiamento e travar a execução recém-liberada.
    render(<AprovacaoForm token={TOKEN} preselect="APPROVED" />);
    fireEvent.click(screen.getByRole("button", { name: /^Adiar$/ }));
    fireEvent.change(screen.getByLabelText(/Adiar até/i), {
      target: { value: "2099-01-10" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Aprovar execução/i }));
    fireEvent.click(botaoConfirmar());

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(corpoEnviado().decision).toBe("APPROVED");
    expect(corpoEnviado().deferredUntil).toBeNull();
  });
});

describe("erro do servidor", () => {
  it("mostra a mensagem que o servidor devolveu", async () => {
    fetchMock.mockResolvedValue({
      ok: false,
      json: async () => ({
        error: "A data de adiamento precisa ser a partir de amanhã.",
      }),
    });
    render(<AprovacaoForm token={TOKEN} preselect="APPROVED" />);
    fireEvent.click(botaoConfirmar());

    expect(await screen.findByRole("alert")).toHaveTextContent(
      /a partir de amanhã/i,
    );
  });
});
