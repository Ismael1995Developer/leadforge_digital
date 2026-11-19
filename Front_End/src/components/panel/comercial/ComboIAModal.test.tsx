// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { ComboIAModal } from "./ComboIAModal";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

/** fetch que só termina quando abortado (IA "pensando"). */
function slowFetch() {
  const calls: { signal?: AbortSignal }[] = [];
  const fetchMock = vi.fn(
    (_url: string, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        const signal = init?.signal ?? undefined;
        calls.push({ signal });
        signal?.addEventListener("abort", () =>
          reject(new DOMException("aborted", "AbortError")),
        );
      }),
  );
  vi.stubGlobal("fetch", fetchMock);
  return calls;
}

function abrir() {
  const utils = render(
    <ComboIAModal serviceRefs={[]} onClose={vi.fn()} onCreated={vi.fn()} />,
  );
  fireEvent.change(screen.getByPlaceholderText("Ex.: advocacia, beleza"), {
    target: { value: "advocacia" },
  });
  fireEvent.click(screen.getByRole("button", { name: /Gerar sugestões/ }));
  return utils;
}

describe("ComboIAModal — cancelar (Feature-045.11)", () => {
  it("Cancelar aborta a chamada e não mostra erro", async () => {
    const calls = slowFetch();
    abrir();
    fireEvent.click(await screen.findByRole("button", { name: "Cancelar" }));
    expect(calls[0].signal?.aborted).toBe(true);
    expect(
      await screen.findByRole("button", { name: /Gerar sugestões/ }),
    ).toBeEnabled();
    expect(screen.queryByText(/Erro/)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Cancelar" })).toBeNull();
  });

  it("fechar o modal durante a geração também aborta", async () => {
    const calls = slowFetch();
    const { unmount } = abrir();
    await screen.findByRole("button", { name: "Cancelar" });
    unmount();
    expect(calls[0].signal?.aborted).toBe(true);
  });
});
