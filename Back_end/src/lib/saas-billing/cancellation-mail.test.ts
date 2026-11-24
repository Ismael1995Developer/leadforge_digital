import { describe, expect, it } from "vitest";
import { cancellationMailText } from "./cancellation-mail";

describe("texto do e-mail de cancelamento", () => {
  const base = { brand: "LegisPro", packageLabel: "Plus" };
  it("informa até quando o acesso continua", () => {
    const t = cancellationMailText({
      ...base,
      kind: "cancelled",
      accessUntil: new Date("2026-12-10T15:00:00Z"),
    });
    expect(t.subject).toMatch(/cancelamento/i);
    expect(t.paragraphs.join(" ")).toMatch(/até 10\/12\/2026/);
    expect(t.paragraphs.join(" ")).toMatch(/desfazer/);
  });
  it("sem data (encerrada na hora) diz que o acesso acabou", () => {
    const t = cancellationMailText({
      ...base,
      kind: "cancelled",
      accessUntil: null,
    });
    expect(t.paragraphs.join(" ")).toMatch(/encerrado/);
  });
  it("desfazer diz que a assinatura segue ativa; sem valor nem cartão", () => {
    const t = cancellationMailText({
      ...base,
      kind: "revoked",
      accessUntil: null,
    });
    expect(t.paragraphs.join(" ")).toMatch(/continua ativa/);
    expect(JSON.stringify(t)).not.toMatch(/R\$|cartão de/i);
  });
});
