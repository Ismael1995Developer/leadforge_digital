import { describe, expect, it } from "vitest";

import { truncateIpForConsent } from "./terms";

describe("truncateIpForConsent", () => {
  it("IPv4 perde o último octeto", () => {
    expect(truncateIpForConsent("203.0.113.57")).toBe("203.0.113.0");
  });
  it("IPv6 guarda só o prefixo", () => {
    expect(truncateIpForConsent("2001:db8:abcd:1234::1")).toBe(
      "2001:db8:abcd::",
    );
  });
  it("sem proxy confiável não guarda nada", () => {
    expect(truncateIpForConsent("direct")).toBeNull();
    expect(truncateIpForConsent("untrusted")).toBeNull();
    expect(truncateIpForConsent(undefined)).toBeNull();
    expect(truncateIpForConsent("lixo")).toBeNull();
  });
});
