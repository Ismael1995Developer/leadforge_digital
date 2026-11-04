import { describe, expect, it } from "vitest";
import { telegramAttendanceSpaces } from "./attendance";

function user(partial: {
  role?: string | null;
  spaces?: string[];
  whatsappSpaces?: string[];
}) {
  return {
    id: "u1",
    role: "colaborador",
    spaces: [],
    whatsappSpaces: [],
    ...partial,
  };
}

describe("telegramAttendanceSpaces", () => {
  it("admin vê todos os espaços", () => {
    expect(telegramAttendanceSpaces(user({ role: "admin" }))).toEqual([
      "marketing",
      "solar",
      "myfamily",
      "particular",
    ]);
  });

  it("colaborador só vê a interseção de spaces e whatsappSpaces", () => {
    expect(
      telegramAttendanceSpaces(
        user({
          spaces: ["marketing", "solar"],
          whatsappSpaces: ["marketing"],
        }),
      ),
    ).toEqual(["marketing"]);
  });

  it("whatsappSpaces vazio não libera o espaço", () => {
    expect(
      telegramAttendanceSpaces(
        user({ spaces: ["marketing"], whatsappSpaces: [] }),
      ),
    ).toEqual([]);
  });
});
