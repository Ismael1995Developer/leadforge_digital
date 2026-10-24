/**
 * Anexos órfãos no volume de uploads.
 *
 * Um arquivo fica órfão quando está no disco e nenhuma linha de
 * `TicketAttachment` aponta para ele. Acontece quando a transação de abertura
 * cai depois de o arquivo ser gravado (o `catch` de `createTicket` limpa, mas
 * um processo morto no meio não roda `catch` nenhum) e, historicamente, por
 * qualquer caminho que tenha gravado sem persistir.
 *
 * Três proteções, e o motivo de cada uma:
 *
 * 1. **Período de tolerância.** Arquivo recente pode estar sendo gravado
 *    AGORA, com a transação ainda aberta — a linha do banco só existe depois
 *    do commit. Apagar por não achar referência seria apagar o anexo de um
 *    ticket que está nascendo. O padrão é 24h; abaixo de 1h o script recusa.
 * 2. **Dry-run é o padrão.** `--apply` é explícito e ainda exige
 *    `--confirm-database`, como os outros scripts deste repositório.
 * 3. **Só o diretório de tickets.** O volume guarda documentos de projeto e
 *    arquivos de espaço, que têm outras tabelas. Varrer tudo arriscaria
 *    apagar arquivo de um módulo cuja referência este script nem consulta.
 *
 * Uso:
 *   npx tsx scripts/limpar-anexos-orfaos.ts                  # relatório
 *   npx tsx scripts/limpar-anexos-orfaos.ts --apply --confirm-database=leadforge_test
 */

import { promises as fs } from "fs";
import path from "path";
import { pathToFileURL } from "url";
import { prisma } from "@backend/lib/prisma";
import { uploadRoot } from "@backend/lib/uploads/storage";

/** Subdiretório do volume que este script pode varrer. */
const TICKETS_SUBDIR = "tickets";

/** Tolerância padrão: 24h. Arquivo mais novo que isso nunca é tocado. */
export const DEFAULT_GRACE_HOURS = 24;

/** Piso da tolerância. Abaixo disso o risco de pegar upload em andamento
 *  deixa de ser teórico, então o script recusa em vez de obedecer. */
export const MIN_GRACE_HOURS = 1;

export interface OrfaosRelatorio {
  /** Arquivos encontrados no volume, sob `tickets/`. */
  noVolume: number;
  /** Caminhos referenciados por alguma linha de `TicketAttachment`. */
  referenciados: number;
  /** Sem referência E fora da tolerância — candidatos a remoção. */
  orfaos: { filePath: string; ageHours: number; size: number }[];
  /** Sem referência, mas ainda dentro da tolerância — protegidos. */
  recentesProtegidos: number;
}

/** Lista recursivamente os arquivos sob um diretório, em caminho relativo. */
async function listarArquivos(raiz: string, relativo = ""): Promise<string[]> {
  const dir = path.join(raiz, relativo);
  let entradas;
  try {
    entradas = await fs.readdir(dir, { withFileTypes: true });
  } catch {
    // Diretório inexistente = nenhum anexo ainda. Não é erro.
    return [];
  }
  const saida: string[] = [];
  for (const e of entradas) {
    const rel = path.posix.join(relativo, e.name);
    if (e.isDirectory()) {
      saida.push(...(await listarArquivos(raiz, rel)));
    } else if (e.isFile()) {
      saida.push(rel);
    }
  }
  return saida;
}

/**
 * Levanta o estado. NUNCA apaga.
 *
 * `graceHours` abaixo do piso lança: silenciar um valor perigoso seria pior
 * que recusar.
 */
