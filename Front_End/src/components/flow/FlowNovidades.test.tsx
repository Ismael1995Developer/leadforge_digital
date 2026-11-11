// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import "@testing-library/jest-dom/vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import type { FlowNewsDTO } from "@backend/lib/saas-announcements/types";
import { FlowNovidades } from "./FlowNovidades";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const novo: FlowNewsDTO = {
  id: "n1",
  title: "Funil com etapas novas",
  body: "Agora você configura as etapas do funil.\nSem precisar pedir ajuda.",
  linkLabel: "Saiba mais",
  linkUrl: "https://exemplo.com/novidade",
  publishedAt: "2026-11-10T12:00:00.000Z",
  read: false,
};
const lida: FlowNewsDTO = {
  ...novo,
  id: "n2",
  title: "Arquivos mais rápidos",
  read: true,
  linkLabel: null,
  linkUrl: null,
};

function stub(items: FlowNewsDTO[] | number) {
  const posts: string[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method === "POST") {
        posts.push(url);
        return { ok: true, status: 200, json: async () => ({ ok: true }) };
      }
      if (typeof items === "number") {
        return { ok: false, status: items, json: async () => ({ error: "x" }) };
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({
          items,
          unread: items.filter((i) => !i.read).length,
        }),
      };
    }),
  );
  return posts;
}

describe("FlowNovidades", () => {
  it("lista as novidades com a marca Novo só nas não lidas e o link seguro", async () => {
    stub([novo, lida]);
    render(<FlowNovidades />);
    expect(
      await screen.findByText("Funil com etapas novas"),
    ).toBeInTheDocument();
    expect(screen.getAllByText("Novo")).toHaveLength(1);
    const link = screen.getByRole("link", { name: "Saiba mais" });
    expect(link).toHaveAttribute("href", "https://exemplo.com/novidade");
    expect(link).toHaveAttribute("rel", "noopener noreferrer");
    expect(link).toHaveAttribute("target", "_blank");
  });

  it("abrir marca como lidas uma vez e avisa o contador da navegação", async () => {
    const posts = stub([novo]);
    const evento = vi.fn();
    window.addEventListener("flow:novidades-lidas", evento);
    render(<FlowNovidades />);
    await screen.findByText("Funil com etapas novas");
    await waitFor(() => expect(posts).toEqual(["/api/flow/novidades/lidas"]));
    await waitFor(() => expect(evento).toHaveBeenCalledTimes(1));
    // a marca desta visita continua para quem abriu
    expect(screen.getByText("Novo")).toBeInTheDocument();
    window.removeEventListener("flow:novidades-lidas", evento);
  });

  it("sem não lidas não grava nada", async () => {
    const posts = stub([lida]);
    render(<FlowNovidades />);
    await screen.findByText("Arquivos mais rápidos");
    expect(posts).toEqual([]);
  });

  it("o texto é exibido como texto, nunca como HTML", async () => {
    stub([{ ...novo, body: "<img src=x onerror=alert(1)> veja" }]);
    const { container } = render(<FlowNovidades />);
    expect(await screen.findByText(/veja/)).toBeInTheDocument();
    expect(container.querySelector("img")).toBeNull();
  });

  it("vazio e erro com nova tentativa", async () => {
    stub([]);
    const a = render(<FlowNovidades />);
    expect(
      await screen.findByText("Nenhuma novidade por enquanto"),
    ).toBeInTheDocument();
    a.unmount();
    stub(500);
    render(<FlowNovidades />);
    expect(
      await screen.findByRole("button", { name: "Tentar de novo" }),
    ).toBeInTheDocument();
  });
});
