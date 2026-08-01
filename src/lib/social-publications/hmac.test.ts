import { describe, it, expect } from "vitest";
import { signDispatchRequest, timingSafeEqualHex } from "./hmac";

describe("signDispatchRequest", () => {
  it("é determinística para a mesma entrada", () => {
    const a = signDispatchRequest('{"a":1}', "1700000000", "segredo");
    const b = signDispatchRequest('{"a":1}', "1700000000", "segredo");
    expect(a).toBe(b);
  });

  it("produz hex de 64 caracteres (SHA-256)", () => {
    expect(signDispatchRequest("{}", "1700000000", "segredo")).toMatch(
      /^[0-9a-f]{64}$/,
    );
  });

  it("muda se o corpo mudar", () => {
    const a = signDispatchRequest('{"a":1}', "1700000000", "segredo");
    const b = signDispatchRequest('{"a":2}', "1700000000", "segredo");
    expect(a).not.toBe(b);
  });

  it("muda se o timestamp mudar", () => {
    const a = signDispatchRequest('{"a":1}', "1700000000", "segredo");
    const b = signDispatchRequest('{"a":1}', "1700000001", "segredo");
    expect(a).not.toBe(b);
  });

  it("muda se o segredo mudar", () => {
    const a = signDispatchRequest('{"a":1}', "1700000000", "segredo-1");
    const b = signDispatchRequest('{"a":1}', "1700000000", "segredo-2");
    expect(a).not.toBe(b);
  });
});

describe("timingSafeEqualHex", () => {
  it("true para hex iguais", () => {
    const sig = signDispatchRequest("body", "123", "secret");
    expect(timingSafeEqualHex(sig, sig)).toBe(true);
  });

  it("false para hex diferentes", () => {
    const a = signDispatchRequest("body", "123", "secret-a");
    const b = signDispatchRequest("body", "123", "secret-b");
    expect(timingSafeEqualHex(a, b)).toBe(false);
  });

  it("false (sem lançar) para comprimentos diferentes", () => {
    expect(timingSafeEqualHex("ab", "abcd")).toBe(false);
  });

  it("false (sem lançar) para hex inválido", () => {
    expect(timingSafeEqualHex("not-hex-zz", "also-not-hex")).toBe(false);
  });
});
