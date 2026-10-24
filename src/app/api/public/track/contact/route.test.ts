import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

vi.mock("@backend/lib/tracking/metaCapi", () => ({
  sendMetaCapiEvent: vi.fn(),
}));

import { sendMetaCapiEvent } from "@backend/lib/tracking/metaCapi";
import { POST } from "./route";

const capiEvent = sendMetaCapiEvent as unknown as ReturnType<typeof vi.fn>;

let ipCounter = 0;

function req(body: Record<string, unknown>) {
  ipCounter += 1;
  return new NextRequest("http://localhost/api/public/track/contact", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-forwarded-for": `203.0.113.${ipCounter}`,
    },
    body: JSON.stringify(body),
  });
}

describe("POST /api/public/track/contact", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("repassa o mesmo event_id do clique do Pixel para a CAPI", async () => {
    const res = await POST(
      req({
        eventId: "contact-abc123",
        source: "whatsapp_float",
        pageUrl: "https://leadforgedigital.com.br/",
      }),
    );

    expect(res.status).toBe(200);
    expect(capiEvent).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        eventId: "contact-abc123",
        eventName: "Contact",
        customData: { content_name: "whatsapp", source: "whatsapp_float" },
      }),
    );
  });

  it("dados inválidos não chegam a chamar a CAPI", async () => {
    const res = await POST(req({ source: "whatsapp_float" })); // sem eventId

    expect(res.status).toBe(400);
    expect(capiEvent).not.toHaveBeenCalled();
  });
});
