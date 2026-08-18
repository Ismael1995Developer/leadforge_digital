import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { promises as fs } from "fs";
import os from "os";
import path from "path";
import { runRetentionSweep, scheduleRetentionSweep } from "./retention";

let tmpDir: string;
const originalRetentionDays = process.env.LOG_RETENTION_DAYS;
const originalMaxTotalMb = process.env.LOG_MAX_TOTAL_MB;

function daysAgo(n: number): string {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() - n);
  return d.toISOString().slice(0, 10);
}

function today(): string {
  return new Date().toISOString().slice(0, 10);
}

async function writeLogFile(name: string, sizeBytes = 10): Promise<string> {
  const filePath = path.join(tmpDir, name);
  await fs.writeFile(filePath, "a".repeat(sizeBytes));
  return filePath;
}

async function exists(filePath: string): Promise<boolean> {
  try {
    await fs.access(filePath);
    return true;
  } catch {
    return false;
  }
}

beforeEach(async () => {
  tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "leadforge-retention-"));
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

afterEach(async () => {
  vi.restoreAllMocks();
  await fs.rm(tmpDir, { recursive: true, force: true });
  if (originalRetentionDays === undefined)
    delete process.env.LOG_RETENTION_DAYS;
  else process.env.LOG_RETENTION_DAYS = originalRetentionDays;
  if (originalMaxTotalMb === undefined) delete process.env.LOG_MAX_TOTAL_MB;
  else process.env.LOG_MAX_TOTAL_MB = originalMaxTotalMb;
});

describe("runRetentionSweep — retenção por idade", () => {
  it("remove só os arquivos elegíveis (fora do padrão) mais velhos que LOG_RETENTION_DAYS", async () => {
    process.env.LOG_RETENTION_DAYS = "5";
    delete process.env.LOG_MAX_TOTAL_MB;

    const old1 = await writeLogFile(`app-${daysAgo(30)}.jsonl`);
    const old2 = await writeLogFile(`app-${daysAgo(10)}.jsonl`);
    const recent = await writeLogFile(`app-${daysAgo(1)}.jsonl`);
    const current = await writeLogFile(`app-${today()}.jsonl`);

    await runRetentionSweep(tmpDir);

    expect(await exists(old1)).toBe(false);
    expect(await exists(old2)).toBe(false);
    expect(await exists(recent)).toBe(true);
    expect(await exists(current)).toBe(true);
  });

  it("o arquivo do dia atual nunca é removido pela idade", async () => {
    process.env.LOG_RETENTION_DAYS = "1";
    delete process.env.LOG_MAX_TOTAL_MB;

    const current = await writeLogFile(`app-${today()}.jsonl`);
    await runRetentionSweep(tmpDir);

    expect(await exists(current)).toBe(true);
  });
});

describe("runRetentionSweep — limite de espaço total", () => {
  it("remove os arquivos mais antigos primeiro até caber no limite", async () => {
    delete process.env.LOG_RETENTION_DAYS; // não deixa a idade interferir
    process.env.LOG_MAX_TOTAL_MB = "2.5";

    const oneMb = 1024 * 1024;
    const day3 = await writeLogFile(`app-${daysAgo(3)}.jsonl`, oneMb);
    const day2 = await writeLogFile(`app-${daysAgo(2)}.jsonl`, oneMb);
    const day1 = await writeLogFile(`app-${daysAgo(1)}.jsonl`, oneMb);
    const current = await writeLogFile(`app-${today()}.jsonl`, oneMb);

    await runRetentionSweep(tmpDir);

    // 4 MB total, limite 2.5 MB — remove o mais velho (day3) primeiro; para
    // assim que couber (depois de também remover day2: 2 MB <= 2.5 MB).
    expect(await exists(day3)).toBe(false);
    expect(await exists(day2)).toBe(false);
    expect(await exists(day1)).toBe(true);
    expect(await exists(current)).toBe(true);
  });

  it("preserva o arquivo do dia atual mesmo que sozinho ele não caiba no limite", async () => {
    delete process.env.LOG_RETENTION_DAYS;
    process.env.LOG_MAX_TOTAL_MB = "0.1"; // bem menor que 1 MB

    const oneMb = 1024 * 1024;
    const current = await writeLogFile(`app-${today()}.jsonl`, oneMb);

    await expect(runRetentionSweep(tmpDir)).resolves.toBeUndefined();

    expect(await exists(current)).toBe(true);
    expect(console.warn).toHaveBeenCalled();
  });
});

describe("runRetentionSweep — nunca mexe em arquivo fora do padrão", () => {
  it("ignora arquivos que não batem com app-YYYY-MM-DD.jsonl", async () => {
    process.env.LOG_RETENTION_DAYS = "1";
    process.env.LOG_MAX_TOTAL_MB = "0.000001"; // força o limite a estourar sempre

    const readme = await writeLogFile("readme.txt");
    const backup = await writeLogFile(`app-${daysAgo(60)}.jsonl.bak`);
    const wrongCase = await writeLogFile(`APP-${daysAgo(60)}.jsonl`);
    const wrongExt = await writeLogFile(`app-${daysAgo(60)}.json`);

    await runRetentionSweep(tmpDir);

    expect(await exists(readme)).toBe(true);
    expect(await exists(backup)).toBe(true);
    expect(await exists(wrongCase)).toBe(true);
    expect(await exists(wrongExt)).toBe(true);
  });
});

describe("runRetentionSweep — falha de filesystem nunca lança", () => {
  it("diretório inexistente não derruba a aplicação", async () => {
    const missingDir = path.join(tmpDir, "nao-existe");
    await expect(runRetentionSweep(missingDir)).resolves.toBeUndefined();
    expect(console.warn).toHaveBeenCalled();
  });
});

describe("scheduleRetentionSweep — throttled por processo", () => {
  it("não repete a varredura antes do intervalo mínimo", async () => {
    process.env.LOG_RETENTION_DAYS = "1";
    delete process.env.LOG_MAX_TOTAL_MB;

    const first = await writeLogFile(`app-${daysAgo(30)}.jsonl`);
    scheduleRetentionSweep(tmpDir);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(await exists(first)).toBe(false);

    // Uma segunda varredura NÃO deveria rodar de novo tão cedo — cria outro
    // arquivo elegível e confirma que ele sobrevive por enquanto.
    const second = await writeLogFile(`app-${daysAgo(31)}.jsonl`);
    scheduleRetentionSweep(tmpDir);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(await exists(second)).toBe(true);
  });
});
