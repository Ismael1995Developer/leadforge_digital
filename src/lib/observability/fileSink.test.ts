import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { promises as fs } from "fs";
import os from "os";
import path from "path";
import { writeToJsonlFile, type FileSinkEntry } from "./fileSink";

let tmpDir: string;

function baseEntry(overrides: Partial<FileSinkEntry> = {}): FileSinkEntry {
  return {
    timestamp: "2026-08-18T12:00:00.000Z",
    level: "ERROR",
    scope: "api",
    action: "unhandled-error",
    message: "falha inesperada",
    requestId: "req-1",
    ...overrides,
  };
}

beforeEach(async () => {
  tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "leadforge-log-test-"));
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(async () => {
  vi.restoreAllMocks();
  await fs.rm(tmpDir, { recursive: true, force: true });
});

describe("writeToJsonlFile", () => {
  it("cria o diretório e escreve uma linha JSON válida", async () => {
    await writeToJsonlFile(baseEntry(), tmpDir);

    const file = path.join(tmpDir, "app-2026-08-18.jsonl");
    const content = await fs.readFile(file, "utf8");
    const lines = content.trim().split("\n");
    expect(lines).toHaveLength(1);

    const parsed = JSON.parse(lines[0]);
    expect(parsed.level).toBe("ERROR");
    expect(parsed.scope).toBe("api");
    expect(parsed.requestId).toBe("req-1");
  });

  it("várias escritas geram uma linha por evento, sem intercalar", async () => {
    await Promise.all([
      writeToJsonlFile(baseEntry({ requestId: "req-1" }), tmpDir),
      writeToJsonlFile(baseEntry({ requestId: "req-2" }), tmpDir),
      writeToJsonlFile(baseEntry({ requestId: "req-3" }), tmpDir),
      writeToJsonlFile(baseEntry({ requestId: "req-4" }), tmpDir),
      writeToJsonlFile(baseEntry({ requestId: "req-5" }), tmpDir),
    ]);

    const file = path.join(tmpDir, "app-2026-08-18.jsonl");
    const content = await fs.readFile(file, "utf8");
    const lines = content.trim().split("\n");
    expect(lines).toHaveLength(5);

    const requestIds = new Set<string>();
    for (const line of lines) {
      const parsed = JSON.parse(line); // lança se alguma linha estiver corrompida/intercalada
      requestIds.add(parsed.requestId);
    }
    expect(requestIds.size).toBe(5);
  });

  it("usa a data do timestamp do evento para o nome do arquivo, não a data atual", async () => {
    await writeToJsonlFile(
      baseEntry({ timestamp: "2020-01-05T23:00:00.000Z" }),
      tmpDir,
    );
    const file = path.join(tmpDir, "app-2020-01-05.jsonl");
    await expect(fs.readFile(file, "utf8")).resolves.toContain("2020-01-05");
  });

  it("nunca lança quando o diretório não pode ser criado — fallback de console", async () => {
    // Um arquivo comum no lugar do diretório força ENOTDIR ao tentar
    // mkdir/appendFile dentro dele.
    const blockerPath = path.join(tmpDir, "blocked-as-file");
    await fs.writeFile(blockerPath, "não é um diretório");

    await expect(
      writeToJsonlFile(baseEntry(), blockerPath),
    ).resolves.toBeUndefined();
    expect(console.error).toHaveBeenCalled();
  });

  it("conteúdo sensível chega sanitizado (responsabilidade do chamador) — o sink só serializa", async () => {
    await writeToJsonlFile(
      baseEntry({
        message: "erro com [CPF] mascarado",
        metadata: { note: "[REDACTED]" },
      }),
      tmpDir,
    );
    const file = path.join(tmpDir, "app-2026-08-18.jsonl");
    const content = await fs.readFile(file, "utf8");
    expect(content).not.toContain("123.456.789-01");
    expect(content).toContain("[REDACTED]");
  });
});
