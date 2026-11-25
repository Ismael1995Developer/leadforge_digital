import { describe, expect, it } from "vitest";
import { META_PIXEL_ID } from "@backend/lib/tracking/config";
import { buildInstitutionalPixelScript } from "./institutional-pixel";

const LEGISPRO_PIXEL_ID = "1484249093573500";

describe("snippet institucional", () => {
  it("manda o PageView só para o pixel da LeadForge", () => {
    const script = buildInstitutionalPixelScript(META_PIXEL_ID);
    expect(script).toContain(`fbq('init','${META_PIXEL_ID}')`);
    expect(script).toContain(
      `fbq('trackSingle','${META_PIXEL_ID}','PageView')`,
    );
    expect(script).not.toContain("fbq('track',");
    expect(script).not.toContain(LEGISPRO_PIXEL_ID);
  });
});
