import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { CI_WORKFLOW_PATH } from "./ci-verde.mjs";
import { decidirMerge } from "./merge-seguro.mjs";

// Decisão do `make merge` (scripts/merge-seguro.mjs) com respostas simuladas
// do `gh`. Nenhuma chamada real ao GitHub.
const REPO = "dono/leadforge";
const HEAD = "c".repeat(40);
const OUTRO = "b".repeat(40);

type Obj = Record<string, unknown>;

function run(extra: Obj = {}): Obj {
  return {
    id: 1,
    run_number: 1,
    html_url: "https://github.com/dono/leadforge/actions/runs/1",
    path: CI_WORKFLOW_PATH,
    event: "push",
    head_branch: "feat/x",
    head_sha: HEAD,
    status: "completed",
    conclusion: "success",
    created_at: "2026-11-17T10:00:00Z",
    repository: { full_name: REPO },
    head_repository: { full_name: REPO },
    ...extra,
  };
}

function runs(lista: Obj[] = [run()], total = lista.length) {
  return { total_count: total, workflow_runs: lista };
}

function pr(extra: Obj = {}) {
  return {
    number: 591,
    state: "OPEN",
    isDraft: false,
    baseRefName: "main",
    isCrossRepository: false,
    headRefOid: HEAD,
    ...extra,
  };
}

function decide(over: Partial<Parameters<typeof decidirMerge>[0]> = {}) {
  return decidirMerge({
    repo: REPO,
    pr: pr(),
    behindBy: 0,
    runs: runs(),
    ...over,
  });
}

describe("decidirMerge", () => {
  it("PR aberto, em dia com a main e CI verde no commit de cabeça: libera", () => {
    const r = decide();
    expect(r.ok).toBe(true);
    expect(r.headSha).toBe(HEAD);
    expect(r.run?.id).toBe(1);
  });

  it("branch atrás da main: recusa e manda atualizar", () => {
    const r = decide({ behindBy: 3 });
    expect(r.ok).toBe(false);
    expect(r.motivo).toMatch(/3 commit\(s\) atrás da main/);
  });

  it("não deu para comparar com a main: recusa", () => {
    expect(decide({ behindBy: undefined }).ok).toBe(false);
    expect(decide({ behindBy: "0" }).ok).toBe(false);
    expect(decide({ behindBy: 1.5 }).ok).toBe(false);
  });

  it.each(["queued", "in_progress", "waiting", "requested", "pending"])(
    "CI pendente (%s): recusa",
    (status) => {
      const r = decide({ runs: runs([run({ status, conclusion: null })]) });
      expect(r.ok).toBe(false);
      expect(r.motivo).toMatch(/não terminou/);
    },
  );

  it.each(["failure", "cancelled", "timed_out", "skipped", null])(
    "CI concluído como %s: recusa",
    (conclusion) => {
      expect(decide({ runs: runs([run({ conclusion })]) }).ok).toBe(false);
    },
  );

  it("sem nenhum CI para o commit: recusa", () => {
    const r = decide({ runs: runs([]) });
    expect(r.ok).toBe(false);
    expect(r.motivo).toMatch(/nenhuma execução/);
  });

  it("CI verde de outro commit da branch não vale (push novo depois do CI)", () => {
    expect(decide({ runs: runs([run({ head_sha: OUTRO })]) }).ok).toBe(false);
  });

  it("verde antigo e falha mais recente no mesmo commit: recusa", () => {
    const r = decide({
      runs: runs([
        run({ id: 1, created_at: "2026-11-17T10:00:00Z" }),
        run({
          id: 2,
          created_at: "2026-11-17T11:00:00Z",
          conclusion: "failure",
        }),
      ]),
    });
    expect(r.ok).toBe(false);
    expect(r.run?.id).toBe(2);
  });

  it("CI disparado à mão ou rodado na main não conta", () => {
    expect(
      decide({ runs: runs([run({ event: "workflow_dispatch" })]) }).ok,
    ).toBe(false);
    expect(decide({ runs: runs([run({ head_branch: "main" })]) }).ok).toBe(
      false,
    );
  });

  it("consulta incompleta ou resposta inesperada: recusa", () => {
    expect(decide({ runs: runs([run()], 150) }).ok).toBe(false);
    expect(decide({ runs: { message: "Not Found" } }).ok).toBe(false);
  });

  it.each([
    ["fechado", { state: "CLOSED" }],
    ["mesclado", { state: "MERGED" }],
    ["rascunho", { isDraft: true }],
    ["base diferente da main", { baseRefName: "develop" }],
    ["fork", { isCrossRepository: true }],
    ["fork sem a informação", { isCrossRepository: undefined }],
    ["commit de cabeça inválido", { headRefOid: "abc" }],
  ])("PR %s: recusa", (_nome, extra) => {
    expect(decide({ pr: pr(extra as Obj) }).ok).toBe(false);
  });

  it("dados do PR ausentes ou repositório vazio: recusa", () => {
    expect(
      decidirMerge({ repo: REPO, pr: null as never, behindBy: 0, runs: runs() })
        .ok,
    ).toBe(false);
    expect(decide({ repo: "" }).ok).toBe(false);
  });
});

describe("scripts/merge-seguro.mjs (linha de comando)", () => {
  const dir = mkdtempSync(join(tmpdir(), "merge-seguro-"));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  function cli(pacote: unknown) {
    const arquivo = join(dir, "pacote.json");
    writeFileSync(arquivo, JSON.stringify(pacote));
    const r = spawnSync(
      process.execPath,
      [join(__dirname, "merge-seguro.mjs"), arquivo],
      { encoding: "utf8" },
    );
    return { status: r.status, out: r.stdout.trim(), err: r.stderr };
  }

  it("sai com 0 e imprime só o SHA a conferir no merge", () => {
    const r = cli({ repo: REPO, pr: pr(), behindBy: 0, runs: runs() });
    expect(r.status).toBe(0);
    expect(r.out).toBe(HEAD);
  });

  it("sai com 1 e explica quando recusa", () => {
    const r = cli({ repo: REPO, pr: pr(), behindBy: 2, runs: runs() });
    expect(r.status).toBe(1);
    expect(r.out).toBe("");
    expect(r.err).toMatch(/Merge recusado/);
  });
});
