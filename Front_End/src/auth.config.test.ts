import { describe, expect, it } from "vitest";
import { sessionCookieOptions } from "./auth.config";

describe("cookie de sessão", () => {
  it("é httpOnly, SameSite lax e só secure em https", () => {
    const local = sessionCookieOptions("http://127.0.0.1:3000");
    expect(local.name).toBe("authjs.session-token");
    expect(local.options).toMatchObject({
      httpOnly: true,
      sameSite: "lax",
      path: "/",
      secure: false,
    });

    const prod = sessionCookieOptions("https://painel.example");
    expect(prod.name).toBe("__Secure-authjs.session-token");
    expect(prod.options.secure).toBe(true);
    expect(prod.options.httpOnly).toBe(true);
  });
});
