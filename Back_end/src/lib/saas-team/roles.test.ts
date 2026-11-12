import { describe, expect, it } from "vitest";
import {
  canInviteRole,
  canManageTeam,
  canToggleMember,
  parseTeamRole,
} from "./roles";

describe("papéis da equipe SaaS", () => {
  it("texto desconhecido vira membro (nunca eleva)", () => {
    expect(parseTeamRole("admin")).toBe("member");
    expect(parseTeamRole(null)).toBe("member");
    expect(parseTeamRole("manager")).toBe("manager");
  });
  it("só titular e administrador gerem a equipe", () => {
    expect(canManageTeam("owner")).toBe(true);
    expect(canManageTeam("manager")).toBe(true);
    expect(canManageTeam("member")).toBe(false);
  });
  it("administrador só convida membro", () => {
    expect(canInviteRole("manager", "member")).toBe(true);
    expect(canInviteRole("manager", "manager")).toBe(false);
    expect(canInviteRole("owner", "manager")).toBe(true);
    expect(canInviteRole("member", "member")).toBe(false);
  });
  it("ninguém desliga o titular; administrador só desliga membro", () => {
    expect(canToggleMember("owner", "owner")).toBe(false);
    expect(canToggleMember("manager", "owner")).toBe(false);
    expect(canToggleMember("manager", "manager")).toBe(false);
    expect(canToggleMember("manager", "member")).toBe(true);
    expect(canToggleMember("owner", "manager")).toBe(true);
  });
});
