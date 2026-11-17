#!/usr/bin/env node
/**
 * Portão do deploy (.github/workflows/main.yml, job `ci-verde`): só libera a
 * publicação se o código que está na main passou no CI (`ci.yml`). Fail-closed:
 * qualquer dúvida bloqueia. Regra da Feature-040 (o CI roda no push da branch,
 * não na main).
 *
 * Duas rotas liberam; basta uma:
 *
 *  A. Rota do PR (a normal). O SHA da main é o commit de merge (ou o rebase /
 *     squash) de um PR **mesclado na main, do próprio repositório** (nunca de
 *     fork), e:
 *       - a ÁRVORE do commit de cabeça do PR é igual à do commit da main (o
 *         merge não trouxe nada que o CI não tenha visto);
 *       - a execução mais recente do `ci.yml` para esse commit de cabeça, por
 *         `push` (fora da main), terminou com `success`.
 *
 *  B. Rota manual (hotfix, merge fora do `make merge`, árvore diferente). Uma
 *     execução do `ci.yml` disparada à mão (`workflow_dispatch`) na própria main
 *     para o MESMO SHA, a mais recente, com `success`.
 *
 * O deploy em si precisa ter sido disparado na main, por push ou manualmente.
 *
 * Uso: node scripts/ci-verde.mjs --coletar   (consulta a API do GitHub via gh)
 *      node scripts/ci-verde.mjs <pacote.json> (decide sobre um pacote pronto)
 *   pacote.json (o que --coletar monta, scripts/gh-coleta.mjs):
 *     { arvoreMain: string,
 *       manual: { total_count, workflow_runs },        // ci.yml, dispatch, SHA da main
 *       pulls: [{ number, baseRef, mergeCommitSha, headSha, headRepo,
 *                 treeHead, runs: { total_count, workflow_runs } }] }
 *   ambiente: GITHUB_SHA, GITHUB_REF, GITHUB_EVENT_NAME, GITHUB_REPOSITORY
 *             (GITHUB_OUTPUT opcional: grava run_id e run_url)
 */
