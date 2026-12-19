import { handlers } from "@/auth";
import { withSocialAuthContext } from "@/auth.social";

export const runtime = "nodejs";

/**
 * Feature-076.4: o contexto deixa o callback do login social ler o cookie de
 * vínculo do navegador e gravar o cookie do ticket (o `signIn` do Auth.js não
 * recebe a requisição nem a resposta). Sem login social, nada muda.
 */
export const GET = withSocialAuthContext(handlers.GET);
export const POST = withSocialAuthContext(handlers.POST);
