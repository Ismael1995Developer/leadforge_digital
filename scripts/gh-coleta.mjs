/**
 * Coleta, pela API do GitHub (`gh api`), os dados que os portões da Feature-040
 * precisam: o deploy (scripts/ci-verde.mjs) e o `make merge`
 * (scripts/merge-seguro.mjs). Só leitura. Em Node para rodar igual no runner e
 * no Windows (sem `jq`). A API é injetada (`api`) para os testes não tocarem a
 * rede.
 */
import { spawnSync } from "node:child_process";

const SHA_RE = /^[0-9a-f]{40}$/;

/** GET na API do GitHub via `gh`. Lança em qualquer erro (o portão falha fechado). */
export function ghApi(caminho, params = {}) {
  const args = ["api", "-X", "GET", caminho];
  for (const [chave, valor] of Object.entries(params)) {
    args.push("-f", `${chave}=${valor}`);
  }
  const r = spawnSync("gh", args, {
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });
  if (r.error) throw new Error(`gh api ${caminho}: ${r.error.message}`);
  if (r.status !== 0) {
    throw new Error(`gh api ${caminho} falhou: ${(r.stderr ?? "").trim()}`);
  }
  return JSON.parse(r.stdout);
}

/** Execuções do ci.yml filtradas no servidor (atalho; o verificador confere tudo de novo). */
function execucoesDoCi(repo, filtros, api) {
  return api(`repos/${repo}/actions/workflows/ci.yml/runs`, {
    ...filtros,
    per_page: "100",
  });
}

/**
 * Pacote do portão do deploy para o commit `sha` da main.
 * @returns {{ arvoreMain: string, manual: unknown, pulls: unknown[] }}
 */
export function coletarPacoteDeploy({ repo, sha }, api = ghApi) {
  const arvoreMain = api(`repos/${repo}/git/commits/${sha}`).tree?.sha ?? null;

  // Rota B: CI disparado à mão na main para este SHA.
  const manual = execucoesDoCi(
    repo,
    { head_sha: sha, event: "workflow_dispatch", branch: "main" },
    api,
  );

  // Rota A: PRs mesclados que geraram este commit, cada um com a árvore e as
  // execuções por push do seu commit de cabeça.
  const associados = api(`repos/${repo}/commits/${sha}/pulls`, {
    per_page: "100",
  });
  const pulls = (Array.isArray(associados) ? associados : [])
    .filter((p) => p?.merged_at)
    .map((p) => {
      const headSha = p.head?.sha ?? null;
      const base = {
        number: p.number,
        baseRef: p.base?.ref ?? null,
        mergeCommitSha: p.merge_commit_sha ?? null,
        headSha,
        headRepo: p.head?.repo?.full_name ?? null,
      };
      // Commit de cabeça inválido nunca consulta nada: o verificador bloqueia.
      if (!SHA_RE.test(headSha ?? "")) {
        return { ...base, treeHead: null, runs: null };
      }
      return {
        ...base,
        treeHead: api(`repos/${repo}/git/commits/${headSha}`).tree?.sha ?? null,
        runs: execucoesDoCi(repo, { head_sha: headSha, event: "push" }, api),
      };
    });

  return { arvoreMain, manual, pulls };
}

/**
 * Pacote do `make merge` para o PR `numero`.
 * `lerPr(numero)` devolve o JSON de `gh pr view` (injetado nos testes).
 * @returns {{ repo: string, pr: unknown, behindBy: number|null, runs: unknown }}
 */
export function coletarPacoteMerge(
  { repo, numero },
  api = ghApi,
  lerPr = lerPrComGh,
) {
  const pr = lerPr(numero);
  const headSha = pr?.headRefOid ?? "";
  if (!SHA_RE.test(headSha)) return { repo, pr, behindBy: null, runs: null };
  // Quantos commits a branch está atrás da main (0 = em dia).
  const behindBy = api(`repos/${repo}/compare/main...${headSha}`).behind_by;
  const runs = execucoesDoCi(repo, { head_sha: headSha, event: "push" }, api);
  return { repo, pr, behindBy, runs };
}

/** `gh pr view` com os campos que a decisão do merge usa. */
export function lerPrComGh(numero) {
  const r = spawnSync(
    "gh",
    [
      "pr",
      "view",
      String(numero),
      "--json",
      "number,state,isDraft,baseRefName,isCrossRepository,headRefOid",
    ],
    { encoding: "utf8" },
  );
  if (r.error) throw new Error(`gh pr view: ${r.error.message}`);
  if (r.status !== 0) {
    throw new Error(`gh pr view ${numero} falhou: ${(r.stderr ?? "").trim()}`);
  }
  return JSON.parse(r.stdout);
}

/** Nome `dono/repo` do repositório atual (variável do Actions ou `gh repo view`). */
export function repositorioAtual() {
  if (process.env.GITHUB_REPOSITORY) return process.env.GITHUB_REPOSITORY;
  const r = spawnSync(
    "gh",
    ["repo", "view", "--json", "nameWithOwner", "--jq", ".nameWithOwner"],
    { encoding: "utf8" },
  );
  if (r.status !== 0) {
    throw new Error(`gh repo view falhou: ${(r.stderr ?? "").trim()}`);
  }
  return r.stdout.trim();
}
