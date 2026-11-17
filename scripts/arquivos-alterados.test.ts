import { spawnSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { scriptParaBash } from "./bash-script-path";

// Testa scripts/arquivos-alterados.sh num repositório Git descartável:
// execução real, sem mock. Não toca o repositório do projeto nem banco.

const SCRIPT = scriptParaBash(join(__dirname, "arquivos-alterados.sh"));
const raiz = mkdtempSync(join(tmpdir(), "alterados-"));
// GATE_BASE_REF de quem roda o teste não pode mudar a base do repositório de teste.
const env = {
  ...process.env,
  GIT_INDEX_FILE: undefined,
  GATE_BASE_REF: undefined,
};

function git(...args: string[]) {
  const r = spawnSync(
    "git",
    [
      "-c",
      "user.name=t",
      "-c",
      "user.email=t@t.test",
      "-c",
      "commit.gpgsign=false",
      ...args,
    ],
    { cwd: raiz, encoding: "utf8", env },
  );
  if (r.status !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr}`);
  return r.stdout.trim();
}

function alterados(filtro?: string) {
  const r = spawnSync("bash", [SCRIPT, ...(filtro ? [filtro] : [])], {
    cwd: raiz,
    encoding: "utf8",
    env,
  });
  return {
    status: r.status,
    lista: r.stdout.split("\n").filter(Boolean),
  };
}

function escrever(rel: string, texto: string) {
  const abs = join(raiz, rel);
  mkdirSync(join(abs, ".."), { recursive: true });
  writeFileSync(abs, texto);
}

describe("arquivos-alterados.sh", () => {
  beforeAll(() => {
    git("init", "-q", "-b", "main");
    escrever(".gitignore", "*.log\n");
    escrever("base.ts", "export const a = 1;\n");
    escrever("apagar.ts", "export const b = 1;\n");
    git("add", "-A");
    git("commit", "-q", "-m", "base");
  });

  afterAll(() => rmSync(raiz, { recursive: true, force: true }));

  it("sem alteração, a lista é vazia", () => {
    expect(alterados()).toEqual({ status: 0, lista: [] });
  });

  it("junta commitado na branch, staged, não staged e novo; ignora o ignorado", () => {
    git("checkout", "-q", "-b", "feat/x");
    escrever("commitado.ts", "export const c = 1;\n");
    git("add", "-A");
    git("commit", "-q", "-m", "c");
    escrever("staged.md", "# s\n");
    git("add", "staged.md");
    escrever("base.ts", "export const a = 2;\n");
    escrever("novo/dir/arquivo.tsx", "export const n = 1;\n");
    escrever("ruido.log", "x\n");
    expect(alterados().lista).toEqual([
      "base.ts",
      "commitado.ts",
      "novo/dir/arquivo.tsx",
      "staged.md",
    ]);
  });

  it("arquivo apagado não entra", () => {
    unlinkSync(join(raiz, "apagar.ts"));
    expect(alterados().lista).not.toContain("apagar.ts");
  });

  it("o filtro por extensão limita a lista", () => {
    expect(alterados("\\.(ts|tsx)$").lista).toEqual([
      "base.ts",
      "commitado.ts",
      "novo/dir/arquivo.tsx",
    ]);
  });

  it("sem a main como base, sai com 3 e não imprime nada", () => {
    git("branch", "-q", "-m", "main", "outra");
    expect(alterados()).toEqual({ status: 3, lista: [] });
  });
});
