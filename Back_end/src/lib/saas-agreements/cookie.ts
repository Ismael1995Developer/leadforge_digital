/**
 * Cookie `lf_convenio` (Feature-078): guarda SÓ o código do convênio, definido
 * pelo servidor em `/testar?convenio=` e lido na tela do teste e no cadastro.
 * Não é segredo nem concede nada: o servidor revalida na concessão. Puro.
 */

export const AGREEMENT_COOKIE = "lf_convenio";
const MAX_AGE = 7 * 24 * 60 * 60;

/** `maxAge` 0 apaga (a pessoa removeu o convênio). */
export function agreementCookieOptions(secure: boolean, clear = false) {
  return {
    httpOnly: true,
    sameSite: "lax" as const,
    secure,
    path: "/",
    maxAge: clear ? 0 : MAX_AGE,
  };
}
