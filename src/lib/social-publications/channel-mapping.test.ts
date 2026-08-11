import { describe, it, expect } from "vitest";
import { channelToIntegrationPlatform } from "./channel-mapping";

describe("channelToIntegrationPlatform", () => {
  it("FACEBOOK mapeia para FACEBOOK_PAGE", () => {
    expect(channelToIntegrationPlatform("FACEBOOK")).toBe("FACEBOOK_PAGE");
  });

  it("INSTAGRAM mapeia para INSTAGRAM", () => {
    expect(channelToIntegrationPlatform("INSTAGRAM")).toBe("INSTAGRAM");
  });
});
