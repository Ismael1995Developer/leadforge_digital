import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { promises as fs } from "fs";
import os from "os";
import path from "path";
import { exportLogs } from "./exportLogs";
import { BadRequestError } from "@backend/lib/api-errors";

let tmpDir: string;
const originalLogDir = process.env.LOG_DIR;

function line(overrides: Record<string, unknown> = {}): string {
  return JSON.stringify({
    timestamp: "2026-08-18T12:00:00.000Z",
    level: "ERROR",
    scope: "api",
    action: "unhandled-error",
    message: "falha",
    requestId: "req-1",
    ...overrides,
  });
}

async function writeDay(date: string, lines: string[]): Promise<void> {
  await fs.writeFile(
    path.join(tmpDir, `app-${date}.jsonl`),
    lines.join("\n") + "\n",
  );
}

beforeEach(async () => {
  tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "leadforge-export-"));
  process.env.LOG_DIR = tmpDir;
});

afterEach(async () => {
  await fs.rm(tmpDir, { recursive: true, force: true });
  if (originalLogDir === undefined) delete process.env.LOG_DIR;
  else process.env.LOG_DIR = originalLogDir;
});

describe("exportLogs — combina vários dias", () => {
  it("junta as linhas de todos os dias do intervalo em NDJSON válido", async () => {
    await writeDay("2026-08-01", [line({ requestId: "a" })]);
    await writeDay("2026-08-02", [line({ requestId: "b" })]);
    await writeDay("2026-08-03", [line({ requestId: "c" })]);

    const result = await exportLogs({ from: "2026-08-01", to: "2026-08-03" });

    expect(result.contentType).toBe("application/x-ndjson");
    expect(result.filename).toBe("leadforge-logs-2026-08-01-2026-08-03.jsonl");
    expect(result.lineCount).toBe(3);

    const parsedLines = result.content
      .trim()
      .split("\n")
      .map((l) => JSON.parse(l));
    expect(parsedLines.map((p) => p.requestId)).toEqual(["a", "b", "c"]);
  });

  it("ignora dias sem arquivo (nenhum log naquele dia) sem quebrar", async () => {
    await writeDay("2026-08-01", [line({ requestId: "a" })]);
    // 2026-08-02 nunca é escrito.
    await writeDay("2026-08-03", [line({ requestId: "c" })]);

    const result = await exportLogs({ from: "2026-08-01", to: "2026-08-03" });
    expect(result.lineCount).toBe(2);
  });
});

describe("exportLogs — filtros level/scope", () => {
  it("filtra por level", async () => {
    await writeDay("2026-08-01", [
      line({ level: "ERROR", requestId: "e1" }),
      line({ level: "INFO", requestId: "i1" }),
      line({ level: "WARN", requestId: "w1" }),
    ]);

    const result = await exportLogs({
      from: "2026-08-01",
      to: "2026-08-01",
      level: "ERROR",
    });

    expect(result.lineCount).toBe(1);
    expect(result.content).toContain("e1");
    expect(result.content).not.toContain("i1");
  });

  it("filtra por scope", async () => {
    await writeDay("2026-08-01", [
      line({ scope: "api", requestId: "s-api" }),
      line({ scope: "next", requestId: "s-next" }),
    ]);

    const result = await exportLogs({
      from: "2026-08-01",
      to: "2026-08-01",
      scope: "next",
    });

    expect(result.lineCount).toBe(1);
    expect(result.content).toContain("s-next");
    expect(result.content).not.toContain("s-api");
  });

  it("combina level e scope (AND)", async () => {
    await writeDay("2026-08-01", [
      line({ scope: "api", level: "ERROR", requestId: "match" }),
      line({ scope: "api", level: "WARN", requestId: "wrong-level" }),
      line({ scope: "next", level: "ERROR", requestId: "wrong-scope" }),
    ]);

    const result = await exportLogs({
      from: "2026-08-01",
      to: "2026-08-01",
      scope: "api",
      level: "ERROR",
    });

    expect(result.lineCount).toBe(1);
    expect(result.content).toContain("match");
  });
});

describe("exportLogs — validação e limites (erro controlado)", () => {
  it("rejeita data em formato inválido", async () => {
    await expect(
      exportLogs({ from: "18-08-2026", to: "2026-08-18" }),
    ).rejects.toBeInstanceOf(BadRequestError);
  });

  it("rejeita 'from' depois de 'to'", async () => {
    await expect(
      exportLogs({ from: "2026-08-18", to: "2026-08-01" }),
    ).rejects.toBeInstanceOf(BadRequestError);
  });

  it("rejeita level fora do enum conhecido", async () => {
    await expect(
      exportLogs({
        from: "2026-08-01",
        to: "2026-08-01",
        level: "TOTALLY_INVALID" as never,
      }),
    ).rejects.toBeInstanceOf(BadRequestError);
  });

  it("rejeita intervalo maior que o máximo permitido", async () => {
    await expect(
      exportLogs({ from: "2026-01-01", to: "2026-12-31" }),
    ).rejects.toBeInstanceOf(BadRequestError);
  });

  it("rejeita exportação que excede o limite de bytes", async () => {
    // As constantes de limite (20 MB / 200_000 linhas) são internas, não
    // configuráveis por env nesta etapa — testamos o caminho de erro com uma
    // única linha artificialmente maior que o limite de bytes, mais rápido
    // de montar do que gerar 200 mil linhas reais.
    const hugeLine = line({
      metadata: { blob: "x".repeat(21 * 1024 * 1024) },
    });
    await writeDay("2026-08-01", [hugeLine]);

    await expect(
      exportLogs({ from: "2026-08-01", to: "2026-08-01" }),
    ).rejects.toBeInstanceOf(BadRequestError);
  });
});

describe("exportLogs — path traversal é impossível", () => {
  it("nunca aceita nome/caminho de arquivo do chamador — só from/to/level/scope existem na assinatura", async () => {
    // Não há parâmetro de arquivo na função — a única forma de "atacar" seria
    // via from/to, que passam por regex fixo YYYY-MM-DD antes de qualquer
    // acesso a disco.
    await expect(
      exportLogs({
        from: "../../../etc/passwd",
        to: "2026-08-18",
      } as never),
    ).rejects.toBeInstanceOf(BadRequestError);

    await expect(
      exportLogs({
        from: "2026-08-18",
        to: "2026-08-18/../../secrets",
      } as never),
    ).rejects.toBeInstanceOf(BadRequestError);
  });

  it("não lê nada fora de LOG_DIR mesmo com um arquivo homônimo fora dele", async () => {
    const outsideDir = await fs.mkdtemp(
      path.join(os.tmpdir(), "leadforge-outside-"),
    );
    await fs.writeFile(
      path.join(outsideDir, "app-2026-08-01.jsonl"),
      line({ requestId: "SECRETO-FORA-DO-LOG_DIR" }) + "\n",
    );

    // LOG_DIR aponta só para tmpDir — o arquivo homônimo em outsideDir nunca
    // deveria ser alcançado.
    const result = await exportLogs({
      from: "2026-08-01",
      to: "2026-08-01",
    });

    expect(result.lineCount).toBe(0);
    expect(result.content).not.toContain("SECRETO-FORA-DO-LOG_DIR");

    await fs.rm(outsideDir, { recursive: true, force: true });
  });
});