import { appendFileSync, readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { coletarPacoteDeploy } from "./gh-coleta.mjs";

export const CI_WORKFLOW_PATH = ".github/workflows/ci.yml";
const REF_MAIN = "refs/heads/main";
const SHA_RE = /^[0-9a-f]{40}$/;

function bloqueia(motivo) {
  return { ok: false, motivo };
}

function eCiDoRepositorio(r, repo) {
  return (
    (r?.path === CI_WORKFLOW_PATH ||
      String(r?.path ?? "").startsWith(`${CI_WORKFLOW_PATH}@`)) &&
    r?.repository?.full_name === repo &&
    r?.head_repository?.full_name === repo
  );
}

/**
 * Decide pela execução mais recente entre as candidatas (um verde antigo não
 * vale se houve execução depois).
 * @returns {{ ok: boolean, motivo: string, run?: { id: number, url: string } }}
 */
function decidirPelaMaisRecente(candidatas, resposta, descricao, alvo) {
  if (!Array.isArray(resposta?.workflow_runs)) {
    return bloqueia("resposta da API do GitHub em formato inesperado");
  }
  // Mais execuções do que as devolvidas: a mais recente pode ter ficado de fora.
  if (
    typeof resposta.total_count !== "number" ||
    resposta.total_count > resposta.workflow_runs.length
  ) {
    return bloqueia(
      `consulta incompleta (${resposta.workflow_runs.length} de ${resposta.total_count} execuções)`,
    );
  }
  if (candidatas.length === 0) {
    return bloqueia(`nenhuma execução do CI ${descricao} para ${alvo}`);
  }
  const recente = [...candidatas].sort(
    (a, b) =>
      Date.parse(b.created_at) - Date.parse(a.created_at) ||
      (b.run_number ?? 0) - (a.run_number ?? 0) ||
      (b.id ?? 0) - (a.id ?? 0),
  )[0];
  const run = { id: recente.id, url: recente.html_url };
  if (recente.status !== "completed") {
    return {
      ...bloqueia(
        `CI de ${alvo} ainda não terminou (status: ${recente.status})`,
      ),
      run,
    };
  }
  if (recente.conclusion !== "success") {
    return {
      ...bloqueia(`CI de ${alvo} terminou como "${recente.conclusion}"`),
      run,
    };
  }
  return { ok: true, motivo: `CI aprovado para ${alvo}`, run };
}

/** Rota A: um PR mesclado cujo commit de cabeça passou no CI com a mesma árvore. */
function rotaDoPr(pr, { sha, repo, arvoreMain }) {
  const rotulo = `PR #${pr?.number ?? "?"}`;
  if (pr?.baseRef !== "main") {
    return bloqueia(`${rotulo} não foi mesclado na main`);
  }
  if (pr?.mergeCommitSha !== sha) {
    return bloqueia(`${rotulo} não gerou o commit ${sha} da main`);
  }
  if (pr?.headRepo !== repo) {
    return bloqueia(`${rotulo} vem de outro repositório (fork): não vale`);
  }
  if (!SHA_RE.test(pr?.headSha ?? "")) {
    return bloqueia(`${rotulo}: commit de cabeça inválido`);
  }
  if (!SHA_RE.test(pr?.treeHead ?? "") || !SHA_RE.test(arvoreMain ?? "")) {
    return bloqueia(`${rotulo}: não foi possível comparar as árvores`);
  }
  if (pr.treeHead !== arvoreMain) {
    return bloqueia(
      `${rotulo}: a árvore da main (${arvoreMain}) difere da testada no PR (${pr.treeHead}); atualize a branch e passe o CI de novo, ou dispare o CI manualmente na main`,
    );
  }
  return ciVerdeDaBranch(pr.runs, {
    headSha: pr.headSha,
    repo,
    alvo: `${rotulo} (${pr.headSha})`,
  });
}

/**
 * O CI mais recente por push, fora da main, do commit de cabeça de uma branch
 * está verde? Usado pelo portão do deploy e pelo `make merge`
 * (scripts/merge-seguro.mjs): a mesma régua nos dois lugares.
 * @param {{ total_count?: number, workflow_runs?: unknown[] }} resposta
 * @returns {{ ok: boolean, motivo: string, run?: { id: number, url: string } }}
 */
export function ciVerdeDaBranch(resposta, { headSha, repo, alvo }) {
  const candidatas = (resposta?.workflow_runs ?? []).filter(
    (r) =>
      eCiDoRepositorio(r, repo) &&
      r?.event === "push" &&
      r?.head_branch !== "main" &&
      r?.head_sha === headSha,
  );
  return decidirPelaMaisRecente(
    candidatas,
    resposta,
    "por push na branch",
    alvo ?? headSha,
  );
}

/** Rota B: CI disparado à mão na própria main para o mesmo SHA. */
function rotaManual({ sha, repo, manual }) {
  const candidatas = (manual?.workflow_runs ?? []).filter(
    (r) =>
      eCiDoRepositorio(r, repo) &&
      r?.event === "workflow_dispatch" &&
      r?.head_branch === "main" &&
      r?.head_sha === sha,
  );
  return decidirPelaMaisRecente(candidatas, manual, "manual na main", sha);
}

/**
 * @param {{ pacote: { arvoreMain?: string, manual?: unknown, pulls?: unknown[] },
 *           sha: string, ref: string, evento: string, repo: string }} entrada
 * @returns {{ ok: boolean, motivo: string, run?: { id: number, url: string } }}
 */
export function decidirDeploy({ pacote, sha, ref, evento, repo }) {
  if (evento !== "push" && evento !== "workflow_dispatch") {
    return bloqueia(
      `deploy só por push na main ou disparo manual (evento atual: ${evento})`,
    );
  }
  if (ref !== REF_MAIN) {
    return bloqueia(`deploy só da main (ref atual: ${ref})`);
  }
  if (!SHA_RE.test(sha ?? "")) {
    return bloqueia(`SHA inválido: ${sha}`);
  }
  if (!repo) return bloqueia("repositório não informado");
  if (!pacote || typeof pacote !== "object") {
    return bloqueia("dados do CI em formato inesperado");
  }

  const motivos = [];
  let runConsiderado;
  const pulls = Array.isArray(pacote.pulls) ? pacote.pulls : [];
  for (const pr of pulls) {
    const r = rotaDoPr(pr, { sha, repo, arvoreMain: pacote.arvoreMain });
    if (r.ok) return r;
    motivos.push(r.motivo);
    runConsiderado = r.run ?? runConsiderado;
  }
  const manual = rotaManual({ sha, repo, manual: pacote.manual });
  if (manual.ok) return manual;
  if (pulls.length === 0) motivos.push(`nenhum PR mesclado gerou ${sha}`);
  motivos.push(`rota manual: ${manual.motivo}`);
  return {
    ...bloqueia(motivos.join("; ")),
    run: manual.run ?? runConsiderado,
  };
}

function main() {
  const arquivo = process.argv[2];
  if (!arquivo) {
    console.error("Uso: node scripts/ci-verde.mjs --coletar | <pacote.json>");
    process.exit(2);
  }
  let pacote;
  try {
    pacote =
      arquivo === "--coletar"
        ? coletarPacoteDeploy({
            repo: process.env.GITHUB_REPOSITORY ?? "",
            sha: process.env.GITHUB_SHA ?? "",
          })
        : JSON.parse(readFileSync(arquivo, "utf8"));
  } catch (erro) {
    console.error(`Não foi possível obter os dados do CI: ${erro.message}`);
    process.exit(1);
  }
  const resultado = decidirDeploy({
    pacote,
    sha: process.env.GITHUB_SHA ?? "",
    ref: process.env.GITHUB_REF ?? "",
    evento: process.env.GITHUB_EVENT_NAME ?? "",
    repo: process.env.GITHUB_REPOSITORY ?? "",
  });
  if (resultado.run) {
    console.log(`Execução do CI considerada: ${resultado.run.url}`);
    if (process.env.GITHUB_OUTPUT) {
      appendFileSync(
        process.env.GITHUB_OUTPUT,
        `run_id=${resultado.run.id}\nrun_url=${resultado.run.url}\n`,
      );
    }
  }
  if (!resultado.ok) {
    console.error(`Deploy bloqueado: ${resultado.motivo}`);
    process.exit(1);
  }
  console.log(resultado.motivo);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) main();
