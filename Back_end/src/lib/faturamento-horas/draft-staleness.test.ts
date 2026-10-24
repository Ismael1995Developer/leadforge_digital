import { describe, expect, it } from "vitest";
import { diffDraftLines, type LineFingerprintInput } from "./draft-staleness";

const line = (
  id: string,
  over: Partial<LineFingerprintInput> = {},
): LineFingerprintInput => ({
  sourceType: "PROJECT_TIME",
  sourceId: id,
  workedSeconds: 3600,
  hourlyRateCents: 4750,
  amountCents: 4750,
  billable: true,
  ...over,
});

describe("diffDraftLines", () => {
  it("iguais não divergem, em qualquer ordem", () => {
    expect(
      diffDraftLines([line("a"), line("b")], [line("b"), line("a")]),
    ).toEqual([]);
  });

  it("detecta sessão editada, taxa trocada e valor alterado", () => {
    const d = diffDraftLines(
      [line("a"), line("b")],
      [
        line("a", { workedSeconds: 7200, amountCents: 9500 }),
        line("b", { hourlyRateCents: 12345, amountCents: 12345 }),
      ],
    );
    expect(d.map((x) => x.kind)).toEqual(["CHANGED", "CHANGED"]);
  });

  it("detecta linha nova e linha removida", () => {
    const d = diffDraftLines([line("a")], [line("b")]);
    expect(d).toEqual([
      { kind: "REMOVED", key: "PROJECT_TIME:a" },
      { kind: "ADDED", key: "PROJECT_TIME:b" },
    ]);
  });

  it("chamado que virou não faturável muda o valor", () => {
    const d = diffDraftLines(
      [line("t", { sourceType: "TICKET_TIME" })],
      [
        line("t", {
          sourceType: "TICKET_TIME",
          billable: false,
          amountCents: 0,
          hourlyRateCents: null,
        }),
      ],
    );
    expect(d).toHaveLength(1);
  });
});
