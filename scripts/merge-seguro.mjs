#!/usr/bin/env node
/**
 * Decisão do `make merge PR=N` (Feature-040): o PR só é mesclado se o CI da
 * branch aprovou EXATAMENTE o commit que vai entrar. O GitHub Free não permite
 * proteção de branch; esta é a trava de merge. Fail-closed: qualquer dúvida
 * recusa e explica o que fazer.
 *
 * Recusa quando:
 *   - o PR não está aberto, está em rascunho, não aponta para a main ou vem de
 *     fork;
 *   - a branch está atrás da main (o commit de merge teria árvore diferente da
 *     testada; o portão do deploy recusaria);
 *   - o CI mais recente do commit de cabeça (por push) não está `success`
 *     (mesma régua do deploy: `ciVerdeDaBranch`, de scripts/ci-verde.mjs).
 *
 * Uso: node scripts/merge-seguro.mjs --pr <numero>  (consulta o GitHub via gh)
 *      node scripts/merge-seguro.mjs <pacote.json>   (decide sobre um pacote pronto)
 *   pacote.json (o que --pr monta, scripts/gh-coleta.mjs):
 *     { repo, pr: { number, state, isDraft, baseRefName, isCrossRepository,
 *                   headRefOid }, behindBy, runs: { total_count, workflow_runs } }
 * Saída: código 0 libera (e imprime o SHA a conferir no merge); 1 recusa.
 */
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { ciVerdeDaBranch } from "./ci-verde.mjs";
import { coletarPacoteMerge, repositorioAtual } from "./gh-coleta.mjs";

const SHA_RE = /^[0-9a-f]{40}$/;

function recusa(motivo, extra = {}) {
  return { ok: false, motivo, ...extra };
}

/**
 * @param {{ repo: string, pr: Record<string, unknown>, behindBy: unknown, runs: unknown }} entrada
 * @returns {{ ok: boolean, motivo: string, headSha?: string, run?: { id: number, url: string } }}
 */
export function decidirMerge({ repo, pr, behindBy, runs }) {
  const rotulo = `PR #${pr?.number ?? "?"}`;
  if (!repo) return recusa("repositório não informado");
  if (!pr || typeof pr !== "object") return recusa("dados do PR ausentes");
  if (pr.state !== "OPEN") {
    return recusa(`${rotulo} não está aberto (estado: ${pr.state})`);
  }
  if (pr.isDraft === true) {
    return recusa(`${rotulo} está em rascunho: marque como pronto antes`);
  }
  if (pr.baseRefName !== "main") {
    return recusa(`${rotulo} não aponta para a main (base: ${pr.baseRefName})`);
  }
  if (pr.isCrossRepository !== false) {
    return recusa(
      `${rotulo} vem de outro repositório (fork): não é mesclado aqui`,
    );
  }
  if (!SHA_RE.test(String(pr.headRefOid ?? ""))) {
    return recusa(`${rotulo}: commit de cabeça inválido`);
  }
  if (typeof behindBy !== "number" || !Number.isInteger(behindBy)) {
    return recusa(`${rotulo}: não foi possível comparar a branch com a main`);
  }
  if (behindBy > 0) {
    return recusa(
      `${rotulo} está ${behindBy} commit(s) atrás da main: atualize a branch com a main, envie e espere o CI de novo`,
    );
  }
  const ci = ciVerdeDaBranch(runs, {
    headSha: pr.headRefOid,
    repo,
    alvo: `${rotulo} (${pr.headRefOid})`,
  });
  if (!ci.ok) return recusa(ci.motivo, { run: ci.run });
  return {
    ok: true,
    motivo: `${rotulo}: CI verde no commit ${pr.headRefOid} e branch em dia com a main`,
    headSha: pr.headRefOid,
    run: ci.run,
  };
}

function main() {
  const arquivo = process.argv[2];
  if (!arquivo) {
    console.error(
      "Uso: node scripts/merge-seguro.mjs --pr <numero> | <pacote.json>",
    );
    process.exit(2);
  }
  let pacote;
  try {
    if (arquivo === "--pr") {
      const numero = process.argv[3] ?? "";
      if (!/^[0-9]+$/.test(numero)) {
        console.error("Informe o número do PR: --pr <numero>");
        process.exit(2);
      }
      pacote = coletarPacoteMerge({ repo: repositorioAtual(), numero });
    } else {
      pacote = JSON.parse(readFileSync(arquivo, "utf8"));
    }
  } catch (erro) {
    console.error(`Não foi possível obter os dados do GitHub: ${erro.message}`);
    process.exit(1);
  }
  const r = decidirMerge(pacote);
  if (r.run) console.error(`Execução do CI considerada: ${r.run.url}`);
  if (!r.ok) {
    console.error(`Merge recusado: ${r.motivo}`);
    process.exit(1);
  }
  console.error(r.motivo);
  console.log(r.headSha);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) main();
