import { describe, it, expect } from "vitest";
import { sanitizeMetaResponse } from "./sanitize-meta-response";

describe("sanitizeMetaResponse", () => {
  it("redacta chaves com token/secret/password (case-insensitive)", () => {
    const result = sanitizeMetaResponse({
      access_token: "abc123",
      Secret: "xyz",
      userPassword: "hunter2",
      id: "post_1",
    });
    expect(result).toEqual({
      access_token: "[redacted]",
      Secret: "[redacted]",
      userPassword: "[redacted]",
      id: "post_1",
    });
  });

  it("percorre objetos aninhados e arrays", () => {
    const result = sanitizeMetaResponse({
      data: [{ token: "a" }, { id: "b" }],
      nested: { deep: { secret: "c" } },
    });
    expect(result).toEqual({
      data: [{ token: "[redacted]" }, { id: "b" }],
      nested: { deep: { secret: "[redacted]" } },
    });
  });

  it("valores primitivos passam intactos", () => {
    expect(sanitizeMetaResponse("texto")).toBe("texto");
    expect(sanitizeMetaResponse(42)).toBe(42);
    expect(sanitizeMetaResponse(null)).toBe(null);
    expect(sanitizeMetaResponse(undefined)).toBe(undefined);
  });

  it("não lança em objeto profundamente aninhado (corta em MAX_DEPTH)", () => {
    let obj: Record<string, unknown> = { leaf: true };
    for (let i = 0; i < 20; i++) obj = { child: obj };
    expect(() => sanitizeMetaResponse(obj)).not.toThrow();
  });
});
