import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

// Testa a impressão digital do gate (scripts/gate-fingerprint.sh) num
// repositório Git descartável: execução real do script, sem mock. Não toca o
// repositório do projeto nem banco.
// O bash do PATH nesta máquina pode ser o WSL. Ele não abre `C:/...`
// (sai 127, stdout vazio). `wslpath` devolve `/mnt/<disco>/...`. No Linux
// não há letra de disco e o caminho do teste permanece o do próprio sistema.
function scriptParaBash(abs: string): string {
  const forward = abs.replace(/\\/g, "/");
  if (!/^[A-Za-z]:\//.test(forward)) return forward;
  const uname = spawnSync("bash", ["-c", "uname -a"], { encoding: "utf8" });
  if (!(uname.stdout || "").toLowerCase().includes("microsoft")) return forward;
  const translated = spawnSync("wsl.exe", ["wslpath", "-u", forward], {
    encoding: "utf8",
  });
  const mnt = translated.status === 0 ? translated.stdout.trim() : "";
  return mnt.startsWith("/mnt/") ? mnt : forward;
}

const SCRIPT = scriptParaBash(join(__dirname, "gate-fingerprint.sh"));
const raiz = mkdtempSync(join(tmpdir(), "gate-fp-"));
const env = { ...process.env, GIT_INDEX_FILE: undefined };

function git(...args: string[]) {
  const r = spawnSync("git", args, { cwd: raiz, encoding: "utf8", env });
  if (r.status !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr}`);
  return r.stdout.trim();
}

function gate(cmd: string) {
  const r = spawnSync("bash", [SCRIPT, cmd], {
    cwd: raiz,
    encoding: "utf8",
    env,
  });
  return { status: r.status, out: r.stdout.trim() };
}

function limpar() {
  for (const f of ["a.txt", "novo.txt", "ignorado.log", ".gitignore"]) {
    rmSync(join(raiz, f), { force: true });
  }
}

describe("gate-fingerprint.sh", () => {
  beforeAll(() => {
    git("init", "-q");
    expect(git("rev-parse", "--git-dir")).toBe(".git");
  });

  beforeEach(() => {
    limpar();
    gate("clear");
    writeFileSync(join(raiz, ".gitignore"), "*.log\n");
    writeFileSync(join(raiz, "a.txt"), "um\n");
  });

  afterAll(() => rmSync(raiz, { recursive: true, force: true }));

  it("é estável quando nada muda", () => {
    expect(gate("print").out).toBe(gate("print").out);
    expect(gate("print").out).toMatch(/^[0-9a-f]{40}$/);
  });

  it("muda com alteração não commitada e volta ao reverter", () => {
    const base = gate("print").out;
    writeFileSync(join(raiz, "a.txt"), "dois\n");
    expect(gate("print").out).not.toBe(base);
    writeFileSync(join(raiz, "a.txt"), "um\n");
    expect(gate("print").out).toBe(base);
  });

  it("muda com arquivo novo não rastreado, mas não com arquivo ignorado", () => {
    const base = gate("print").out;
    writeFileSync(join(raiz, "ignorado.log"), "lixo\n");
    expect(gate("print").out).toBe(base);
    writeFileSync(join(raiz, "novo.txt"), "novo\n");
    expect(gate("print").out).not.toBe(base);
  });

  it("não altera o índice real nem o status do repositório", () => {
    const antesIndice = (() => {
      try {
        return readFileSync(join(raiz, ".git", "index"));
      } catch {
        return null;
      }
    })();
    const antesStatus = git("status", "--porcelain");
    gate("print");
    gate("record");
    const depoisIndice = (() => {
      try {
        return readFileSync(join(raiz, ".git", "index"));
      } catch {
        return null;
      }
    })();
    expect(depoisIndice).toEqual(antesIndice);
    expect(git("status", "--porcelain")).toBe(antesStatus);
  });

  it("selo: valida só para os mesmos arquivos", () => {
    expect(gate("valid").status).toBe(1); // sem selo
    expect(gate("record").status).toBe(0);
    expect(gate("valid").status).toBe(0);
    writeFileSync(join(raiz, "a.txt"), "mudou depois do selo\n");
    expect(gate("valid").status).toBe(1);
    expect(gate("confirm").status).toBe(1);
  });

  it("selo: arquivo novo depois de aprovado invalida", () => {
    gate("record");
    writeFileSync(join(raiz, "novo.txt"), "x\n");
    expect(gate("valid").status).toBe(1);
  });

  it("clear remove o selo", () => {
    gate("record");
    gate("clear");
    expect(gate("valid").status).toBe(1);
  });

  it("recusa argumento desconhecido", () => {
    expect(gate("xyz").status).toBe(2);
  });

  // O CI compara o selo com a árvore do commit: prova que o que foi validado
  // é exatamente o SHA do checkout, sem arquivo a mais nem a menos.
  it("em checkout limpo, é a árvore do HEAD; sujo, diverge", () => {
    git("add", "-A");
    git(
      "-c",
      "user.name=gate",
      "-c",
      "user.email=gate@example.invalid",
      "-c",
      "commit.gpgsign=false",
      "commit",
      "-q",
      "-m",
      "base",
    );
    expect(gate("print").out).toBe(git("rev-parse", "HEAD^{tree}"));
    writeFileSync(join(raiz, "a.txt"), "sujo\n");
    expect(gate("print").out).not.toBe(git("rev-parse", "HEAD^{tree}"));
  });
});
