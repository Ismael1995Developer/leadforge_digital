import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { CI_WORKFLOW_PATH, decidirDeploy } from "./ci-verde.mjs";

// Simulações das respostas da API do GitHub para o portão do deploy
// (main.yml, job ci-verde; regra da Feature-040). Nenhuma chamada real ao GitHub.
const REPO = "dono/leadforge";
const SHA_MAIN = "a".repeat(40); // commit de merge na main
const SHA_HEAD = "c".repeat(40); // commit de cabeça do PR
const OUTRO_SHA = "b".repeat(40);
const ARVORE = "d".repeat(40);
const OUTRA_ARVORE = "e".repeat(40);

type Obj = Record<string, unknown>;

/** Execução do CI na BRANCH do PR (a rota normal). */
function run(extra: Obj = {}): Obj {
  return {
    id: 1,
    run_number: 1,
    html_url: "https://github.com/dono/leadforge/actions/runs/1",
    path: CI_WORKFLOW_PATH,
    event: "push",
    head_branch: "feat/x",
    head_sha: SHA_HEAD,
    status: "completed",
    conclusion: "success",
    created_at: "2026-11-17T10:00:00Z",
    repository: { full_name: REPO },
    head_repository: { full_name: REPO },
    ...extra,
  };
}

/** Execução do CI disparada à mão na main (rota B). */
function runManual(extra: Obj = {}): Obj {
  return run({
    id: 9,
    event: "workflow_dispatch",
    head_branch: "main",
    head_sha: SHA_MAIN,
    ...extra,
  });
}

function respostaRuns(runs: Obj[], total = runs.length) {
  return { total_count: total, workflow_runs: runs };
}

function pr(extra: Obj = {}, runs: Obj[] = [run()]): Obj {
  return {
    number: 7,
    baseRef: "main",
    mergeCommitSha: SHA_MAIN,
    headSha: SHA_HEAD,
    headRepo: REPO,
    treeHead: ARVORE,
    runs: respostaRuns(runs),
    ...extra,
  };
}

function pacote(pulls: Obj[], manual: Obj[] = [], arvoreMain = ARVORE) {
  return { arvoreMain, pulls, manual: respostaRuns(manual) };
}

function decide(
  p: unknown,
  over: Partial<Parameters<typeof decidirDeploy>[0]> = {},
) {
  return decidirDeploy({
    pacote: p as Parameters<typeof decidirDeploy>[0]["pacote"],
    sha: SHA_MAIN,
    ref: "refs/heads/main",
    evento: "push",
    repo: REPO,
    ...over,
  });
}

