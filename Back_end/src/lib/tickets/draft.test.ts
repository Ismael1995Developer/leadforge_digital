/**
 * Rascunho automático. O que se vigia aqui é o que NÃO pode acontecer:
 * rascunho eterno, rascunho que quebra o formulário, rascunho que sobrevive
 * ao envio.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  DRAFT_TTL_MS,
  clearDraft,
  draftAgeLabel,
  loadDraft,
  saveDraft,
} from "./draft";

/** `localStorage` em memória — o ambiente de teste é node, sem janela. */
function instalarStorage(): Map<string, string> {
  const mapa = new Map<string, string>();
  vi.stubGlobal("window", {
    localStorage: {
      getItem: (k: string) => mapa.get(k) ?? null,
      setItem: (k: string, v: string) => void mapa.set(k, v),
      removeItem: (k: string) => void mapa.delete(k),
    },
  });
  return mapa;
}

let store: Map<string, string>;

beforeEach(() => {
  store = instalarStorage();
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("saveDraft / loadDraft", () => {
  it("devolve o que foi guardado", () => {
    saveDraft("myfamily", { subject: "Impressora parou" });
    expect(loadDraft("myfamily")).toEqual({ subject: "Impressora parou" });
  });

  it("separa por espaço — um portal não lê o rascunho do outro", () => {
    saveDraft("myfamily", { subject: "A" });
    saveDraft("solar", { subject: "B" });
    expect(loadDraft("myfamily")).toEqual({ subject: "A" });
    expect(loadDraft("solar")).toEqual({ subject: "B" });
  });

  it("sem rascunho, devolve null", () => {
    expect(loadDraft("myfamily")).toBeNull();
  });
});

describe("expiração", () => {
  it("rascunho dentro do prazo continua valendo", () => {
    saveDraft("myfamily", { subject: "A" });
    vi.advanceTimersByTime(DRAFT_TTL_MS - 1000);
    expect(loadDraft("myfamily")).toEqual({ subject: "A" });
  });

  it("rascunho vencido não volta E é APAGADO do navegador", () => {
    saveDraft("myfamily", { subject: "texto pessoal" });
    vi.advanceTimersByTime(DRAFT_TTL_MS + 1000);

    expect(loadDraft("myfamily")).toBeNull();
    // Não basta ignorar: deixar ali manteria texto pessoal indefinidamente.
    expect([...store.values()].join()).not.toContain("texto pessoal");
  });
});

describe("robustez", () => {
  it("JSON corrompido não quebra o formulário — descarta e segue", () => {
    store.set("lf:ticket-draft:myfamily", "{isso não é json");
    expect(() => loadDraft("myfamily")).not.toThrow();
    expect(loadDraft("myfamily")).toBeNull();
  });

  it("storage indisponível não quebra nada", () => {
    // Aba anônima com cookies bloqueados: o acessor LANÇA.
    vi.stubGlobal("window", {
      localStorage: {
        getItem: () => {
          throw new Error("bloqueado");
        },
        setItem: () => {
          throw new Error("bloqueado");
        },
        removeItem: () => {
          throw new Error("bloqueado");
        },
      },
    });
    expect(() => saveDraft("myfamily", { a: 1 })).not.toThrow();
    expect(loadDraft("myfamily")).toBeNull();
    expect(() => clearDraft("myfamily")).not.toThrow();
  });
});

describe("clearDraft", () => {
  it("apaga — é o que roda quando o ticket é aberto", () => {
    saveDraft("myfamily", { subject: "A" });
    clearDraft("myfamily");
    expect(loadDraft("myfamily")).toBeNull();
  });
});

describe("draftAgeLabel", () => {
  it("descreve a idade em português, sem precisão falsa", () => {
    const agora = 1_000_000_000;
    expect(draftAgeLabel(agora, agora + 30_000)).toBe("agora");
    expect(draftAgeLabel(agora, agora + 5 * 60_000)).toBe("há 5 min");
    expect(draftAgeLabel(agora, agora + 3 * 3_600_000)).toBe("há 3h");
  });
});
