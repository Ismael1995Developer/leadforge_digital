/**
 * Convergência do Bolten (5B.1) — ferramenta do OPERADOR.
 *
 *   npx tsx scripts/provedores-bolten.ts <copia|paridade|shadow> \
 *     --tenant=leadforge --space=marketing --confirm-database=<nome> \
 *     [--apply] [--out=<arquivo.json FORA do repositório>]
 *
 *  - `copia`: BoltenProjectAction → ProviderOperation. DRY-RUN por padrão
 *    (nada gravado); `--apply` grava. Idempotente: rodar de novo não duplica.
 *    A tabela antiga nunca é alterada.
 *  - `paridade`: somente leitura — o que falta copiar, o que diverge,
 *    operações nascidas no framework e dias OFF da legada × união.
 *  - `shadow`: somente leitura — decisão da legada × decisão do framework
 *    para cada cliente do ciclo (MATCH / KNOWN_KEEP_OFF / UNEXPLAINED).
 *    UNEXPLAINED > 0 bloqueia o cutover.
 *
 * `--confirm-database` precisa bater com o banco da conexão (evita rodar no
 * ambiente errado). A saída traz só ids internos e contagens; `--out` aceita
 * apenas caminho fora do projeto.
 */

import { writeFileSync } from "fs";
import { pathToFileURL } from "url";
import { prisma } from "@backend/lib/prisma";
import {
  buildBoltenParityReport,
  copyBoltenActions,
} from "@backend/lib/provedores/bolten-copia";
import { buildBoltenShadowReport } from "@backend/lib/provedores/bolten-shadow";
import { assertOutsideRepository } from "./dry-run-cobranca-horas";

function arg(name: string): string | undefined {
  const hit = process.argv.find((a) => a.startsWith(`--${name}=`));
  return hit?.slice(name.length + 3);
}

async function main() {
  const command = process.argv[2];
  if (!["copia", "paridade", "shadow"].includes(command ?? "")) {
    throw new Error(
      "Use: copia | paridade | shadow (ver o cabeçalho do script).",
    );
  }
  const out = arg("out");
  if (out) assertOutsideRepository(out);
  const tenantId = arg("tenant");
  const space = arg("space");
  if (!tenantId || !space) throw new Error("Informe --tenant e --space.");
  const [{ current_database: database }] = await prisma.$queryRaw<
    Array<{ current_database: string }>
  >`SELECT current_database()`;
  if (arg("confirm-database") !== database) {
    throw new Error(
      `--confirm-database=${arg("confirm-database") ?? "(ausente)"} não bate com o banco conectado (${database}). Nada foi lido.`,
    );
  }
  const scope = { tenantId, space };

  let report: unknown;
  if (command === "copia") {
    const apply = process.argv.includes("--apply");
    const copy = await copyBoltenActions({ ...scope, dryRun: !apply });
    report = copy;
    console.log(
      `${apply ? "CÓPIA GRAVADA" : "DRY-RUN (nada gravado)"} | ${database} ${tenantId}/${space} | clientes=${copy.clients} legadas=${copy.legacy} criadas=${copy.created} atualizadas=${copy.updated} iguais=${copy.unchanged} conflitos=${copy.conflicts.length}`,
    );
    for (const c of copy.conflicts) {
      console.log(
        `  conflito ${c.reason}: cliente ${c.clientId} sequence ${c.sequence}`,
      );
    }
  } else if (command === "paridade") {
    const parity = await buildBoltenParityReport(scope);
    report = parity;
    console.log(
      `Paridade | legadas=${parity.legacy} cópias=${parity.copies} faltando=${parity.missing.length} divergentes=${parity.mismatched.length} nativas=${parity.native.length} pendentes legada/genérica=${parity.pending.legacy}/${parity.pending.framework} dias OFF divergentes=${parity.offPeriodsDivergent.length}`,
    );
  } else {
    const shadow = await buildBoltenShadowReport(scope);
    report = shadow;
    console.log(
      `Shadow | clientes=${shadow.clients} iguais=${shadow.match} conhecidas=${shadow.knownKeepOff} SEM EXPLICAÇÃO=${shadow.unexplained} cópia atrasada=${shadow.copyLag}`,
    );
    for (const item of shadow.items) {
      console.log(
        `  ${item.classification}${item.copyLag ? " (cópia atrasada)" : ""}: cliente ${item.clientId} ${item.lifecycle ?? "fora do ciclo"} legada=${item.legacy.create ?? "-"}/${item.legacy.cancel ?? "-"} framework=${item.framework.create ?? "-"}/${item.framework.cancel ?? "-"}`,
      );
    }
  }
  if (out) {
    writeFileSync(out, JSON.stringify(report, null, 2), "utf8");
    console.log(`Relatório completo: ${out}`);
  }
}

const isMain =
  process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  main()
    .catch((err) => {
      console.error(err instanceof Error ? err.message : err);
      process.exitCode = 1;
    })
    .finally(() => prisma.$disconnect());
}
