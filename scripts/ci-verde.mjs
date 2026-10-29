#!/usr/bin/env node
/**
 * Portão do deploy (.github/workflows/main.yml, job `ci-verde`): só libera a
 * publicação se o CI (`ci.yml`) aprovou EXATAMENTE o commit que vai virar
 * imagem. Fail-closed: qualquer dúvida bloqueia.
 *
 * Aceita somente uma execução que seja, ao mesmo tempo:
 *   - do workflow `.github/workflows/ci.yml` deste repositório (não de fork);
 *   - disparada por `push` na `main` (execução manual do CI não conta);
 *   - para o mesmo SHA do deploy;
 *   - a mais recente desse SHA, concluída com `success`.
 * O deploy em si precisa ter sido disparado manualmente na `main`.
 *
 * Uso: node scripts/ci-verde.mjs <runs.json>
 *   runs.json: resposta de GET /repos/{repo}/actions/workflows/ci.yml/runs
 *   ambiente:  GITHUB_SHA, GITHUB_REF, GITHUB_EVENT_NAME, GITHUB_REPOSITORY
 *              (GITHUB_OUTPUT opcional: grava run_id e run_url)
 */
import { appendFileSync, readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

export const CI_WORKFLOW_PATH = ".github/workflows/ci.yml";
const REF_MAIN = "refs/heads/main";

function bloqueia(motivo) {
  return { ok: false, motivo };
}

/**
 * @param {{ resposta: unknown, sha: string, ref: string, evento: string, repo: string }} entrada
 * @returns {{ ok: boolean, motivo: string, run?: { id: number, url: string } }}
 */
export function decidirDeploy({ resposta, sha, ref, evento, repo }) {
  if (evento !== "workflow_dispatch") {
    return bloqueia(`deploy só por disparo manual (evento atual: ${evento})`);
  }
  if (ref !== REF_MAIN) {
    return bloqueia(`deploy só da main (ref atual: ${ref})`);
  }
  if (!/^[0-9a-f]{40}$/.test(sha ?? "")) {
    return bloqueia(`SHA inválido: ${sha}`);
  }
  if (!repo) return bloqueia("repositório não informado");

  const runs = resposta?.workflow_runs;
  if (!Array.isArray(runs) || typeof resposta?.total_count !== "number") {
    return bloqueia("resposta da API do GitHub em formato inesperado");
  }
  // Mais execuções do que as devolvidas: a mais recente pode ter ficado de fora.
  if (resposta.total_count > runs.length) {
    return bloqueia(
      `consulta incompleta (${runs.length} de ${resposta.total_count} execuções)`,
    );
  }

  const candidatas = runs.filter(
    (r) =>
      (r?.path === CI_WORKFLOW_PATH ||
        String(r?.path ?? "").startsWith(`${CI_WORKFLOW_PATH}@`)) &&
      r?.event === "push" &&
      r?.head_branch === "main" &&
      r?.head_sha === sha &&
      r?.repository?.full_name === repo &&
      r?.head_repository?.full_name === repo,
  );
  if (candidatas.length === 0) {
    return bloqueia(
      `nenhuma execução do CI por push na main para ${sha} (ausente, manual ou de outro commit)`,
    );
  }

  // A mais recente decide: um verde antigo não vale se houve execução depois.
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
        `CI de ${sha} ainda não terminou (status: ${recente.status}); dispare o deploy quando ficar verde`,
      ),
      run,
    };
  }
  if (recente.conclusion !== "success") {
    return {
      ...bloqueia(`CI de ${sha} terminou como "${recente.conclusion}"`),
      run,
    };
  }
  return { ok: true, motivo: `CI aprovado para ${sha}`, run };
}

function main() {
  const arquivo = process.argv[2];
  if (!arquivo) {
    console.error("Uso: node scripts/ci-verde.mjs <runs.json>");
    process.exit(2);
  }
  let resposta;
  try {
    resposta = JSON.parse(readFileSync(arquivo, "utf8"));
  } catch (erro) {
    console.error(`Não foi possível ler ${arquivo}: ${erro.message}`);
    process.exit(1);
  }
  const resultado = decidirDeploy({
    resposta,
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
