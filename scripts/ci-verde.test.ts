import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { CI_WORKFLOW_PATH, decidirDeploy } from "./ci-verde.mjs";

// Simulações das respostas da API do GitHub para o portão do deploy
// (main.yml, job ci-verde). Nenhuma chamada real ao GitHub.
const REPO = "dono/leadforge";
const SHA = "a".repeat(40);
const OUTRO_SHA = "b".repeat(40);

type Run = Record<string, unknown>;

function run(extra: Run = {}): Run {
  return {
    id: 1,
    run_number: 1,
    html_url: "https://github.com/dono/leadforge/actions/runs/1",
    path: CI_WORKFLOW_PATH,
    event: "push",
    head_branch: "main",
    head_sha: SHA,
    status: "completed",
    conclusion: "success",
    created_at: "2026-10-29T10:00:00Z",
    repository: { full_name: REPO },
    head_repository: { full_name: REPO },
    ...extra,
  };
}

function resposta(runs: Run[], total = runs.length) {
  return { total_count: total, workflow_runs: runs };
}

function decide(
  runs: Run[],
  over: Partial<Parameters<typeof decidirDeploy>[0]> = {},
) {
  return decidirDeploy({
    resposta: resposta(runs),
    sha: SHA,
    ref: "refs/heads/main",
    evento: "workflow_dispatch",
    repo: REPO,
    ...over,
  });
}

describe("decidirDeploy — CI do mesmo SHA", () => {
  it("aprovado para o SHA correto: libera", () => {
    const r = decide([run()]);
    expect(r.ok).toBe(true);
    expect(r.run?.id).toBe(1);
  });

  it("ausente: bloqueia", () => {
    expect(decide([]).ok).toBe(false);
  });

  it.each(["queued", "in_progress", "waiting", "requested", "pending"])(
    "pendente (%s): bloqueia",
    (status) => {
      const r = decide([run({ status, conclusion: null })]);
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
  ])("concluído como %s: bloqueia", (conclusion) => {
    expect(decide([run({ conclusion })]).ok).toBe(false);
  });

  it("aprovado para outro SHA: bloqueia", () => {
    expect(decide([run({ head_sha: OUTRO_SHA })]).ok).toBe(false);
  });

  it("CI disparado manualmente (workflow_dispatch) não conta", () => {
    expect(decide([run({ event: "workflow_dispatch" })]).ok).toBe(false);
  });

  it("CI de outra branch não conta", () => {
    expect(decide([run({ head_branch: "feat/x" })]).ok).toBe(false);
  });

  it("execução de outro workflow não conta", () => {
    expect(decide([run({ path: ".github/workflows/outro.yml" })]).ok).toBe(
      false,
    );
  });

  it("execução vinda de fork não conta", () => {
    expect(
      decide([run({ head_repository: { full_name: "fork/leadforge" } })]).ok,
    ).toBe(false);
  });

  it("verde antigo e falha mais recente do mesmo SHA: bloqueia", () => {
    const r = decide([
      run({ id: 1, created_at: "2026-10-29T10:00:00Z" }),
      run({ id: 2, created_at: "2026-10-29T11:00:00Z", conclusion: "failure" }),
    ]);
    expect(r.ok).toBe(false);
    expect(r.run?.id).toBe(2);
  });

  it("falha antiga e verde mais recente do mesmo SHA: libera", () => {
    const r = decide([
      run({ id: 1, created_at: "2026-10-29T10:00:00Z", conclusion: "failure" }),
      run({ id: 2, created_at: "2026-10-29T11:00:00Z" }),
    ]);
    expect(r.ok).toBe(true);
    expect(r.run?.id).toBe(2);
  });

  it("consulta incompleta (mais execuções que as devolvidas): bloqueia", () => {
    const r = decidirDeploy({
      resposta: resposta([run()], 150),
      sha: SHA,
      ref: "refs/heads/main",
      evento: "workflow_dispatch",
      repo: REPO,
    });
    expect(r.ok).toBe(false);
  });

  it("resposta em formato inesperado: bloqueia", () => {
    const r = decidirDeploy({
      resposta: { message: "Not Found" },
      sha: SHA,
      ref: "refs/heads/main",
      evento: "workflow_dispatch",
      repo: REPO,
    });
    expect(r.ok).toBe(false);
  });
});

describe("decidirDeploy — disparo do deploy", () => {
  it("deploy disparado de outra branch: bloqueia mesmo com CI verde", () => {
    expect(decide([run()], { ref: "refs/heads/feat/x" }).ok).toBe(false);
  });

  it("deploy disparado de tag: bloqueia", () => {
    expect(decide([run()], { ref: "refs/tags/v1" }).ok).toBe(false);
  });

  it("deploy por evento que não é manual: bloqueia", () => {
    expect(decide([run()], { evento: "push" }).ok).toBe(false);
  });

  it("SHA inválido: bloqueia", () => {
    expect(decide([run({ head_sha: "abc" })], { sha: "abc" }).ok).toBe(false);
  });
});

describe("scripts/ci-verde.mjs (linha de comando)", () => {
  const dir = mkdtempSync(join(tmpdir(), "ci-verde-"));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  function cli(runs: Run[]) {
    const arquivo = join(dir, "runs.json");
    const saida = join(dir, "github_output");
    writeFileSync(arquivo, JSON.stringify(resposta(runs)));
    writeFileSync(saida, "");
    const r = spawnSync(
      process.execPath,
      [join(__dirname, "ci-verde.mjs"), arquivo],
      {
        encoding: "utf8",
        // Herda o ambiente e sobrescreve tudo que o verificador lê.
        env: {
          ...process.env,
          GITHUB_SHA: SHA,
          GITHUB_REF: "refs/heads/main",
          GITHUB_EVENT_NAME: "workflow_dispatch",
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

  it("sai com 0 e grava run_id quando o CI aprovou o SHA", () => {
    const r = cli([run({ id: 42 })]);
    expect(r.status).toBe(0);
    expect(r.out).toContain("run_id=42");
  });

  it("sai com 1 e explica quando bloqueia", () => {
    const r = cli([run({ conclusion: "failure" })]);
    expect(r.status).toBe(1);
    expect(r.err).toMatch(/Deploy bloqueado/);
  });
});
