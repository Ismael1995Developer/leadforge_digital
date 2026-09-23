import { describe, it, expect } from "vitest";
import { createClientSchema, updateClientSchema } from "./validation";

const validAddress = {
  zipCode: "95000-000",
  streetName: "Rua das Flores",
  streetNumber: "100",
  neighborhood: "Centro",
  city: "Caxias do Sul",
  state: "RS",
};

const validPF = {
  personType: "PF" as const,
  cpfCnpj: "123.456.789-09",
  whatsapp: "(54) 99999-9999",
  ...validAddress,
};
const validPJ = {
  personType: "PJ" as const,
  cpfCnpj: "11.222.333/0001-81",
  whatsapp: "(54) 99999-9999",
  ...validAddress,
};

describe("createClientSchema", () => {
  it("aceita um cliente mínimo com documento/whatsapp/endereço válidos", () => {
    const r = createClientSchema.safeParse({
      companyName: "Salão da Ana",
      ...validPF,
    });
    expect(r.success).toBe(true);
  });

  it("exige companyName com ao menos 2 caracteres", () => {
    const r = createClientSchema.safeParse({ companyName: "A", ...validPF });
    expect(r.success).toBe(false);
  });

  it("rejeita e-mail inválido", () => {
    const r = createClientSchema.safeParse({
      companyName: "Pet Shop X",
      email: "não-é-email",
      ...validPF,
    });
    expect(r.success).toBe(false);
  });

  it("normaliza strings vazias para undefined (campos opcionais)", () => {
    const r = createClientSchema.safeParse({
      companyName: "Clínica Y",
      contactName: "",
      email: "",
      notes: "   ",
      ...validPJ,
    });
    expect(r.success).toBe(true);
    if (r.success) {
      expect(r.data.contactName).toBeUndefined();
      expect(r.data.email).toBeUndefined();
      expect(r.data.notes).toBeUndefined();
    }
  });

  it("aceita status válido e rejeita inválido", () => {
    expect(
      createClientSchema.safeParse({
        companyName: "Negócio",
        status: "ACTIVE",
        ...validPF,
      }).success,
    ).toBe(true);
    expect(
      createClientSchema.safeParse({
        companyName: "Negócio",
        status: "XPTO",
        ...validPF,
      }).success,
    ).toBe(false);
  });

  it("valida o formato da data de início", () => {
    expect(
      createClientSchema.safeParse({
        companyName: "Negócio",
        startDate: "2026-06-22",
        ...validPF,
      }).success,
    ).toBe(true);
    expect(
      createClientSchema.safeParse({
        companyName: "Negócio",
        startDate: "22/06/2026",
        ...validPF,
      }).success,
    ).toBe(false);
  });

  it("rejeita CNPJ com dígito verificador inválido (o bug real do 'G e M')", () => {
    const r = createClientSchema.safeParse({
      companyName: "G e M",
      personType: "PJ",
      cpfCnpj: "20.031.385/0001-25",
      whatsapp: "(54) 99999-9999",
      ...validAddress,
    });
    expect(r.success).toBe(false);
    if (!r.success) {
      expect(r.error.issues[0].path).toEqual(["cpfCnpj"]);
    }
  });

  it("aceita CPF/CNPJ válidos", () => {
    expect(
      createClientSchema.safeParse({ companyName: "PF válido", ...validPF })
        .success,
    ).toBe(true);
    expect(
      createClientSchema.safeParse({ companyName: "PJ válido", ...validPJ })
        .success,
    ).toBe(true);
  });

  it("rejeita whatsapp com quantidade de dígitos inválida (formato continua validado, mesmo opcional)", () => {
    const r = createClientSchema.safeParse({
      companyName: "Celular ruim",
      ...validPF,
      whatsapp: "123",
    });
    expect(r.success).toBe(false);
  });

  it("aceita whatsapp fixo (10 dígitos) ou celular (11 dígitos)", () => {
    expect(
      createClientSchema.safeParse({
        companyName: "Fixo",
        ...validPF,
        whatsapp: "(54) 3222-1111",
      }).success,
    ).toBe(true);
    expect(
      createClientSchema.safeParse({
        companyName: "Celular",
        ...validPF,
        whatsapp: "(54) 99999-9999",
      }).success,
    ).toBe(true);
  });

  /**
   * Auditoria de obrigatoriedades (2026-09-23) — `docs/...` não existe pra
   * este achado, a fonte é o próprio cabeçalho de `validation.ts`.
   * `whatsapp`, `personType`/`cpfCnpj` e o endereço inteiro deixaram de ser
   * obrigatórios pra CRIAR um cadastro: um lead pode nascer só com o nome.
   * A obrigatoriedade de verdade é cobrada depois, por
   * `qualification.ts` (proposta) e `assertClientDataReadyForContract`
   * (contrato) — cobertos em seus próprios arquivos de teste, intocados
   * por esta auditoria.
   */
  describe("cadastro parcial — só companyName é obrigatório", () => {
    it("aceita um cadastro só com o nome (nenhum outro campo)", () => {
      const r = createClientSchema.safeParse({ companyName: "Lead novo" });
      expect(r.success).toBe(true);
      if (r.success) {
        expect(r.data.whatsapp).toBeUndefined();
        expect(r.data.personType).toBeUndefined();
        expect(r.data.cpfCnpj).toBeUndefined();
        expect(r.data.zipCode).toBeUndefined();
      }
    });

    it("aceita sem personType/cpfCnpj", () => {
      const r = createClientSchema.safeParse({
        companyName: "Sem doc",
        whatsapp: "(54) 99999-9999",
        ...validAddress,
      });
      expect(r.success).toBe(true);
    });

    it("aceita sem whatsapp", () => {
      const r = createClientSchema.safeParse({
        companyName: "Sem celular",
        personType: "PF",
        cpfCnpj: "123.456.789-09",
        ...validAddress,
      });
      expect(r.success).toBe(true);
    });

    it("aceita sem endereço nenhum (falta cada campo, um de cada vez, e todos juntos)", () => {
      const base = {
        companyName: "Endereço incompleto",
        personType: "PF" as const,
        cpfCnpj: "123.456.789-09",
        whatsapp: "(54) 99999-9999",
      };
      for (const key of [
        "zipCode",
        "streetName",
        "streetNumber",
        "neighborhood",
        "city",
        "state",
      ] as const) {
        const addr = { ...validAddress };
        delete (addr as Record<string, unknown>)[key];
        const r = createClientSchema.safeParse({ ...base, ...addr });
        expect(r.success, `deveria aceitar sem "${key}"`).toBe(true);
      }
      // Todos de uma vez — endereço inteiro ausente.
      expect(createClientSchema.safeParse(base).success).toBe(true);
    });

    it("aceita companyName + email, sem whatsapp/documento/endereço (contato comercial inicial por e-mail)", () => {
      const r = createClientSchema.safeParse({
        companyName: "Contato só por e-mail",
        email: "contato@negocio.com",
      });
      expect(r.success).toBe(true);
    });

    it("cadastro parcial em fase LEAD não precisa de status explícito", () => {
      const r = createClientSchema.safeParse({ companyName: "Lead cru" });
      expect(r.success).toBe(true);
      // `status` fica undefined no schema (o repositório/Prisma aplica o
      // default LEAD) — este teste só prova que a ausência não é rejeitada.
    });
  });

  /**
   * Mesmo com os campos opcionais, o FORMATO continua validado sempre que
   * um valor É informado — "cadastro parcial" nunca é "cadastro com dado
   * errado".
   */
  describe("formato continua validado quando o campo É informado", () => {
    it("CEP curto demais é rejeitado, mesmo opcional", () => {
      const r = createClientSchema.safeParse({
        companyName: "CEP ruim",
        zipCode: "123",
      });
      expect(r.success).toBe(false);
    });

    it("UF com mais/menos de 2 letras é rejeitada, mesmo opcional", () => {
      expect(
        createClientSchema.safeParse({
          companyName: "UF ruim",
          state: "RSS",
        }).success,
      ).toBe(false);
      expect(
        createClientSchema.safeParse({ companyName: "UF ruim", state: "R" })
          .success,
      ).toBe(false);
    });

    it("CPF/CNPJ informado sem dígito verificador válido é rejeitado, mesmo opcional", () => {
      const r = createClientSchema.safeParse({
        companyName: "Doc ruim",
        personType: "PF",
        cpfCnpj: "111.111.111-11",
      });
      expect(r.success).toBe(false);
    });

    it("personType informado sozinho (sem cpfCnpj) é rejeitado — par continua exigido quando um dos dois aparece", () => {
      const r = createClientSchema.safeParse({
        companyName: "Só o tipo",
        personType: "PJ",
      });
      expect(r.success).toBe(false);
    });

    it("cpfCnpj válido informado sozinho (sem personType) é aceito — o documento já basta pra confirmar o formato", () => {
      const r = createClientSchema.safeParse({
        companyName: "Só o documento",
        cpfCnpj: "123.456.789-09", // CPF válido
      });
      expect(r.success).toBe(true);
    });
  });
});

describe("updateClientSchema", () => {
  it("permite atualização parcial sem tocar no documento", () => {
    const r = updateClientSchema.safeParse({ status: "PAUSED" });
    expect(r.success).toBe(true);
  });

  it("valida o documento quando ele É tocado no PATCH", () => {
    const r = updateClientSchema.safeParse({
      notes: "atualizando",
      personType: "PJ",
      cpfCnpj: "20.031.385/0001-25",
    });
    expect(r.success).toBe(false);
  });

  it("permite limpar o cadastro para um PATCH vazio de endereço/documento (nenhum campo tocado)", () => {
    const r = updateClientSchema.safeParse({ companyName: "Renomeado" });
    expect(r.success).toBe(true);
  });
});
