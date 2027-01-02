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
import { FinanceAccessPanel } from "./FinanceAccessPanel";

const LABEL = "Excluir cancelados sem pagamento (pela chave)";
const espaco = (over: object = {}) => ({
  space: "particular",
  spaceName: "Particular",
  hasSpace: true,
  capabilities: ["READ", "WRITE", "DELETE"],
  consolidatedAllowed: false,
  deleteAllowed: true,
  ...over,
});

function abrir(linha: object) {
  vi.mocked(fetch).mockResolvedValue({
    ok: true,
    json: async () => ({ spaces: [linha] }),
  } as Response);
  render(<FinanceAccessPanel userId="ia-1" isAdmin={false} />);
}

/** Corpo do PUT, que é sempre o conjunto inteiro do espaço. */
async function salvo() {
  fireEvent.click(screen.getByRole("button", { name: "Salvar" }));
  await waitFor(() => expect(fetch).toHaveBeenCalledTimes(2));
  return JSON.parse(vi.mocked(fetch).mock.calls[1]![1]!.body as string)
    .capabilities;
}

beforeEach(() => vi.stubGlobal("fetch", vi.fn()));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("FinanceAccessPanel — exclusão pela chave (Feature-081)", () => {
  it("salvar outra mudança preserva a exclusão já concedida", async () => {
    abrir(espaco());
    expect(await screen.findByLabelText(LABEL)).toBeChecked();
    fireEvent.click(screen.getByLabelText(/Salários/));
    expect(await salvo()).toEqual(["READ", "WRITE", "SENSITIVE", "DELETE"]);
  });

  it("escrita não liga a exclusão; só a caixa própria", async () => {
    abrir(espaco({ capabilities: ["READ"] }));
    const caixa = await screen.findByLabelText(LABEL);
    fireEvent.change(screen.getByLabelText("Financeiro em Particular"), {
      target: { value: "WRITE" },
    });
    expect(caixa).not.toBeChecked();
    fireEvent.click(caixa);
    expect(await salvo()).toEqual(["READ", "WRITE", "DELETE"]);
  });

  it("tirar o acesso do espaço tira a exclusão junto", async () => {
    abrir(espaco());
    await screen.findByLabelText(LABEL);
    fireEvent.change(screen.getByLabelText("Financeiro em Particular"), {
      target: { value: "NONE" },
    });
    expect(screen.getByLabelText(LABEL)).toBeDisabled();
    expect(await salvo()).toEqual([]);
  });

  it("não aparece para pessoa", async () => {
    abrir(espaco({ deleteAllowed: false, capabilities: ["READ"] }));
    await screen.findByText("Particular");
    expect(screen.queryByLabelText(LABEL)).not.toBeInTheDocument();
  });
});
