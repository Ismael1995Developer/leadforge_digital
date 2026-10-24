import { describe, expect, it } from "vitest";
import { clientLinkEventTitle, suggestTicketClientId } from "./client-link";

describe("suggestTicketClientId", () => {
  it("o vínculo que já existe vence a sugestão", () => {
    expect(suggestTicketClientId("c-atual", ["c-1"])).toBe("c-atual");
    expect(suggestTicketClientId("c-atual", ["c-1", "c-2"])).toBe("c-atual");
  });

  it("sem vínculo e um único Client ativo: pré-seleciona ele", () => {
    expect(suggestTicketClientId(null, ["c-1"])).toBe("c-1");
  });

  it("dois ou mais ativos é ambíguo: não escolhe o primeiro", () => {
    expect(suggestTicketClientId(null, ["c-1", "c-2"])).toBeNull();
  });

  it("nenhum Client ativo: sem sugestão", () => {
    expect(suggestTicketClientId(null, [])).toBeNull();
  });
});

describe("clientLinkEventTitle", () => {
  it("distingue vincular, trocar e desvincular", () => {
    expect(clientLinkEventTitle(null, "c-1")).toBe("Cliente vinculado");
    expect(clientLinkEventTitle("c-1", "c-2")).toBe("Cliente alterado");
    expect(clientLinkEventTitle("c-1", null)).toBe("Cliente desvinculado");
  });
});
