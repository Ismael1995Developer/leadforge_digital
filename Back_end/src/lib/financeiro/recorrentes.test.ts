import { describe, it, expect } from "vitest";
import { currentOccurrencePerSeries } from "./recorrentes";

const d = (s: string) => new Date(s);

describe("currentOccurrencePerSeries", () => {
  it("agrupa por recurringGroupId e escolhe a ocorrência mais próxima do futuro quando nenhuma venceu", () => {
    const now = d("2026-07-22");
    const rows = [
      { id: "a1", recurringGroupId: "serie-a", dueDate: d("2026-08-10") },
      { id: "a2", recurringGroupId: "serie-a", dueDate: d("2026-09-10") },
      { id: "a3", recurringGroupId: "serie-a", dueDate: d("2026-12-10") },
    ];
    expect(currentOccurrencePerSeries(rows, now)).toEqual([rows[0]]);
  });

  it("escolhe a ocorrência mais recente já vencida quando existe uma", () => {
    const now = d("2026-10-15");
    const rows = [
      { id: "a1", recurringGroupId: "serie-a", dueDate: d("2026-08-10") },
      { id: "a2", recurringGroupId: "serie-a", dueDate: d("2026-09-10") },
      { id: "a3", recurringGroupId: "serie-a", dueDate: d("2026-10-10") },
      { id: "a4", recurringGroupId: "serie-a", dueDate: d("2026-11-10") },
    ];
    expect(currentOccurrencePerSeries(rows, now)).toEqual([rows[2]]);
  });

  it("mantém séries diferentes separadas mesmo com datas entrelaçadas", () => {
    const now = d("2026-07-22");
    const rows = [
      { id: "a1", recurringGroupId: "serie-a", dueDate: d("2026-08-10") },
      { id: "b1", recurringGroupId: "serie-b", dueDate: d("2026-08-15") },
      { id: "a2", recurringGroupId: "serie-a", dueDate: d("2026-09-10") },
      { id: "b2", recurringGroupId: "serie-b", dueDate: d("2026-09-15") },
    ];
    const result = currentOccurrencePerSeries(rows, now);
    expect(result).toHaveLength(2);
    expect(result.map((r) => r.id).sort()).toEqual(["a1", "b1"]);
  });

  it("linha sem recurringGroupId (nunca deveria acontecer após o fix, mas defensivo) forma seu próprio grupo pelo id", () => {
    const now = d("2026-07-22");
    const rows = [
      { id: "solo", recurringGroupId: null, dueDate: d("2026-08-10") },
    ];
    expect(currentOccurrencePerSeries(rows, now)).toEqual(rows);
  });

  it("reflete a edição de uma ocorrência próxima: o valor devolvido é o da linha editada, não da mais distante", () => {
    const now = d("2026-07-22");
    const rows = [
      {
        id: "a1",
        recurringGroupId: "serie-a",
        dueDate: d("2026-08-10"),
        amount: 50,
      },
      {
        id: "a2",
        recurringGroupId: "serie-a",
        dueDate: d("2026-12-10"),
        amount: 35,
      },
    ];
    const [current] = currentOccurrencePerSeries(rows, now);
    expect(current.id).toBe("a1");
    expect(current.amount).toBe(50);
  });

  it("lista vazia retorna vazio", () => {
    expect(currentOccurrencePerSeries([])).toEqual([]);
  });
});
