/**
 * Proteção fail-closed contra teste de integração rodando destrutivo (INSERT
 * de dedup, `deleteMany` de cleanup, `TRUNCATE`) num banco que NÃO é de
 * teste — nunca depender de uma constraint (FK, unique) barrar o dano por
 * acidente. Foi exatamente assim que quase aconteceu: um teste de
 * integração da Prospecção usou um CNPJ "conhecido" (o CNPJ de teste
 * público da Serasa, já usado em vários testes unitários deste repo), a
 * dedup por CPF/CNPJ casou com uma cliente REAL já cadastrada no banco de
 * DEV, e o `afterEach` do teste quase apagou o registro dela — só não
 * apagou porque uma FK de `Contract` bloqueou o `DELETE`.
 *
 * **`leadforge_dev` NÃO é descartável** — esse mesmo incidente provou que
 * ele guarda dado real/importante (clientes de verdade usados neste
 * ambiente de desenvolvimento). Por isso `_dev` NÃO está na allowlist:
 * um sufixo "é banco de desenvolvimento" não é o mesmo que "é seguro
 * apagar o que uma suíte de teste criar nele por engano".
 *
 * Convenção de nomes de banco deste repo (ver `Back_end/infra/docker/docker-compose.yml`,
 * `docker-compose.dev.yml`, `.github/workflows/ci.yml`):
 *   - produção:         "leadforge"       (nome NU, sem sufixo) — BLOQUEADO
 *   - dev local:         "leadforge_dev"  — tem dado real — BLOQUEADO
 *   - staging (se vier a existir): "leadforge_staging" — BLOQUEADO
 *   - CI:                 "leadforge_ci"    — PERMITIDO
 *   - teste dedicado:    "leadforge_test"  — PERMITIDO (preferido, via
 *                         TEST_DATABASE_URL em vitest.setup.ts; banco vazio,
 *                         schema aplicado via `prisma migrate deploy`, sem
 *                         cópia de dado real)
 *
 * Só os sufixos abaixo passam. Qualquer outro nome — isso inclui produção
 * E dev, os dois têm dado real — aborta imediatamente. Checagem de string,
 * não heurística de conteúdo (nunca "parece nome de empresa de teste" ou
 * coisa do tipo — isso seria frágil).
 */

const ALLOWED_SUFFIXES = ["_test", "_ci"] as const;

export class UnsafeTestDatabaseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "UnsafeTestDatabaseError";
  }
}

/** Nunca inclui usuário/senha no retorno — só protocolo/host/porta/nome do
 *  banco, seguro pra aparecer em mensagem de erro/log. */
export function maskDatabaseUrl(url: string): string {
  try {
    const u = new URL(url);
    return `${u.protocol}//${u.hostname}:${u.port || "5432"}${u.pathname}`;
  } catch {
    return "<DATABASE_URL malformada>";
  }
}

function extractDatabaseName(url: string): string {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new UnsafeTestDatabaseError(
      `DATABASE_URL malformada — não é uma connection string válida (${maskDatabaseUrl(url)}).`,
    );
  }
  const name = parsed.pathname.replace(/^\//, "");
  if (!name) {
    throw new UnsafeTestDatabaseError(
      `DATABASE_URL sem nome de banco no path (${maskDatabaseUrl(url)}).`,
    );
  }
  return name;
}

/**
 * Lança `UnsafeTestDatabaseError` se `url` não apontar claramente pra um
 * banco de teste dedicado (`_test`/`_ci`) — NUNCA dev, staging ou produção.
 * Chamar ANTES de qualquer query — nunca depois.
 */
export function assertSafeTestDatabaseUrl(url: string | undefined): void {
  if (!url || !url.trim()) {
    throw new UnsafeTestDatabaseError(
      "TEST_DATABASE_URL ausente — testes de integração não podem rodar sem saber, de forma explícita, contra qual banco.",
    );
  }

  const dbName = extractDatabaseName(url);
  const isSafe = ALLOWED_SUFFIXES.some((suffix) => dbName.endsWith(suffix));
  if (!isSafe) {
    throw new UnsafeTestDatabaseError(
      `ABORTADO: banco "${dbName}" não tem um sufixo reconhecido como seguro pra teste (${ALLOWED_SUFFIXES.join(
        "/",
      )}). Isso inclui bloquear produção ("leadforge"), dev ("leadforge_dev") e staging — nenhum dos dois é descartável, mesmo sendo um ambiente "não-produção". ` +
        `Configure TEST_DATABASE_URL apontando pro banco de teste dedicado (ex.: .../leadforge_test). URL vista: ${maskDatabaseUrl(url)}.`,
    );
  }
}

