import { describe, expect, it } from "vitest";
import {
  EMPRESA,
  SUFIXO_MARCA_TITULO,
  TITULO_MAX,
  organizacaoSchema,
  tituloDaPagina,
} from "./site";

describe("tituloDaPagina — a marca entra só quando cabe", () => {
  const cabe = "x".repeat(TITULO_MAX - SUFIXO_MARCA_TITULO.length);

  it("nome curto: o template do layout acrescenta a marca", () => {
    expect(tituloDaPagina("Contato e orçamento")).toBe("Contato e orçamento");
    expect(tituloDaPagina(cabe)).toBe(cabe);
    expect(`${cabe}${SUFIXO_MARCA_TITULO}`).toHaveLength(TITULO_MAX);
  });

  it("nome que estouraria os 60 com a marca sai sozinho", () => {
    const longo = `${cabe}x`;
    expect(tituloDaPagina(longo)).toEqual({ absolute: longo });
  });

  it("o sufixo contado é o da marca da empresa", () => {
    expect(SUFIXO_MARCA_TITULO).toBe(` | ${EMPRESA.nome}`);
  });
});

describe("schema da organização (layout raiz, presente na home)", () => {
  it("é LocalBusiness como tipo único — array não era reconhecido", () => {
    expect(organizacaoSchema["@type"]).toBe("LocalBusiness");
  });

  it("traz os dados que sustentam um LocalBusiness", () => {
    expect(organizacaoSchema).toMatchObject({
      name: EMPRESA.nome,
      telephone: EMPRESA.telefone,
      address: {
        "@type": "PostalAddress",
        streetAddress: EMPRESA.endereco.rua,
        addressLocality: EMPRESA.endereco.cidade,
        postalCode: EMPRESA.endereco.cep,
      },
      geo: { "@type": "GeoCoordinates" },
    });
    expect(organizacaoSchema.openingHoursSpecification.length).toBeGreaterThan(
      0,
    );
  });
});
