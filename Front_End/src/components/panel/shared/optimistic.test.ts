import { beforeEach, describe, expect, it, vi } from "vitest";

const toastError = vi.fn();
vi.mock("sonner", () => ({ toast: { error: (m: string) => toastError(m) } }));

import { optimisticAction } from "./optimistic";

beforeEach(() => toastError.mockClear());

const resposta = (ok: boolean) => ({ ok }) as Response;

describe("optimisticAction", () => {
  it("aplica na hora e mantém quando o servidor aceita", async () => {
    const apply = vi.fn();
    const rollback = vi.fn();
    const ok = await optimisticAction({
      apply,
      rollback,
      request: async () => resposta(true),
      errorMessage: "x",
    });
    expect(ok).toBe(true);
    expect(apply).toHaveBeenCalledOnce();
    expect(rollback).not.toHaveBeenCalled();
    expect(toastError).not.toHaveBeenCalled();
  });

  it("desfaz e avisa quando o servidor recusa", async () => {
    const rollback = vi.fn();
    const ok = await optimisticAction({
      apply: vi.fn(),
      rollback,
      request: async () => resposta(false),
      errorMessage: "Não foi possível excluir.",
    });
    expect(ok).toBe(false);
    expect(rollback).toHaveBeenCalledOnce();
    expect(toastError).toHaveBeenCalledWith("Não foi possível excluir.");
  });

  it("desfaz e avisa quando a rede cai", async () => {
    const rollback = vi.fn();
    const ok = await optimisticAction({
      apply: vi.fn(),
      rollback,
      request: async () => {
        throw new TypeError("Failed to fetch");
      },
      errorMessage: "Sem conexão.",
    });
    expect(ok).toBe(false);
    expect(rollback).toHaveBeenCalledOnce();
    expect(toastError).toHaveBeenCalledWith("Sem conexão.");
  });
});
