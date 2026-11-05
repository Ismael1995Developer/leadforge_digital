// @vitest-environment jsdom
/**
 * Permissão de notificação por e-mail na tela de Usuários: o admin marca, uma
 * a uma, o que cada pessoa recebe; nada vem marcado; usuário de IA não tem a
 * opção e nunca envia chave nenhuma.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "@testing-library/jest-dom/vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { UsuarioForm } from "./UsuarioForm";
import { SPACE_OPTIONS } from "@backend/lib/spaces/config";
import type { UserDTO } from "@backend/lib/usuarios/types";

const fetchMock = vi.fn();

beforeEach(() => {
  fetchMock.mockReset();
  fetchMock.mockResolvedValue({
    ok: true,
    json: async () => ({ user: { id: "u-1" } }),
  });
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function fillBasics() {
  fireEvent.change(screen.getByLabelText(/Nome/), {
    target: { value: "Fulana de Tal" },
  });
  fireEvent.change(screen.getByLabelText(/E-mail/), {
    target: { value: "fulana@example.com" },
  });
}

/** Corpo do POST/PATCH de usuário (ignora os GETs auxiliares do formulário). */
function savedPayload(): Record<string, unknown> {
  const call = fetchMock.mock.calls.find(
    ([, init]) => init && (init.method === "POST" || init.method === "PATCH"),
  );
  if (!call) throw new Error("o formulário não salvou");
  return JSON.parse(call[1].body as string);
}

describe("UsuarioForm — notificações por e-mail", () => {
  it("nada vem marcado; o admin marca uma e só ela é enviada", async () => {
    render(<UsuarioForm onCancel={vi.fn()} onSuccess={vi.fn()} />);

    const posts = screen.getByRole("checkbox", { name: "Lembrete de posts" });
    const ociosa = screen.getByRole("checkbox", {
      name: "Tarefa ociosa (lembrete)",
    });
    expect(posts).toHaveAttribute("aria-checked", "false");
    expect(ociosa).toHaveAttribute("aria-checked", "false");

    fillBasics();
    fireEvent.change(screen.getByPlaceholderText("Mínimo 8 caracteres"), {
      target: { value: "segredo1" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Administrador" }));
    fireEvent.click(posts);
    expect(posts).toHaveAttribute("aria-checked", "true");
    fireEvent.click(screen.getByRole("button", { name: "Criar usuário" }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(savedPayload().emailNotifications).toEqual(["editorial.reminder"]);
  });

  it("avisa que e-mail de chamado segue a configuração de Tickets", () => {
    render(<UsuarioForm onCancel={vi.fn()} onSuccess={vi.fn()} />);

    expect(
      screen.getByText(/E-mails de chamado seguem a configuração de Tickets/),
    ).toBeInTheDocument();
  });

  it("usuário de IA não tem a opção e salva sem nenhuma notificação", async () => {
    render(<UsuarioForm onCancel={vi.fn()} onSuccess={vi.fn()} />);

    // Marca como humano e só depois troca o tipo: nada pode "vazar" para a IA.
    fireEvent.click(
      screen.getByRole("checkbox", { name: "Lembrete de posts" }),
    );
    fireEvent.click(screen.getByRole("button", { name: "IA" }));

    expect(
      screen.getByText("Usuário de IA não recebe notificações."),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("checkbox", { name: "Lembrete de posts" }),
    ).not.toBeInTheDocument();

    fillBasics();
    fireEvent.click(
      screen.getAllByRole("button", {
        name: new RegExp(SPACE_OPTIONS[0].name),
      })[0],
    );
    fireEvent.click(screen.getByRole("button", { name: "Criar usuário" }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    const payload = savedPayload();
    expect(payload.kind).toBe("AI");
    expect(payload.emailNotifications).toEqual([]);
  });

  it("na edição, mostra o que já está habilitado e permite desabilitar", async () => {
    const initial = {
      id: "u-9",
      name: "Fulana",
      email: "fulana@example.com",
      kind: "HUMAN",
      role: "admin",
      spaces: [],
      whatsappSpaces: [],
      emailNotifications: ["activity.missing_task"],
      active: true,
      twoFactorEnabled: false,
      lastLoginAt: null,
      createdAt: "2026-10-01T00:00:00.000Z",
    } as UserDTO;
    render(
      <UsuarioForm initial={initial} onCancel={vi.fn()} onSuccess={vi.fn()} />,
    );

    const ociosa = screen.getByRole("checkbox", {
      name: "Tarefa ociosa (lembrete)",
    });
    expect(ociosa).toHaveAttribute("aria-checked", "true");
    expect(
      screen.getByRole("checkbox", { name: "Lembrete de posts" }),
    ).toHaveAttribute("aria-checked", "false");

    fireEvent.click(ociosa);
    fireEvent.click(screen.getByRole("button", { name: "Salvar" }));

    await waitFor(() =>
      expect(
        fetchMock.mock.calls.some(([, init]) => init?.method === "PATCH"),
      ).toBe(true),
    );
    expect(savedPayload().emailNotifications).toEqual([]);
  });
});
