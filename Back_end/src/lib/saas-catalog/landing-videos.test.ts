import { describe, expect, it } from "vitest";
import {
  isAllowedLandingVideoUrl,
  landingVideosBodySchema,
} from "./landing-videos";

describe("vídeos da landing do LegisPro", () => {
  it("aceita YouTube, Vimeo e arquivo HTTPS; recusa o resto", () => {
    expect(
      isAllowedLandingVideoUrl("https://www.youtube.com/watch?v=abcdefghijk"),
    ).toBe(true);
    expect(
      isAllowedLandingVideoUrl(
        "https://www.youtube-nocookie.com/embed/abcdefghijk",
      ),
    ).toBe(true);
    expect(isAllowedLandingVideoUrl("https://player.vimeo.com/video/1")).toBe(
      true,
    );
    expect(isAllowedLandingVideoUrl("https://cdn.example.com/demo.mp4")).toBe(
      true,
    );
    expect(isAllowedLandingVideoUrl("")).toBe(true);
    expect(isAllowedLandingVideoUrl("http://www.youtube.com/watch?v=abc")).toBe(
      false,
    );
    expect(isAllowedLandingVideoUrl("javascript:alert(1)")).toBe(false);
    expect(isAllowedLandingVideoUrl("https://evil.example/phish")).toBe(false);
  });

  it("rejeita a quarta posição, URL fora da lista e publicação sem título", () => {
    const four = landingVideosBodySchema.safeParse({
      videos: [1, 2, 3, 4].map((slot) => ({
        slot,
        title: "A",
        caption: "",
        videoUrl: "https://www.youtube.com/watch?v=abcdefghijk",
        published: true,
      })),
    });
    expect(four.success).toBe(false);

    const bad = landingVideosBodySchema.safeParse({
      videos: [
        {
          slot: 1,
          title: "A",
          caption: "",
          videoUrl: "https://evil.example/phish",
          published: false,
        },
      ],
    });
    expect(bad.success).toBe(false);

    const empty = landingVideosBodySchema.safeParse({
      videos: [
        {
          slot: 1,
          title: "",
          caption: "",
          videoUrl: "",
          published: true,
        },
      ],
    });
    expect(empty.success).toBe(false);
  });

  it("aceita até três vídeos publicados", () => {
    const ok = landingVideosBodySchema.safeParse({
      videos: [1, 2, 3].map((slot) => ({
        slot,
        title: `Cena ${slot}`,
        caption: "Dados fictícios",
        videoUrl: "https://www.youtube-nocookie.com/embed/abcdefghijk",
        published: true,
      })),
    });
    expect(ok.success).toBe(true);
  });
});
