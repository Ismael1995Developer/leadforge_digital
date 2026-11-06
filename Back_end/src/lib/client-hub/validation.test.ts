import { describe, expect, it } from "vitest";
import { decisionSchema, createInviteSchema } from "./validation";

describe("corpo do Hub", () => {
  it("recusa e-mail, prazo e organização na decisão", () => {
    const parsed = decisionSchema.safeParse({
      projectId: "proj",
      decision: "APPROVE",
      email: "a@b.co",
      organizationId: "org",
      version: 2,
      clientId: "cli",
    });
    expect(parsed.success).toBe(false);
  });

  it("o convite não aceita nome nem e-mail no lugar dos ids", () => {
    const parsed = createInviteSchema.safeParse({
      organizationId: "org",
      clientId: "cli",
      email: "a@b.co",
      name: "Oficina",
    });
    expect(parsed.success).toBe(false);
  });
});