describe("decidirDeploy — rota do PR (CI da branch + mesma árvore)", () => {
  it("PR mesclado, CI verde no commit de cabeça e árvore igual: libera", () => {
    const r = decide(pacote([pr()]));
    expect(r.ok).toBe(true);
    expect(r.run?.id).toBe(1);
  });

  it("árvore da main diferente da testada no PR: bloqueia", () => {
    const r = decide(pacote([pr({ treeHead: OUTRA_ARVORE })]));
    expect(r.ok).toBe(false);
    expect(r.motivo).toMatch(/árvore/);
  });

  it("sem como comparar as árvores: bloqueia", () => {
    expect(decide(pacote([pr({ treeHead: undefined })])).ok).toBe(false);
    expect(decide(pacote([pr()], [], "")).ok).toBe(false);
  });

  it("PR vindo de fork: bloqueia mesmo com CI verde", () => {
    const r = decide(pacote([pr({ headRepo: "fork/leadforge" })]));
    expect(r.ok).toBe(false);
    expect(r.motivo).toMatch(/fork/);
  });

  it("PR mesclado em outra base ou que gerou outro commit: bloqueia", () => {
    expect(decide(pacote([pr({ baseRef: "develop" })])).ok).toBe(false);
    expect(decide(pacote([pr({ mergeCommitSha: OUTRO_SHA })])).ok).toBe(false);
  });

  it("sem nenhum PR e sem CI manual: bloqueia", () => {
    const r = decide(pacote([]));
    expect(r.ok).toBe(false);
    expect(r.motivo).toMatch(/nenhum PR/);
  });

  it.each(["queued", "in_progress", "waiting", "requested", "pending"])(
    "CI da branch pendente (%s): bloqueia",
    (status) => {
      const r = decide(pacote([pr({}, [run({ status, conclusion: null })])]));
      expect(r.ok).toBe(false);
      expect(r.motivo).toMatch(/não terminou/);
    },
  );

  it.each([
    "failure",
    "cancelled",
    "timed_out",
    "skipped",
    "neutral",
    "action_required",
    "stale",
    "startup_failure",
    null,
  ])("CI da branch concluído como %s: bloqueia", (conclusion) => {
    expect(decide(pacote([pr({}, [run({ conclusion })])])).ok).toBe(false);
  });

  it("verde antigo e falha mais recente no mesmo commit: bloqueia", () => {
    const r = decide(
      pacote([
        pr({}, [
          run({ id: 1, created_at: "2026-11-17T10:00:00Z" }),
          run({
            id: 2,
            created_at: "2026-11-17T11:00:00Z",
            conclusion: "failure",
          }),
        ]),
      ]),
    );
    expect(r.ok).toBe(false);
    expect(r.run?.id).toBe(2);
  });

  it("falha antiga e verde mais recente no mesmo commit: libera", () => {
    const r = decide(
      pacote([
        pr({}, [
          run({
            id: 1,
            created_at: "2026-11-17T10:00:00Z",
            conclusion: "failure",
          }),
          run({ id: 2, created_at: "2026-11-17T11:00:00Z" }),
        ]),
      ]),
    );
    expect(r.ok).toBe(true);
    expect(r.run?.id).toBe(2);
  });

  it("CI verde de outro commit da branch não vale", () => {
    expect(decide(pacote([pr({}, [run({ head_sha: OUTRO_SHA })])])).ok).toBe(
      false,
    );
  });

  it("CI por disparo manual ou rodado na main não vale na rota do PR", () => {
    expect(
      decide(pacote([pr({}, [run({ event: "workflow_dispatch" })])])).ok,
    ).toBe(false);
    expect(decide(pacote([pr({}, [run({ head_branch: "main" })])])).ok).toBe(
      false,
    );
  });

  it("execução de outro workflow ou de fork não conta", () => {
    expect(
      decide(pacote([pr({}, [run({ path: ".github/workflows/outro.yml" })])]))
        .ok,
    ).toBe(false);
    expect(
      decide(
        pacote([
          pr({}, [run({ head_repository: { full_name: "fork/leadforge" } })]),
        ]),
      ).ok,
    ).toBe(false);
  });

  it("consulta incompleta (mais execuções que as devolvidas): bloqueia", () => {
    const incompleta = pr();
    incompleta.runs = respostaRuns([run()], 150);
    expect(decide(pacote([incompleta])).ok).toBe(false);
  });

  it("resposta em formato inesperado: bloqueia", () => {
    expect(decide(pacote([pr({ runs: { message: "Not Found" } })])).ok).toBe(
      false,
    );
  });

  it("com dois PRs associados, basta um que satisfaça tudo", () => {
    const ruim = pr({ number: 5, treeHead: OUTRA_ARVORE });
    const bom = pr({ number: 6 });
    const r = decide(pacote([ruim, bom]));
    expect(r.ok).toBe(true);
  });
});

