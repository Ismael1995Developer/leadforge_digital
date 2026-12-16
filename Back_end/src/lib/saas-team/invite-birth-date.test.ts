import { describe, expect, it } from "vitest";
import { inviteBirthDateOptional } from "./invite";

// Feature-074: a data de nascimento do convidado é opcional só em organização
// que tem SOMENTE o LegisPro.
function fakeDb(keys: string[] | null) {
  return {
    saasOrganization: {
      findUnique: async () =>
        keys === null
          ? null
          : { products: keys.map((key) => ({ product: { key } })) },
    },
  } as never;
}

describe("inviteBirthDateOptional", () => {
  it("só LegisPro: opcional", async () => {
    expect(await inviteBirthDateOptional("t", fakeDb(["erp_juridico"]))).toBe(
      true,
    );
  });

  it("Flow, mista, sem produto ou sem organização: exige", async () => {
    expect(await inviteBirthDateOptional("t", fakeDb(["flow"]))).toBe(false);
    expect(
      await inviteBirthDateOptional("t", fakeDb(["erp_juridico", "flow"])),
    ).toBe(false);
    expect(await inviteBirthDateOptional("t", fakeDb([]))).toBe(false);
    expect(await inviteBirthDateOptional("t", fakeDb(null))).toBe(false);
  });
});
