/**
 * E-mail "Você já tem conta na LeadForge" (Feature-033.C2).
 *
 * O cadastro público responde igual para e-mail novo, pendente e já verificado
 * (sem enumeração). Quem já tem conta verificada não recebe código nenhum; para
 * não ficar esperando, recebe ESTE e-mail no endereço dono da conta, com o link
 * para entrar e, no caso do LegisPro, para adicioná-lo à organização existente.
 * Nunca lança: falha vira `false`.
 */
import { sendEmail } from "@backend/lib/email/sender";
import { authorizedEmailOrigin } from "@backend/lib/public-origin";
import { signupBrand } from "./products";

export interface ExistingAccountLinks {
  login: string;
  addProduct: string | null;
}

export function existingAccountLinks(
  base: string,
  productKey: string,
): ExistingAccountLinks {
  const addProduct =
    productKey === "erp_juridico"
      ? `${base}/conta/plano?produto=erp_juridico`
      : null;
  const next = addProduct
    ? `?next=${encodeURIComponent("/conta/plano?produto=erp_juridico")}`
    : "";
  return { login: `${base}/login${next}`, addProduct };
}

export function existingAccountSubject(productKey: string): string {
  return productKey === "erp_juridico"
    ? "Você já tem conta na LeadForge — adicione o LegisPro"
    : "Você já tem conta na LeadForge";
}

export function existingAccountText(
  links: ExistingAccountLinks,
  productKey: string,
): string {
  const brand = signupBrand(productKey);
  return [
    "Você já tem conta na LeadForge.",
    "",
    "Alguém (provavelmente você) tentou criar uma conta com este e-mail, mas ele já está cadastrado. Nada foi alterado.",
    "",
    "Para entrar:",
    links.login,
    ...(links.addProduct
      ? [
          "",
          `Para adicionar o ${brand} à sua organização atual, entre e abra:`,
          links.addProduct,
        ]
      : []),
    "",
    "Se foi você e esqueceu a senha, use “Esqueci minha senha” na tela de entrada. Se não foi você, ignore esta mensagem.",
  ].join("\n");
}

export function existingAccountHtml(
  links: ExistingAccountLinks,
  productKey: string,
): string {
  const brand = signupBrand(productKey);
  const add = links.addProduct
    ? `<p>Para adicionar o ${brand} à sua organização atual, entre e abra: <a href="${links.addProduct}">${links.addProduct}</a></p>`
    : "";
  return `<p><strong>Você já tem conta na LeadForge.</strong></p><p>Alguém (provavelmente você) tentou criar uma conta com este e-mail, mas ele já está cadastrado. Nada foi alterado.</p><p><a href="${links.login}">Entrar na minha conta</a></p>${add}<p>Se foi você e esqueceu a senha, use “Esqueci minha senha” na tela de entrada. Se não foi você, ignore esta mensagem.</p>`;
}

export async function sendExistingAccountEmail(
  to: string,
  productKey: string,
): Promise<boolean> {
  try {
    const base = authorizedEmailOrigin();
    if (!base) return false;
    const links = existingAccountLinks(base, productKey);
    const result = await sendEmail({
      to,
      subject: existingAccountSubject(productKey),
      html: existingAccountHtml(links, productKey),
      text: existingAccountText(links, productKey),
      senderProfile: "NO_REPLY",
    });
    return Boolean((result as { success?: boolean }).success ?? true);
  } catch {
    return false;
  }
}
