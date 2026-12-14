import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@backend/lib/prisma", () => ({
  prisma: {
    technicalLogEvent: {
      create: vi.fn(),
    },
  },
}));

vi.mock("./fileSink", () => ({
  writeToJsonlFile: vi.fn(),
}));

import { prisma } from "@backend/lib/prisma";
import { writeToJsonlFile } from "./fileSink";
import { logInfo, logWarn, logError, logCritical } from "./logger";

const create = prisma.technicalLogEvent.create as unknown as ReturnType<
  typeof vi.fn
>;
const writeFile = writeToJsonlFile as unknown as ReturnType<typeof vi.fn>;

beforeEach(() => {
  // Espião novo a cada teste: o histórico do console não passa adiante.
  vi.restoreAllMocks();
  create.mockReset();
  create.mockResolvedValue(undefined);
  writeFile.mockReset();
  writeFile.mockResolvedValue(undefined);
  vi.spyOn(console, "info").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("política de persistência", () => {
  it("INFO não persiste no banco, mas vai para o arquivo JSONL", async () => {
    await logInfo({ scope: "api", message: "requisição recebida" });
    expect(create).not.toHaveBeenCalled();
    expect(writeFile).toHaveBeenCalledTimes(1);
    expect(writeFile.mock.calls[0][0].level).toBe("INFO");
  });

  it("WARN persiste no banco e no arquivo", async () => {
    await logWarn({ scope: "api", message: "algo estranho" });
    expect(create).toHaveBeenCalledTimes(1);
    expect(create.mock.calls[0][0].data.level).toBe("WARN");
    expect(writeFile).toHaveBeenCalledTimes(1);
    expect(writeFile.mock.calls[0][0].level).toBe("WARN");
  });

  it("ERROR persiste no banco e no arquivo", async () => {
    await logError({ scope: "api", message: "falhou" });
    expect(create).toHaveBeenCalledTimes(1);
    expect(create.mock.calls[0][0].data.level).toBe("ERROR");
    expect(writeFile).toHaveBeenCalledTimes(1);
    expect(writeFile.mock.calls[0][0].level).toBe("ERROR");
  });

  it("CRITICAL persiste no banco e no arquivo", async () => {
    await logCritical({ scope: "api", message: "muito grave" });
    expect(create).toHaveBeenCalledTimes(1);
    expect(create.mock.calls[0][0].data.level).toBe("CRITICAL");
    expect(writeFile).toHaveBeenCalledTimes(1);
    expect(writeFile.mock.calls[0][0].level).toBe("CRITICAL");
  });
});

describe("requestId compartilhado entre destinos", () => {
  it("usa o MESMO requestId no console, no arquivo e no banco", async () => {
    const consoleSpy = vi.spyOn(console, "error");
    await logError({ scope: "api", message: "falhou", requestId: "req-fixo" });

    expect(create.mock.calls[0][0].data.requestId).toBe("req-fixo");
    expect(writeFile.mock.calls[0][0].requestId).toBe("req-fixo");
    const consoleLine = consoleSpy.mock.calls[0][1] as { requestId: string };
    expect(consoleLine.requestId).toBe("req-fixo");
  });

  it("quando gerado automaticamente, o mesmo requestId vai para arquivo e banco", async () => {
    await logError({ scope: "api", message: "sem id explícito" });
    const dbRequestId = create.mock.calls[0][0].data.requestId;
    const fileRequestId = writeFile.mock.calls[0][0].requestId;
    expect(dbRequestId).toBe(fileRequestId);
    expect(typeof dbRequestId).toBe("string");
    expect(dbRequestId.length).toBeGreaterThan(0);
  });
});

describe("falha ao persistir", () => {
  it("nunca lança quando prisma.create rejeita — apenas console fallback", async () => {
    create.mockRejectedValueOnce(new Error("conexão recusada"));
    await expect(
      logError({ scope: "api", message: "falhou" }),
    ).resolves.toBeUndefined();
    expect(console.error).toHaveBeenCalled();
  });

  it("nunca lança quando o sink de arquivo falha — apenas console fallback, resto intacto", async () => {
    writeFile.mockRejectedValueOnce(new Error("disco cheio"));
    await expect(
      logError({ scope: "api", message: "falhou" }),
    ).resolves.toBeUndefined();
    // o banco não pode ser derrubado por uma falha no sink de arquivo.
    expect(create).toHaveBeenCalledTimes(1);
  });
});

describe("sanitização e truncamento aplicados antes de persistir", () => {
  it("extrai name/stack de um Error e sanitiza a stack", async () => {
    const err = new Error("erro com CPF 123.456.789-01");
    err.stack = `Error: erro com CPF 123.456.789-01\n    at foo (/app/x.ts:1:1)`;
    await logError({ scope: "api", error: err });
    const data = create.mock.calls[0][0].data;
    expect(data.errorName).toBe("Error");
    expect(data.message).toBe("erro com CPF [CPF]");
    expect(data.sanitizedStack).toContain("[CPF]");
    expect(data.sanitizedStack).not.toContain("123.456.789-01");
  });

  it("trunca mensagem muito longa antes de persistir", async () => {
    await logError({ scope: "api", message: "a".repeat(5_000) });
    const data = create.mock.calls[0][0].data;
    expect(data.message.length).toBeLessThan(5_000);
    expect(data.message.endsWith("...[TRUNCATED]")).toBe(true);
  });

  it("redige chave sensível e mascara PII dentro de metadata antes de persistir", async () => {
    await logError({
      scope: "api",
      message: "falha no pagamento",
      metadata: {
        authorization: "Bearer abc123",
        note: "cliente e-mail joao@example.com",
      },
    });
    const data = create.mock.calls[0][0].data;
    expect(data.metadata.authorization).toBe("[REDACTED]");
    expect(data.metadata.note).toBe("cliente e-mail [EMAIL]");
  });

  it("gera um requestId quando nenhum é informado", async () => {
    await logError({ scope: "api", message: "sem request id" });
    const data = create.mock.calls[0][0].data;
    expect(typeof data.requestId).toBe("string");
    expect(data.requestId.length).toBeGreaterThan(0);
  });
});
