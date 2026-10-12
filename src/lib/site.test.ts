import { describe, expect, it } from "vitest";
import { EMPRESA, organizacaoSchema } from "./site";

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
