import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { sha256Hex } from "./crypto";

describe("sha256Hex", () => {
  it("bate com um SHA-256 hex computado independentemente", () => {
    const expected = createHash("sha256")
      .update("valor-teste", "utf8")
      .digest("hex");
    expect(sha256Hex("valor-teste")).toBe(expected);
  });

  it("devolve 64 caracteres hex minúsculos", () => {
    expect(sha256Hex("qualquer coisa")).toMatch(/^[0-9a-f]{64}$/);
  });

  it("determinístico — mesmo valor sempre gera o mesmo hash", () => {
    expect(sha256Hex("mesmo valor")).toBe(sha256Hex("mesmo valor"));
  });

  it("valores diferentes geram hashes diferentes", () => {
    expect(sha256Hex("valor A")).not.toBe(sha256Hex("valor B"));
  });
});