export async function levantarOrfaos(
  graceHours = DEFAULT_GRACE_HOURS,
  agora: Date = new Date(),
): Promise<OrfaosRelatorio> {
  if (graceHours < MIN_GRACE_HOURS) {
    throw new Error(
      `Tolerância de ${graceHours}h é baixa demais: um upload em andamento ainda não tem linha no banco. Mínimo ${MIN_GRACE_HOURS}h.`,
    );
  }

  const raiz = uploadRoot();
  const arquivos = await listarArquivos(raiz, TICKETS_SUBDIR);

  const referenciados = new Set(
    (
      await prisma.ticketAttachment.findMany({ select: { filePath: true } })
    ).map((a) => a.filePath),
  );

  const relatorio: OrfaosRelatorio = {
    noVolume: arquivos.length,
    referenciados: referenciados.size,
    orfaos: [],
    recentesProtegidos: 0,
  };

  for (const rel of arquivos) {
    if (referenciados.has(rel)) continue;
    const stat = await fs.stat(path.join(raiz, rel));
    const ageHours = (agora.getTime() - stat.mtimeMs) / 3_600_000;
    if (ageHours < graceHours) {
      relatorio.recentesProtegidos++;
      continue;
    }
    relatorio.orfaos.push({ filePath: rel, ageHours, size: stat.size });
  }
  return relatorio;
}

/**
 * Apaga os órfãos de um relatório JÁ levantado.
 *
 * Recebe o relatório em vez de levantá-lo de novo: entre um levantamento e
 * outro um ticket pode nascer, e apagar com base numa leitura diferente da
 * que foi revisada é como o script deixaria de ser auditável.
 */
export async function removerOrfaos(
  relatorio: OrfaosRelatorio,
): Promise<number> {
  const raiz = uploadRoot();
  // Confere DE NOVO, arquivo a arquivo, imediatamente antes de apagar: a
  // janela entre levantar e remover é pequena, mas não é zero.
  const referenciados = new Set(
    (
      await prisma.ticketAttachment.findMany({ select: { filePath: true } })
    ).map((a) => a.filePath),
  );

  let removidos = 0;
  for (const o of relatorio.orfaos) {
    if (referenciados.has(o.filePath)) continue; // nasceu no meio: preserva
    await fs.unlink(path.join(raiz, o.filePath)).catch(() => {});
    removidos++;
  }
  return removidos;
}

function bancoAtual(): string | null {
  const url = process.env.DATABASE_URL;
  if (!url) return null;
  try {
    return new URL(url).pathname.replace(/^\//, "") || null;
  } catch {
    return null;
  }
}

async function main() {
  const args = process.argv.slice(2);
  const apply = args.includes("--apply");
  const graceArg = args
    .find((a) => a.startsWith("--grace-hours="))
    ?.slice("--grace-hours=".length);
  const grace = graceArg ? Number(graceArg) : DEFAULT_GRACE_HOURS;
  const alvo = bancoAtual();

  console.log(
    `[orfaos] modo=${apply ? "apply" : "dry-run"} banco=${alvo ?? "<desconhecido>"} tolerancia=${grace}h`,
  );

  const r = await levantarOrfaos(grace);
  console.log(`[orfaos] arquivos no volume (tickets/): ${r.noVolume}`);
  console.log(`[orfaos] referenciados no banco: ${r.referenciados}`);
  console.log(
    `[orfaos] recentes protegidos pela tolerância: ${r.recentesProtegidos}`,
  );
  console.log(`[orfaos] ÓRFÃOS: ${r.orfaos.length}`);
  for (const o of r.orfaos) {
    console.log(
      `   ${o.filePath}  ${o.size}B  ${Math.floor(o.ageHours)}h sem referência`,
    );
  }

  if (!apply) {
    console.log("[orfaos] dry-run: nada foi apagado.");
    return;
  }

  const confirmado = args
    .find((a) => a.startsWith("--confirm-database="))
    ?.slice("--confirm-database=".length)
    .trim();
  if (!confirmado || !alvo || confirmado !== alvo) {
    console.error(
      `[orfaos] ABORTADO: --apply exige --confirm-database=${alvo ?? "<nome-do-banco>"}.`,
    );
    process.exitCode = 1;
    return;
  }

  const removidos = await removerOrfaos(r);
  console.log(`[orfaos] removidos: ${removidos}`);
}

const isMainModule =
  process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMainModule) {
  main()
    .catch((e) => {
      console.error(e);
      process.exitCode = 1;
    })
    .finally(() => prisma.$disconnect());
}