/**
 * URL impossível de conectar, usada quando `TEST_DATABASE_URL` está ausente.
 *
 * Porta 1 no loopback recusa a conexão na hora (sem DNS, sem espera), e o
 * nome do banco é a própria instrução — a mensagem de erro do Prisma diz o
 * que fazer em vez de parecer um problema de infraestrutura.
 */
export const BLOCKED_DATABASE_URL =
  "postgresql://bloqueado:bloqueado@127.0.0.1:1/DEFINA_TEST_DATABASE_URL";

/**
 * Decide qual `DATABASE_URL` os testes podem usar — a única porta de entrada
 * do banco numa execução de teste.
 *
 * Havendo `TEST_DATABASE_URL`, ela é validada contra a allowlist e devolvida.
 * NÃO havendo, devolve `BLOCKED_DATABASE_URL`: nenhum teste alcança banco
 * nenhum.
 *
 * O desenho anterior apenas AVISAVA e deixava `DATABASE_URL` (do `.env`,
 * = `leadforge_dev`) valer para as suítes de integração que não chamam o gate
 * estrito. Era uma dívida técnica assumida em comentário, e ela cobrou: o
 * banco de desenvolvimento acumulou tenants de teste órfãos e milhares de
 * linhas gravadas pelo script de repair rodando fora do lugar. Conveniência
 * de fallback é exatamente o que este módulo existe para recusar, então ela
 * sai — inclusive para as suítes antigas.
 *
 * Teste unitário não é afetado: quem nunca abre conexão nunca vê a URL. Quem
 * abre falha na primeira query, imediatamente, em vez de gravar no lugar
 * errado silenciosamente.
 */
export function resolveTestDatabaseUrl(testDatabaseUrl: string | undefined): {
  url: string;
  blocked: boolean;
} {
  if (!testDatabaseUrl || !testDatabaseUrl.trim()) {
    return { url: BLOCKED_DATABASE_URL, blocked: true };
  }
  assertSafeTestDatabaseUrl(testDatabaseUrl);
  return { url: testDatabaseUrl, blocked: false };
}

/**
 * O arquivo é uma suíte de integração (toca banco de verdade)?
 *
 * Convenção do repo: `*.integration.test.ts`. Usado pelo `vitest.setup.ts`
 * para abortar ANTES de qualquer operação quando não há banco seguro — em vez
 * de deixar a suíte descobrir isso na primeira query.
 *
 * Aceita separador de caminho dos dois mundos: no Windows o `testPath` vem
 * com `\`, e um match ancorado só em `/` deixaria a proteção passar batido
 * justamente onde ela foi escrita.
 */
export function isIntegrationTestPath(testPath: string): boolean {
  const normalizado = testPath.replace(/\\/g, "/");
  return /\.integration\.test\.[cm]?[jt]sx?$/.test(normalizado);
}

/**
 * Gate ESTRITO pra suítes de integração destrutivas (INSERT/UPDATE/DELETE
 * real) — chamado no topo dos arquivos que o exigem.
 *
 * Complementa (não substitui) `resolveTestDatabaseUrl`, que o
 * `vitest.setup.ts` aplica a TODA execução. O setup global bloqueia o acesso
 * ao banco; este gate falha ANTES disso, com uma mensagem que explica o que
 * configurar, e serve para quem rode o arquivo sozinho sem passar pelo setup.
 *
 * Só aceita `TEST_DATABASE_URL` — NUNCA cai pra `DATABASE_URL` nem lê
 * `.env` (isso seria exatamente o fallback conveniente que criou o
 * incidente real deste módulo). Ausente ou inválida = lança ANTES de
 * qualquer query, e escreve o valor validado em `process.env.DATABASE_URL`
 * (é o que o Prisma Client realmente lê) só depois de passar na validação.
 */
export function requireTestDatabaseUrl(): string {
  const url = process.env.TEST_DATABASE_URL;
  if (!url || !url.trim()) {
    throw new UnsafeTestDatabaseError(
      "ABORTADO: esta é uma suíte de integração destrutiva e exige TEST_DATABASE_URL explicitamente configurada (ex.: .../leadforge_test) — nunca cai pra DATABASE_URL nem pra .env, mesmo que estejam configuradas. Isso é proposital: um fallback 'conveniente' foi exatamente o que quase apagou um cliente real neste projeto.",
    );
  }
  assertSafeTestDatabaseUrl(url);
  process.env.DATABASE_URL = url;
  return url;
}
