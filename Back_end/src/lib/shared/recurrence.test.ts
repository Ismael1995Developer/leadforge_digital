import { describe, expect, it } from "vitest";
import { nextRecurringDueDate } from "./recurrence";

const d = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
const iso = (date: Date) => date.toISOString().slice(0, 10);

/** Encadeia `n` ocorrências mensais, como o motor do Financeiro faz. */
function chain(start: string, anchorDay: number, n: number, months = 1) {
  const out = [start];
  let current = d(start);
  for (let i = 0; i < n; i++) {
    current = nextRecurringDueDate(current, months, anchorDay);
    out.push(iso(current));
  }
  return out;
}

describe("nextRecurringDueDate (Bug-010)", () => {
  it("série do dia 31 volta ao 31 depois de fevereiro", () => {
    expect(chain("2027-01-31", 31, 4)).toEqual([
      "2027-01-31",
      "2027-02-28",
      "2027-03-31",
      "2027-04-30",
      "2027-05-31",
    ]);
  });

  it("dia 30 e 29 também voltam; ano bissexto usa o 29/02", () => {
    expect(chain("2028-01-30", 30, 2)).toEqual([
      "2028-01-30",
      "2028-02-29",
      "2028-03-30",
    ]);
    expect(chain("2027-01-29", 29, 2)).toEqual([
      "2027-01-29",
      "2027-02-28",
      "2027-03-29",
    ]);
  });

  it("série que já derivou para o 28 volta ao dia original", () => {
    expect(iso(nextRecurringDueDate(d("2026-11-28"), 1, 31))).toBe(
      "2026-12-31",
    );
  });

  it("trimestral do dia 31", () => {
    expect(chain("2027-01-31", 31, 3, 3)).toEqual([
      "2027-01-31",
      "2027-04-30",
      "2027-07-31",
      "2027-10-31",
    ]);
  });

  it("dia escolhido à mão (fora do corte de fim de mês) é respeitado", () => {
    // Alguém mudou a parcela do 31 para o 10: as seguintes seguem o 10.
    expect(iso(nextRecurringDueDate(d("2027-03-10"), 1, 31))).toBe(
      "2027-04-10",
    );
    // Dia posterior à âncora também é escolha, não corte.
    expect(iso(nextRecurringDueDate(d("2027-03-20"), 1, 15))).toBe(
      "2027-04-20",
    );
  });

  it("sem âncora conhecida: regra antiga (parte da ocorrência anterior)", () => {
    expect(iso(nextRecurringDueDate(d("2027-02-28"), 1, null))).toBe(
      "2027-03-28",
    );
  });
});
