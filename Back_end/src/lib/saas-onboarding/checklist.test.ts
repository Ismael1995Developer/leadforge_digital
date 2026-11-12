import { describe, expect, it } from "vitest";
import { buildChecklist } from "./checklist";

const zero = { contacts: 0, deals: 0, tasks: 0, files: 0, members: 1 };

describe("checklist de onboarding", () => {
  it("conta nova: nada feito, só o titular na equipe", () => {
    const c = buildChecklist(zero);
    expect(c.done).toBe(0);
    expect(c.complete).toBe(false);
    expect(c.steps.find((s) => s.key === "team")?.done).toBe(false);
  });
  it("cada fato marca só o seu passo", () => {
    const c = buildChecklist({ ...zero, deals: 2, members: 2 });
    expect(c.steps.filter((s) => s.done).map((s) => s.key)).toEqual([
      "deal",
      "team",
    ]);
  });
  it("completo quando todos os fatos existem", () => {
    const c = buildChecklist({
      contacts: 1,
      deals: 1,
      tasks: 1,
      files: 1,
      members: 3,
    });
    expect(c.complete).toBe(true);
    expect(c.done).toBe(c.total);
  });
});
