/**
 * Importe ANTES de qualquer módulo que abra o Prisma: limita o pool a 3
 * conexões, como o runner do CI. Teste de concorrência que passa com o pool
 * folgado da máquina local pode estourar lá (3 transações presas esperando uma
 * quarta). Efeito colateral no import, de propósito: vale só para o arquivo
 * de teste que o importa.
 */
for (const chave of ["DATABASE_URL", "TEST_DATABASE_URL"] as const) {
  const url = process.env[chave];
  if (url && !url.includes("connection_limit")) {
    process.env[chave] =
      `${url}${url.includes("?") ? "&" : "?"}connection_limit=3`;
  }
}
