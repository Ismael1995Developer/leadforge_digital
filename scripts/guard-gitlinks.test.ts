import { spawnSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { scriptParaBash } from "./bash-script-path";

// Testa a trava de gitlink do ship (scripts/guard-gitlinks.sh, Bug-017) em
// repositórios Git descartáveis: execução real do script, sem mock. Não toca
// o repositório do projeto nem banco.

const SCRIPT = scriptParaBash(join(__dirname, "guard-gitlinks.sh"));
const env = { ...process.env, GIT_INDEX_FILE: undefined };
const autor = [
  "-c",
  "user.name=guard",
  "-c",
  "user.email=guard@example.invalid",
  "-c",
  "commit.gpgsign=false",
];

let raiz = "";

function git(cwd: string, ...args: string[]) {
  const r = spawnSync("git", args, { cwd, encoding: "utf8", env });
  if (r.status !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr}`);
  return r.stdout.trim();
}

function guard() {
  // Com o bash do WSL (script em /mnt/...), iniciar o processo com cwd dentro
  // do repositório descartável deixa a pasta presa pelo WSL: o `rmSync` do
  // afterEach falha com EPERM, mesmo com tentativas. Por isso o processo nasce
  // fora da pasta e entra nela dentro do bash.
  const viaWsl = SCRIPT.startsWith("/mnt/");
  const r = viaWsl
    ? spawnSync(
        "bash",
        ["-c", `cd '${scriptParaBash(raiz)}' && bash '${SCRIPT}'`],
        { cwd: tmpdir(), encoding: "utf8", env },
      )
    : spawnSync("bash", [SCRIPT], { cwd: raiz, encoding: "utf8", env });
  return { status: r.status, out: (r.stdout || "").trim() };
}

function repoAninhado(nome: string, comCommit = true) {
  const dir = join(raiz, nome);
  mkdirSync(dir, { recursive: true });
  git(dir, "init", "-q");
  writeFileSync(join(dir, "codigo.ts"), "export const x = 1;\n");
  if (comCommit) {
    git(dir, "add", "codigo.ts");
    git(dir, ...autor, "commit", "-q", "-m", "interno");
  }
}

function indiceReal() {
  try {
    return readFileSync(join(raiz, ".git", "index"));
  } catch {
    return null;
  }
}

describe("guard-gitlinks.sh", () => {
  beforeEach(() => {
    raiz = mkdtempSync(join(tmpdir(), "guard-gitlinks-"));
    git(raiz, "init", "-q");
    writeFileSync(join(raiz, "a.txt"), "um\n");
    git(raiz, "add", "a.txt");
    git(raiz, ...autor, "commit", "-q", "-m", "base");
  });

  afterEach(() => rmSync(raiz, { recursive: true, force: true }));

  it("passa sem repositório aninhado, com arquivo novo comum", () => {
    writeFileSync(join(raiz, "novo.txt"), "novo\n");
    expect(guard()).toEqual({ status: 0, out: "" });
  });

  it("recusa repositório aninhado não rastreado e nomeia a pasta", () => {
    repoAninhado("legispro");
    const r = guard();
    expect(r.status).toBe(1);
    expect(r.out).toContain("Trava de gitlink");
    expect(r.out).toMatch(/^ {2}legispro$/m);
  });

  it("não altera o índice real nem o status ao recusar", () => {
    repoAninhado("erp-juridico");
    const antesIndice = indiceReal();
    const antesStatus = git(raiz, "status", "--porcelain");
    expect(guard().status).toBe(1);
    expect(indiceReal()).toEqual(antesIndice);
    expect(git(raiz, "status", "--porcelain")).toBe(antesStatus);
  });

  it("recusa gitlink que já estava no índice", () => {
    repoAninhado("vendor/lib");
    git(raiz, "add", "vendor/lib");
    expect(git(raiz, "ls-files", "-s", "vendor/lib")).toMatch(/^160000 /);
    const r = guard();
    expect(r.status).toBe(1);
    expect(r.out).toMatch(/^ {2}vendor\/lib$/m);
  });

  it("aceita submódulo declarado no .gitmodules", () => {
    repoAninhado("modulo");
    writeFileSync(
      join(raiz, ".gitmodules"),
      '[submodule "modulo"]\n\tpath = modulo\n\turl = https://example.invalid/modulo.git\n',
    );
    expect(guard()).toEqual({ status: 0, out: "" });
  });

  it("falha fechada quando o git add -A não consegue inspecionar", () => {
    // Repositório aninhado sem commit: o git recusa adicioná-lo.
    repoAninhado("vazio", false);
    const r = guard();
    expect(r.status).toBe(1);
    expect(r.out).toContain("não foi possível inspecionar");
  });
});
