/**
 * Proteção fail-closed contra teste de integração rodando destrutivo (INSERT
 * de dedup, `deleteMany` de cleanup, `TRUNCATE`) num banco que NÃO é de
 * teste — nunca depender de uma constraint (FK, unique) barrar o dano por
 * acidente. Foi exatamente assim que quase aconteceu: um teste de
 * integração da Prospecção usou um CNPJ "conhecido" (o CNPJ de teste
 * público da Serasa, já usado em vários testes unitários deste repo), a
 * dedup por CPF/CNPJ casou com uma cliente REAL já cadastrada no banco de
 * dev, e o `afterEach` do teste quase apagou o registro dela — só não
 * apagou porque uma FK de `Contract` bloqueou o `DELETE`. Essa proteção
 * teria barrado o problema num nível bem antes: nem deixaria o processo de
 * teste começar contra um banco sem nome reconhecido como seguro.
 *
 * Convenção de nomes de banco JÁ EXISTENTE neste repo (não inventada aqui —
 * ver `docker/docker-compose.yml`, `docker-compose.dev.yml`,
 * `.github/workflows/ci.yml`):
 *   - produção:        "leadforge"       (nome NU, sem sufixo)
 *   - dev local:        "leadforge_dev"
 *   - CI:                "leadforge_ci"
 *   - teste dedicado:   "leadforge_test"  (preferido — ver TEST_DATABASE_URL
 *                        em vitest.setup.ts; banco vazio, schema aplicado
 *                        via `prisma migrate deploy`, sem cópia de dado real)
 *
 * Qualquer nome de banco SEM um sufixo reconhecido — isso inclui o nome de
 * produção, que é justamente "leadforge" sem sufixo nenhum — aborta
 * imediatamente. Checagem de string, não heurística de conteúdo (nunca
 * "parece nome de empresa de teste" ou coisa do tipo — isso seria frágil).
 */

const ALLOWED_SUFFIXES = ["_test", "_dev", "_ci"] as const;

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
 * banco de teste/dev/CI. Chamar ANTES de qualquer query — nunca depois.
 */
export function assertSafeTestDatabaseUrl(url: string | undefined): void {
  if (!url || !url.trim()) {
    throw new UnsafeTestDatabaseError(
      "DATABASE_URL/TEST_DATABASE_URL ausente — testes de integração não podem rodar sem saber, de forma explícita, contra qual banco.",
    );
  }

  const dbName = extractDatabaseName(url);
  const isSafe = ALLOWED_SUFFIXES.some((suffix) => dbName.endsWith(suffix));
  if (!isSafe) {
    throw new UnsafeTestDatabaseError(
      `ABORTADO: banco "${dbName}" não tem um sufixo reconhecido como seguro pra teste (${ALLOWED_SUFFIXES.join(
        "/",
      )}). Isso quase sempre significa que DATABASE_URL está apontando pra produção ou pra um banco não identificado — testes de integração NUNCA rodam nesse caso. ` +
        `Configure TEST_DATABASE_URL (preferido, ex.: .../leadforge_test) ou DATABASE_URL pro banco de dev/teste correto. URL vista: ${maskDatabaseUrl(url)}.`,
    );
  }
}
