import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  readPendingVerify,
  signPendingVerify,
  PENDING_VERIFY_TTL_S,
} from "./pending-verify-cookie";

const NOW = new Date("2026-11-15T12:00:00Z");

describe("cookie de cadastro pendente", () => {
  beforeEach(() => {
    process.env.AUTH_SECRET = "segredo-de-teste-nao-real";
  });
  afterEach(() => {
    delete process.env.AUTH_SECRET;
  });

  it("ida e volta devolve o usuário", () => {
    const value = signPendingVerify("cuid1234567890", NOW);
    expect(readPendingVerify(value, NOW)).toBe("cuid1234567890");
  });

  it("recusa assinatura adulterada ou usuário trocado", () => {
    const value = signPendingVerify("cuid1234567890", NOW)!;
    expect(
      readPendingVerify(
        value.replace("cuid1234567890", "outro1234567890"),
        NOW,
      ),
    ).toBeNull();
    expect(readPendingVerify(`${value}x`, NOW)).toBeNull();
  });

  it("recusa vencido", () => {
    const value = signPendingVerify("cuid1234567890", NOW)!;
    const later = new Date(NOW.getTime() + (PENDING_VERIFY_TTL_S + 5) * 1000);
    expect(readPendingVerify(value, later)).toBeNull();
  });

  it("sem AUTH_SECRET não emite nem aceita", () => {
    delete process.env.AUTH_SECRET;
    expect(signPendingVerify("cuid1234567890", NOW)).toBeNull();
    expect(readPendingVerify("a.b.c", NOW)).toBeNull();
  });

  it("lixo e vazio viram null", () => {
    expect(readPendingVerify(undefined, NOW)).toBeNull();
    expect(readPendingVerify("", NOW)).toBeNull();
    expect(readPendingVerify("só.dois", NOW)).toBeNull();
  });
});
