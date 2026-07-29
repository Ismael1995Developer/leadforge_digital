import { describe, expect, it } from "vitest";
import {
  assignThemes,
  type ThemeInput,
  type ThemeSlot,
} from "./theme-assignment";

describe("assignThemes (cenário 13/14 — falta de temas, placeholders)", () => {
  it("usa exatamente o texto do tema, sem gerar nada criativo", () => {
    const slots: ThemeSlot[] = [{ pillar: "Educativo", format: "POST_FEED" }];
    const themes: ThemeInput[] = [
      { id: "t1", text: "Lavagem completa", mandatory: false },
    ];
    const result = assignThemes(slots, themes);
    expect(result[0]).toMatchObject({
      title: "Lavagem completa",
      isPlaceholder: false,
    });
  });

  it("cria placeholder padronizado quando faltam temas para um post/carrossel", () => {
    const slots: ThemeSlot[] = [{ pillar: "Comercial", format: "POST_FEED" }];
    const result = assignThemes(slots, []);
    expect(result[0]).toEqual({
      title: "Conteúdo comercial — preencher tema",
      isPlaceholder: true,
    });
  });

  it("placeholder de Reel usa o texto padronizado exato do pedido original", () => {
    const slots: ThemeSlot[] = [{ pillar: "Educativo", format: "REELS" }];
    const result = assignThemes(slots, []);
    expect(result[0]!.title).toBe("Reel — definir roteiro");
    expect(result[0]!.isPlaceholder).toBe(true);
  });

  it("placeholder de Story usa o texto padronizado exato do pedido original", () => {
    const slots: ThemeSlot[] = [{ pillar: "Bastidores", format: "STORY" }];
    const result = assignThemes(slots, []);
    expect(result[0]!.title).toBe("Story — definir conteúdo");
  });

  it("respeita o vínculo tema→pilar — não usa um tema de outro pilar", () => {
    const slots: ThemeSlot[] = [{ pillar: "Comercial", format: "POST_FEED" }];
    const themes: ThemeInput[] = [
      {
        id: "t1",
        text: "Dica educativa",
        pillar: "Educativo",
        mandatory: false,
      },
    ];
    const result = assignThemes(slots, themes);
    expect(result[0]!.isPlaceholder).toBe(true); // tema não serve pro pilar deste slot
  });

  it("respeita o vínculo tema→formato — não usa um tema de Reel num Post", () => {
    const slots: ThemeSlot[] = [{ pillar: "Educativo", format: "POST_FEED" }];
    const themes: ThemeInput[] = [
      { id: "t1", text: "Roteiro de reel", format: "REELS", mandatory: false },
    ];
    const result = assignThemes(slots, themes);
    expect(result[0]!.isPlaceholder).toBe(true);
  });

  it("respeita maxUses — depois de esgotado, os slots seguintes viram placeholder", () => {
    const slots: ThemeSlot[] = [
      { pillar: "Educativo", format: "POST_FEED" },
      { pillar: "Educativo", format: "POST_FEED" },
    ];
    const themes: ThemeInput[] = [
      {
        id: "t1",
        text: "Benefícios da lavagem periódica",
        mandatory: false,
        maxUses: 1,
      },
    ];
    const result = assignThemes(slots, themes);
    expect(result[0]!.isPlaceholder).toBe(false);
    expect(result[1]!.isPlaceholder).toBe(true);
  });

  it("tema obrigatório é priorizado no primeiro slot compatível", () => {
    const slots: ThemeSlot[] = [
      { pillar: "Comercial", format: "POST_FEED" },
      { pillar: "Comercial", format: "POST_FEED" },
    ];
    const themes: ThemeInput[] = [
      { id: "t1", text: "Tema comum", mandatory: false },
      { id: "t2", text: "Promoção do mês", mandatory: true },
    ];
    const result = assignThemes(slots, themes);
    expect(result.some((r) => r.title === "Promoção do mês")).toBe(true);
  });

  it("distribui o uso entre temas elegíveis em vez de esgotar sempre o primeiro", () => {
    const slots: ThemeSlot[] = [
      { pillar: "Educativo", format: "POST_FEED" },
      { pillar: "Educativo", format: "POST_FEED" },
    ];
    const themes: ThemeInput[] = [
      { id: "t1", text: "Tema 1", mandatory: false },
      { id: "t2", text: "Tema 2", mandatory: false },
    ];
    const result = assignThemes(slots, themes);
    expect(new Set(result.map((r) => r.title)).size).toBe(2); // usou os dois, não repetiu um só
  });

  it("é determinístico — mesma entrada sempre produz a mesma saída", () => {
    const slots: ThemeSlot[] = [
      { pillar: "Educativo", format: "POST_FEED" },
      { pillar: "Comercial", format: "REELS" },
    ];
    const themes: ThemeInput[] = [
      { id: "t1", text: "Tema", pillar: "Educativo", mandatory: false },
    ];
    const first = assignThemes(slots, themes);
    const second = assignThemes(slots, themes);
    expect(first).toEqual(second);
  });

  it("repassa o produto/serviço relacionado do tema pro item", () => {
    const slots: ThemeSlot[] = [{ pillar: "Comercial", format: "POST_FEED" }];
    const themes: ThemeInput[] = [
      {
        id: "t1",
        text: "Lavagem completa",
        relatedProduct: "Lavagem Premium",
        mandatory: false,
      },
    ];
    const result = assignThemes(slots, themes);
    expect(result[0]!.relatedProduct).toBe("Lavagem Premium");
  });
});
