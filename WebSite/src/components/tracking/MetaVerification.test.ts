import { describe, expect, it } from "vitest";
import { getMetaVerifications } from "./MetaVerification";
import { META_VERIFICATIONS } from "@backend/lib/tracking/config";

const BING_WEBMASTER_CONTENT = "BF683DFFE6FBC46D904679C85BA255CA";

describe("META_VERIFICATIONS.bing", () => {
  it("usa o código público do Bing Webmaster sem exigir env", () => {
    expect(META_VERIFICATIONS.bing).toBe(BING_WEBMASTER_CONTENT);
  });

  it("inclui msvalidate.01 no caminho de metadata do site", () => {
    expect(getMetaVerifications()).toContainEqual({
      name: "msvalidate.01",
      content: BING_WEBMASTER_CONTENT,
    });
  });
});
