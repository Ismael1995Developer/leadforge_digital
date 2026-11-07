import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { FLOW } from "./leadforge-flow";
import { FAQ_PLATAFORMA, PLATAFORMA } from "./plataforma";

/**
 * Os dois produtos têm nomes diferentes: "LeadForge Flow" é o SaaS de CRM e
 * gestão comercial (`/leadforge-flow`); a oferta de `/crm-whatsapp-ia` se chama
 * "CRM com WhatsApp e IA — LeadForge Digital". Esta trava impede que o nome do
 * SaaS volte a rotular a oferta antiga (e que as duas pareçam a mesma assinatura).
 */
const RAIZ = join(__dirname, "..", "..", "..");
const strip = (code: string) =>
  code.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");

describe("nomes comerciais das duas ofertas", () => {
  it("a oferta antiga tem nome próprio, distinto do SaaS", () => {
    expect(PLATAFORMA.nome).toBe("CRM com WhatsApp e IA");
    expect(PLATAFORMA.nomeCompleto).toBe(
      "CRM com WhatsApp e IA — LeadForge Digital",
    );
    expect(PLATAFORMA.nome).not.toBe(FLOW.nome);
  });

  it("o FAQ da oferta antiga não usa o nome do SaaS", () => {
    for (const item of FAQ_PLATAFORMA) {
      expect(`${item.question} ${item.answer}`).not.toMatch(/LeadForge Flow/);
    }
  });

  it("componentes da oferta antiga só citam o LeadForge Flow na nota que o separa", () => {
    const pasta = join(RAIZ, "WebSite", "src", "components", "plataforma");
    const citam = readdirSync(pasta)
      .filter((nome) => /\.tsx?$/.test(nome) && !/\.test\./.test(nome))
      .filter((nome) =>
        /LeadForge Flow/.test(strip(readFileSync(join(pasta, nome), "utf8"))),
      );
    expect(citam).toEqual(["NotaOfertaFlow.tsx"]);
  });

  it("a página /crm-whatsapp-ia não rotula a oferta como LeadForge Flow e liga a nota", () => {
    const fonte = readFileSync(
      join(RAIZ, "Front_End", "src", "app", "crm-whatsapp-ia", "page.tsx"),
      "utf8",
    );
    expect(strip(fonte)).not.toMatch(/LeadForge Flow/);
    expect(fonte).toMatch(/<CrmWhatsappIaBody notaFlow \/>/);
    // preço e condição não são desta página: continuam vindo dos pacotes
    expect(fonte).toMatch(/Teste 7 dias grátis/);
  });
});
