/**
 * Teste real da API Bolten — SOMENTE LEITURA. Roteiro e registro dos
 * resultados em docs/architecture/bolten.md ("Teste real").
 *
 * Lê `BOLTEN_API_KEY` do ambiente — nunca por argumento (argumento fica no
 * histórico do shell) — e nunca a imprime. Só faz GET: o adapter não tem
 * método de escrita. Também não grava no banco: o log vai para o console, e
 * não para o logger técnico (que gravaria `TechnicalLogEvent` no banco do
 * `.env`).
 *
 * Uso, com a chave num arquivo local só dela (`.env*` é gitignorado):
 *   npx tsx --env-file=.env.bolten.local scripts/bolten-smoke.ts projetos
 *   npx tsx --env-file=.env.bolten.local scripts/bolten-smoke.ts modulos <project_id>
 *   npx tsx --env-file=.env.bolten.local scripts/bolten-smoke.ts schema-contatos <component_id>
 *   npx tsx --env-file=.env.bolten.local scripts/bolten-smoke.ts schema-oportunidades <component_id>
 */

import { pathToFileURL } from "url";
import {
  BoltenClient,
  BoltenError,
  type BoltenEntitySchema,
  type BoltenLogger,
} from "@backend/lib/integracoes/bolten";

const USAGE =
  "Uso: scripts/bolten-smoke.ts projetos | modulos <project_id> | schema-contatos <component_id> | schema-oportunidades <component_id>";

/** Só avisos e falhas; o resultado já sai na tela. Metadata é segura (ids mascarados, códigos). */
const consoleLogger: BoltenLogger = async (level, input) => {
  if (level === "INFO") return;
  console.error(
    `[${level}] ${input.action ?? ""} ${JSON.stringify(input.metadata ?? {})}`,
  );
};

function printSchema(schema: BoltenEntitySchema): void {
  console.log(`Atributos: ${schema.attributes.length}`);
  for (const a of schema.attributes) {
    const values = a.availableValues
      ? ` | valores aceitos (${a.availableValues.length}): ${a.availableValues.join(", ")}`
      : "";
    console.log(
      `- ${a.name} | tipo=${a.contentType} | ${a.visibility}` +
        `${a.mask ? " | com máscara" : ""}${a.exampleValue ? " | com exemplo" : ""}${values}`,
    );
  }
}

export async function main(argv = process.argv.slice(2)): Promise<void> {
  const [command, id] = argv;
  const client = new BoltenClient({ logger: consoleLogger });
  if (!client.isConfigured()) {
    throw new Error("BOLTEN_API_KEY não configurada no ambiente.");
  }

  if (command === "projetos") {
    const page = await client.listProjects();
    console.log(
      `Projetos: ${page.items.length} (total informado: ${page.pagination.total})`,
    );
    if (page.truncated) {
      console.log(
        "AVISO: lista truncada — a doc não declara paginação nesta rota.",
      );
    }
    for (const p of page.items) console.log(`- ${p.id}  ${p.name}`);
    return;
  }
  if (command === "modulos" && id) {
    const page = await client.listProjectComponents(id);
    console.log(
      `Módulos: ${page.items.length} (total informado: ${page.pagination.total})`,
    );
    if (page.truncated) {
      console.log(
        "AVISO: lista truncada — a doc não declara paginação nesta rota.",
      );
    }
    for (const c of page.items) {
      const discarded = c.discardedAt ? ` | removido em ${c.discardedAt}` : "";
      console.log(`- ${c.id}  categoria=${c.category}  ${c.name}${discarded}`);
    }
    return;
  }
  if (command === "schema-contatos" && id) {
    printSchema(await client.getContactsSchema(id));
    return;
  }
  if (command === "schema-oportunidades" && id) {
    printSchema(await client.getOpportunitiesSchema(id));
    return;
  }
  throw new Error(USAGE);
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  main().catch((err) => {
    if (err instanceof BoltenError) {
      const wait =
        err.retryAfterSeconds != null
          ? `; esperar ${err.retryAfterSeconds}s`
          : "";
      console.error(
        `✗ ${err.code}${err.httpStatus ? ` (HTTP ${err.httpStatus})` : ""}: ${err.message}` +
          ` — repetível: ${err.retryable ? "sim" : "não"}${wait}` +
          `${err.boltenErrorCode ? `; código Bolten: ${err.boltenErrorCode}` : ""}`,
      );
    } else {
      console.error(`✗ ${err instanceof Error ? err.message : String(err)}`);
    }
    process.exit(1);
  });
}
