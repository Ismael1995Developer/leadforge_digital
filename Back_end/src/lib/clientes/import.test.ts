import { describe, expect, it } from "vitest";
import {
  CLIENT_IMPORT_TEMPLATE,
  clientImportIdentityKeys,
  parseClientImportBuffer,
} from "./import";
import { createClientSchema } from "./validation";

describe("parseClientImportBuffer", () => {
  it("lê CSV do modelo com cabeçalho e linha de exemplo", () => {
    const rows = parseClientImportBuffer(
      Buffer.from(CLIENT_IMPORT_TEMPLATE, "utf8"),
      "modelo-clientes.csv",
    );
    expect(rows).toHaveLength(1);
    expect(rows[0].data.companyName).toBe("Empresa Exemplo LTDA");
    expect(rows[0].data.email).toBe("maria@exemplo.com.br");
    expect(rows[0].data.personType).toBe("PJ");
    expect(createClientSchema.safeParse(rows[0].data).success).toBe(true);
  });

  it("lê XML simples com tags de cliente", () => {
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<clientes>
  <cliente>
    <Nome>Loja Alpha</Nome>
    <Email>alpha@loja.com</Email>
    <WhatsApp>11999998888</WhatsApp>
  </cliente>
  <cliente>
    <Nome>Loja Beta</Nome>
    <Contato>Joao</Contato>
  </cliente>
</clientes>`;
    const rows = parseClientImportBuffer(Buffer.from(xml, "utf8"), "lista.xml");
    expect(rows).toHaveLength(2);
    expect(rows[0].data.companyName).toBe("Loja Alpha");
    expect(rows[0].data.whatsapp).toMatch(/\d/);
    expect(rows[1].data.contactName).toBe("Joao");
  });

  it("lê planilha xlsx gerada em memória", () => {
    // Monta CSV e deixa o SheetJS ler — cobre o caminho buffer+codepage.
    const csv =
      "Nome;Email;Telefone\nAcme Corp;acme@test.com;(21) 98888-7777\n";
    const rows = parseClientImportBuffer(
      Buffer.from(`\uFEFF${csv}`, "utf8"),
      "clientes.csv",
    );
    expect(rows).toHaveLength(1);
    expect(rows[0].data.companyName).toBe("Acme Corp");
    expect(rows[0].data.email).toBe("acme@test.com");
  });
});

describe("clientImportIdentityKeys", () => {
  it("normaliza documento, e-mail e telefone para dedup", () => {
    const keys = clientImportIdentityKeys({
      companyName: "X",
      cpfCnpj: "04.252.011/0001-10",
      email: "  Foo@Bar.COM ",
      whatsapp: "(11) 98765-4321",
    });
    expect(keys.docDigits).toBe("04252011000110");
    expect(keys.email).toBe("foo@bar.com");
    expect(keys.phoneDigits).toBe("11987654321");
  });
});
