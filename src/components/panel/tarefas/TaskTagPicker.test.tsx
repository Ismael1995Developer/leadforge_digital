// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import "@testing-library/jest-dom/vitest";
import {
  render,
  screen,
  fireEvent,
  waitFor,
  cleanup,
} from "@testing-library/react";
import { TaskTagPicker } from "./TaskTagPicker";

const CATALOG = [
  { id: "t1", name: "Financeiro", color: "#2563eb" },
  { id: "t2", name: "Urgente", color: "#059669" },
];

let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  fetchMock = vi.fn().mockResolvedValue({
    ok: true,
    json: async () => ({ tags: CATALOG }),
  });
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("TaskTagPicker", () => {
  it("carrega o catálogo uma única vez ao montar (sem fetch por card)", async () => {
    render(<TaskTagPicker selected={[]} onChange={vi.fn()} />);
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(fetchMock).toHaveBeenCalledWith("/api/painel/tarefas/tags");
  });

  it("selecionar uma etiqueta existente chama onChange com o nome adicionado", async () => {
    const onChange = vi.fn();
    render(<TaskTagPicker selected={[]} onChange={onChange} />);
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());

    fireEvent.click(screen.getByText("adicionar"));
    fireEvent.click(await screen.findByText("Financeiro"));

    expect(onChange).toHaveBeenCalledWith(["Financeiro"]);
  });

  it("clicar numa etiqueta já selecionada remove (toggle)", async () => {
    const onChange = vi.fn();
    render(<TaskTagPicker selected={["Financeiro"]} onChange={onChange} />);
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());

    fireEvent.click(screen.getByText("adicionar"));
    // "Financeiro" também aparece no chip selecionado — mira só o item da
    // lista (accessible name exata, não bate com o aria-label do X do chip).
    fireEvent.click(await screen.findByRole("button", { name: "Financeiro" }));

    expect(onChange).toHaveBeenCalledWith([]);
  });

  it("remover pelo X do chip selecionado chama onChange sem aquele nome", async () => {
    const onChange = vi.fn();
    render(
      <TaskTagPicker
        selected={["Financeiro", "Urgente"]}
        onChange={onChange}
      />,
    );
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());

    fireEvent.click(screen.getByLabelText("Remover etiqueta Financeiro"));
    expect(onChange).toHaveBeenCalledWith(["Urgente"]);
  });

  it("digitar um nome novo mostra 'Criar' e, ao clicar, faz POST e seleciona", async () => {
    const onChange = vi.fn();
    fetchMock.mockImplementation((url: string, init?: RequestInit) => {
      if (init?.method === "POST") {
        return Promise.resolve({
          ok: true,
          json: async () => ({
            tag: { id: "t3", name: "Integração", color: "#d97706" },
          }),
        });
      }
      return Promise.resolve({
        ok: true,
        json: async () => ({ tags: CATALOG }),
      });
    });

    render(<TaskTagPicker selected={[]} onChange={onChange} />);
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());

    fireEvent.click(screen.getByText("adicionar"));
    fireEvent.change(
      screen.getByPlaceholderText("Buscar ou criar etiqueta..."),
      { target: { value: "Integração" } },
    );

    const createButton = await screen.findByText(/Criar/);
    fireEvent.click(createButton);

    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/painel/tarefas/tags",
        expect.objectContaining({ method: "POST" }),
      ),
    );
    await waitFor(() => expect(onChange).toHaveBeenCalledWith(["Integração"]));

    const postCall = fetchMock.mock.calls.find((c) => c[1]?.method === "POST")!;
    expect(JSON.parse(postCall[1].body)).toEqual({ name: "Integração" });
  });

  it("nome que já existe no catálogo não mostra opção de criar (evita duplicata)", async () => {
    render(<TaskTagPicker selected={[]} onChange={vi.fn()} />);
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());

    fireEvent.click(screen.getByText("adicionar"));
    fireEvent.change(
      screen.getByPlaceholderText("Buscar ou criar etiqueta..."),
      { target: { value: "Financeiro" } },
    );

    expect(screen.queryByText(/Criar/)).not.toBeInTheDocument();
  });

  describe("etiqueta legada (já em `selected`, sem linha no catálogo TaskTag)", () => {
    // Cenário do bug: uma Task antiga já tem `tags: ["Urgente"]`, mas nenhum
    // TaskTag "Urgente" foi criado ainda (catálogo vazio). Sem a correção,
    // digitar o próprio nome legado oferecia "Criar", e criar duplicava em
    // onChange (["Urgente", "Urgente"]).
    beforeEach(() => {
      fetchMock.mockResolvedValue({
        ok: true,
        json: async () => ({ tags: [] }),
      });
    });

    it("não oferece 'Criar' para um nome que já está selecionado, mesmo fora do catálogo", async () => {
      render(<TaskTagPicker selected={["Urgente"]} onChange={vi.fn()} />);
      await waitFor(() => expect(fetchMock).toHaveBeenCalled());

      fireEvent.click(screen.getByText("adicionar"));
      fireEvent.change(
        screen.getByPlaceholderText("Buscar ou criar etiqueta..."),
        { target: { value: "Urgente" } },
      );

      expect(screen.queryByText(/Criar/)).not.toBeInTheDocument();
    });

    it("Enter também não dispara criação/duplicata pra um nome legado já selecionado", async () => {
      const onChange = vi.fn();
      render(<TaskTagPicker selected={["Urgente"]} onChange={onChange} />);
      await waitFor(() => expect(fetchMock).toHaveBeenCalled());

      fireEvent.click(screen.getByText("adicionar"));
      const input = screen.getByPlaceholderText("Buscar ou criar etiqueta...");
      fireEvent.change(input, { target: { value: "Urgente" } });
      fireEvent.keyDown(input, { key: "Enter" });

      expect(fetchMock).not.toHaveBeenCalledWith(
        "/api/painel/tarefas/tags",
        expect.objectContaining({ method: "POST" }),
      );
      expect(onChange).not.toHaveBeenCalled();
    });

    it("continua mostrando o chip da etiqueta legada (suporte preservado, estilo neutro sem cor)", async () => {
      render(<TaskTagPicker selected={["Urgente"]} onChange={vi.fn()} />);
      await waitFor(() => expect(fetchMock).toHaveBeenCalled());

      expect(screen.getByText("Urgente")).toBeInTheDocument();
    });
  });
});
