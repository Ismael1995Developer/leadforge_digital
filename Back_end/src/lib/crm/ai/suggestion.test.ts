/**
 * Testes unitários de `suggestNextAction` — fetch stubado (sem Ollama real),
 * logger mockado (sem Postgres real). Cobre a auditoria de lentidão pedida:
 * timeout configurável por env var, truncamento de prompt grande, e erro
 * amigável sem travar a chamada.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@backend/lib/observability/logger", () => ({
  logInfo: vi.fn(async () => {}),
  logWarn: vi.fn(async () => {}),
}));

import {
  SuggestionCancelledError,
  suggestNextAction,
  type DealSuggestionInput,
} from "./suggestion";
import { logInfo, logWarn } from "@backend/lib/observability/logger";

function respostaFake(body: unknown, ok = true, status = 200) {
  return { ok, status, json: async () => body } as Response;
}

const INPUT: DealSuggestionInput = {
  title: "Negócio de teste",
  stageName: "Qualificação",
  temperature: "morno",
  daysInStage: 3,
  clientName: "Cliente X",
  objectionName: null,
  recentEvents: ["Ligação feita", "E-mail enviado"],
};

const ORIGINAL_ENV = { ...process.env };

beforeEach(() => {
  vi.restoreAllMocks();
});

afterEach(() => {
  process.env = { ...ORIGINAL_ENV };
});

describe("suggestNextAction", () => {
  it("envia host/modelo default e devolve a sugestão sem espaços nas pontas", async () => {
    const fetchMock = vi.fn<typeof fetch>(async () =>
      respostaFake({ response: "  Ligue para o cliente hoje.  " }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const result = await suggestNextAction(INPUT);

    expect(result.suggestion).toBe("Ligue para o cliente hoje.");
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("http://localhost:11434/api/generate");
    const body = JSON.parse((init as RequestInit).body as string);
    expect(body.model).toBe("qwen2.5-coder:7b");
    expect(body.stream).toBe(false);
    expect(body.options.temperature).toBe(0);
    expect(logInfo).toHaveBeenCalledOnce();
  });

  it("respeita OLLAMA_HOST e OLLAMA_MODEL configurados", async () => {
    process.env.OLLAMA_HOST = "http://ollama.interno:11434/";
    process.env.OLLAMA_MODEL = "deepseek-coder-v2:16b";
    const fetchMock = vi.fn<typeof fetch>(async () =>
      respostaFake({ response: "ok" }),
    );
    vi.stubGlobal("fetch", fetchMock);

    await suggestNextAction(INPUT);

    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("http://ollama.interno:11434/api/generate"); // sem barra duplicada
    const body = JSON.parse((init as RequestInit).body as string);
    expect(body.model).toBe("deepseek-coder-v2:16b");
  });

  it("trunca o prompt final a MAX_PROMPT_CHARS quando os eventos são muito grandes", async () => {
    const fetchMock = vi.fn<typeof fetch>(async () =>
      respostaFake({ response: "ok" }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const eventoGigante = "x".repeat(10_000);
    await suggestNextAction({ ...INPUT, recentEvents: [eventoGigante] });

    const [, init] = fetchMock.mock.calls[0];
    const body = JSON.parse((init as RequestInit).body as string);
    expect((body.prompt as string).length).toBeLessThanOrEqual(6_000);
    expect(logInfo).toHaveBeenCalledWith(
      expect.objectContaining({
        metadata: expect.objectContaining({ truncated: true }),
      }),
    );
  });

  it("erro HTTP do Ollama vira mensagem com host e modelo", async () => {
    const fetchMock = vi.fn<typeof fetch>(async () =>
      respostaFake({}, false, 404),
    );
    vi.stubGlobal("fetch", fetchMock);

    await expect(suggestNextAction(INPUT)).rejects.toThrow(
      /404.*localhost:11434.*qwen2\.5-coder:7b/,
    );
    expect(logWarn).toHaveBeenCalledOnce();
  });

  it("resposta vazia é reportada, não retorna sugestão em branco", async () => {
    const fetchMock = vi.fn<typeof fetch>(async () =>
      respostaFake({ response: "   " }),
    );
    vi.stubGlobal("fetch", fetchMock);

    await expect(suggestNextAction(INPUT)).rejects.toThrow(/vazia/);
  });

  it("timeout (AbortError) vira mensagem amigável citando o limite configurado", async () => {
    process.env.OLLAMA_TIMEOUT_MS = "5000";
    const fetchMock = vi.fn<typeof fetch>(async () => {
      throw new DOMException("aborted", "AbortError");
    });
    vi.stubGlobal("fetch", fetchMock);

    await expect(suggestNextAction(INPUT)).rejects.toThrow(/5s/);
    expect(logWarn).toHaveBeenCalledWith(
      expect.objectContaining({
        metadata: expect.objectContaining({ outcome: "timeout" }),
      }),
    );
  });

  it("OLLAMA_TIMEOUT_MS inválido cai no default (90s) em vez de quebrar", async () => {
    process.env.OLLAMA_TIMEOUT_MS = "não-é-número";
    const fetchMock = vi.fn<typeof fetch>(async () => {
      throw new DOMException("aborted", "AbortError");
    });
    vi.stubGlobal("fetch", fetchMock);

    await expect(suggestNextAction(INPUT)).rejects.toThrow(/90s/);
  });

  it("Feature-045.11: o cliente cancela → o Ollama é interrompido e não vira falha no log", async () => {
    let ollamaSignal: AbortSignal | undefined;
    const fetchMock = vi.fn<typeof fetch>(
      (_url, init) =>
        new Promise((_resolve, reject) => {
          ollamaSignal = init?.signal ?? undefined;
          ollamaSignal?.addEventListener("abort", () =>
            reject(new DOMException("aborted", "AbortError")),
          );
        }),
    );
    vi.stubGlobal("fetch", fetchMock);
    vi.mocked(logWarn).mockClear();

    const cliente = new AbortController();
    const pedido = suggestNextAction(INPUT, cliente.signal);
    await Promise.resolve();
    cliente.abort();

    await expect(pedido).rejects.toBeInstanceOf(SuggestionCancelledError);
    expect(ollamaSignal?.aborted).toBe(true);
    expect(logWarn).not.toHaveBeenCalled();
  });
});