describe("decidirDeploy — rota manual (CI disparado na main)", () => {
  it("CI manual verde na main para o mesmo SHA: libera (hotfix)", () => {
    const r = decide(pacote([], [runManual()]));
    expect(r.ok).toBe(true);
    expect(r.run?.id).toBe(9);
  });

  it("árvore diferente no PR, mas CI manual verde na main: libera", () => {
    const r = decide(pacote([pr({ treeHead: OUTRA_ARVORE })], [runManual()]));
    expect(r.ok).toBe(true);
  });

  it("CI manual de outro SHA, de outra branch ou por push: bloqueia", () => {
    expect(decide(pacote([], [runManual({ head_sha: OUTRO_SHA })])).ok).toBe(
      false,
    );
    expect(decide(pacote([], [runManual({ head_branch: "feat/x" })])).ok).toBe(
      false,
    );
    expect(decide(pacote([], [runManual({ event: "push" })])).ok).toBe(false);
  });

  it("CI manual falho ou pendente: bloqueia", () => {
    expect(decide(pacote([], [runManual({ conclusion: "failure" })])).ok).toBe(
      false,
    );
    expect(
      decide(
        pacote([], [runManual({ status: "in_progress", conclusion: null })]),
      ).ok,
    ).toBe(false);
  });

  it("CI manual de fork não conta", () => {
    expect(
      decide(
        pacote(
          [],
          [runManual({ head_repository: { full_name: "fork/leadforge" } })],
        ),
      ).ok,
    ).toBe(false);
  });
});

describe("decidirDeploy — disparo do deploy", () => {
  it("push na main e disparo manual são aceitos", () => {
    expect(decide(pacote([pr()]), { evento: "push" }).ok).toBe(true);
    expect(decide(pacote([pr()]), { evento: "workflow_dispatch" }).ok).toBe(
      true,
    );
  });

  it("deploy disparado de outra branch: bloqueia mesmo com CI verde", () => {
    expect(decide(pacote([pr()]), { ref: "refs/heads/feat/x" }).ok).toBe(false);
  });

  it("deploy disparado de tag: bloqueia", () => {
    expect(decide(pacote([pr()]), { ref: "refs/tags/v1" }).ok).toBe(false);
  });

  it("deploy por outro evento (agendado, PR): bloqueia", () => {
    expect(decide(pacote([pr()]), { evento: "schedule" }).ok).toBe(false);
    expect(decide(pacote([pr()]), { evento: "pull_request" }).ok).toBe(false);
  });

  it("SHA inválido ou pacote ausente: bloqueia", () => {
    expect(decide(pacote([pr()]), { sha: "abc" }).ok).toBe(false);
    expect(decide(null).ok).toBe(false);
  });
});

describe("scripts/ci-verde.mjs (linha de comando)", () => {
  const dir = mkdtempSync(join(tmpdir(), "ci-verde-"));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  function cli(p: unknown) {
    const arquivo = join(dir, "pacote.json");
    const saida = join(dir, "github_output");
    writeFileSync(arquivo, JSON.stringify(p));
    writeFileSync(saida, "");
    const r = spawnSync(
      process.execPath,
      [join(__dirname, "ci-verde.mjs"), arquivo],
      {
        encoding: "utf8",
        // Herda o ambiente e sobrescreve tudo que o verificador lê.
        env: {
          ...process.env,
          GITHUB_SHA: SHA_MAIN,
          GITHUB_REF: "refs/heads/main",
          GITHUB_EVENT_NAME: "push",
          GITHUB_REPOSITORY: REPO,
          GITHUB_OUTPUT: saida,
        },
      },
    );
    return {
      status: r.status,
      err: r.stderr,
      out: readFileSync(saida, "utf8"),
    };
  }

  it("sai com 0 e grava run_id quando o PR passou no CI com a mesma árvore", () => {
    const r = cli(pacote([pr({}, [run({ id: 42 })])]));
    expect(r.status).toBe(0);
    expect(r.out).toContain("run_id=42");
  });

  it("sai com 1 e explica quando bloqueia", () => {
    const r = cli(pacote([pr({ treeHead: OUTRA_ARVORE })]));
    expect(r.status).toBe(1);
    expect(r.err).toMatch(/Deploy bloqueado/);
  });
});
