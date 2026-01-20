/**
 * Utilitários para variáveis de ambiente
 */

/**
 * Retorna o nome do arquivo de ambiente correto baseado no contexto
 * @returns ".env" para Docker/produção, ".env.local" para desenvolvimento
 */
export function getEnvFileName(): string {
  // Em Docker ou produção, usar .env
  if (process.env.DOCKER === "true" || process.env.NODE_ENV === "production") {
    return ".env";
  }
  // Em desenvolvimento, usar .env.local
  return ".env.local";
}

/**
 * Retorna uma mensagem genérica sobre onde configurar variáveis de ambiente
 */
export function getEnvConfigMessage(): string {
  const envFile = getEnvFileName();
  return `Configure as variáveis no arquivo ${envFile}`;
}
