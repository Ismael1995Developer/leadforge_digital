// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "@testing-library/jest-dom/vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";

import { AprovarPlanejamentoForm } from "./AprovarPlanejamentoForm";

const fetchMock = vi.fn();
const TOKEN = "a".repeat(64);

function respond(body: unknown, status = 200) {
  return Promise.resolve({
    ok: status < 400,
    status,
    json: async () => body,
  });
}

function renderForm() {
  render(
    <AprovarPlanejamentoForm
      token={TOKEN}
      revision={3}
      document={<p>Documento do planejamento</p>}
    />,
  );
}

function stageItem(label: string) {
  const list = screen.getByRole("list");
  return within(list)
    .getAllByRole("listitem")
    .find((li) => li.textContent?.replace(/^[✓●○]/, "").startsWith(label));
}

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("AprovarPlanejamentoForm", () => {
  it("aprovado: mostra que o projeto entrou em Desenvolvimento, com a etapa atual", async () => {
    fetchMock.mockReturnValue(
      respond({ status: "APPROVED", currentStage: "DEVELOPMENT" }),
    );
    renderForm();
    expect(screen.getByText("Documento do planejamento")).toBeVisible();
    expect(screen.getByText(/Revisão 3/)).toBeVisible();

    fireEvent.click(
      screen.getByRole("button", { name: "Aprovar planejamento" }),
    );

    expect(await screen.findByText("Planejamento aprovado")).toBeVisible();
    expect(
      screen.getByText(
        "O projeto foi liberado e entrou na etapa de Desenvolvimento.",
      ),
    ).toBeVisible();
    expect(screen.queryByText(/aguardando início/i)).toBeNull();
    expect(stageItem("Desenvolvimento")).toHaveTextContent(
      "Desenvolvimento(etapa atual)",
    );
    expect(stageItem("Planejamento")).toHaveTextContent(
      "Planejamento(concluída)",
    );
    expect(screen.queryByText("Documento do planejamento")).toBeNull();
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({
      token: TOKEN,
      decision: "APPROVE",
    });
  });

  it("ajustes pedidos: continua em Planejamento", async () => {
    fetchMock.mockReturnValue(
      respond({ status: "CHANGES_REQUESTED", currentStage: "PLANNING" }),
    );
    renderForm();
    fireEvent.change(screen.getByRole("textbox"), {
      target: { value: "Incluir relatórios" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Solicitar ajustes" }));

    expect(
      await screen.findByText("Solicitação de ajustes registrada"),
    ).toBeVisible();
    expect(stageItem("Planejamento")).toHaveTextContent(
      "Planejamento(etapa atual)",
    );
  });

  it("erro do servidor: mantém o planejamento e mostra a mensagem", async () => {
    fetchMock.mockReturnValue(
      respond({ error: "Link de aprovação já utilizado." }, 409),
    );
    renderForm();
    fireEvent.click(
      screen.getByRole("button", { name: "Aprovar planejamento" }),
    );

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Link de aprovação já utilizado.",
    );
    expect(screen.getByText("Documento do planejamento")).toBeVisible();
    expect(screen.queryByText("Planejamento aprovado")).toBeNull();
  });
});
