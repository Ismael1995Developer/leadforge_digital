import { describe, expect, it } from "vitest";
import {
  ANNOUNCEMENT_HTML_MAX,
  ANNOUNCEMENT_HTML_TEMPLATES,
  announcementHtmlFromText,
  buildAnnouncementFrame,
  validateAnnouncementHtml,
} from "./html";
import {
  announcementCreateSchema,
  announcementUpdateSchema,
} from "./validation";

describe("validateAnnouncementHtml", () => {
  it.each(ANNOUNCEMENT_HTML_TEMPLATES.map((t) => [t.label, t.html]))(
    "aceita o modelo: %s",
    (_label, html) => {
      expect(validateAnnouncementHtml(html)).toEqual([]);
    },
  );

  it.each([
    ["script", "<script>alert(1)</script>"],
    ["script em caixa mista", "<ScRiPt src=https://x.test/a.js></ScRiPt>"],
    ["iframe", '<iframe src="https://x.test"></iframe>'],
    ["object", '<object data="https://x.test"></object>'],
    ["form", '<form action="https://x.test"><input name="a"></form>'],
    ["on* com aspas", '<div onclick="x()">a</div>'],
    ["on* sem aspas", "<img src=https://x.test/a.png onerror=x()>"],
    ["on* depois de barra", "<svg/onload=alert(1)>"],
    ["javascript: no href", '<a href="javascript:alert(1)">a</a>'],
    ["javascript: com entidade", '<a href="java&#115;cript:alert(1)">a</a>'],
    ["href http", '<a href="http://x.test">a</a>'],
    ["href relativo", '<a href="/painel">a</a>'],
    ["href data", '<a href="data:text/html;base64,PHA+">a</a>'],
    ["src svg embutido", '<img src="data:image/svg+xml;base64,PHN2Zz4=">'],
    [
      "meta refresh",
      '<meta http-equiv="refresh" content="0;url=https://x.test">',
    ],
    ["base", '<base href="https://x.test/">'],
    ["link css externo", '<link rel="stylesheet" href="https://x.test/a.css">'],
    ["@import", "<style>@import url(https://x.test/a.css);</style>"],
    ["url() http", "<style>a{background:url(http://x.test/a.png)}</style>"],
    ["url() relativo", "<style>a{background:url(/a.png)}</style>"],
    ["expression", "<style>a{width:expression(alert(1))}</style>"],
    ["comentário", "<!-- <script> -->"],
    ["srcset", '<img srcset="https://x.test/a.png 1x">'],
    ["formaction", '<a formaction="https://x.test">a</a>'],
  ])("recusa: %s", (_name, html) => {
    expect(validateAnnouncementHtml(html).length).toBeGreaterThan(0);
  });

  it("recusa HTML acima do limite", () => {
    expect(
      validateAnnouncementHtml("a".repeat(ANNOUNCEMENT_HTML_MAX + 1)),
    ).not.toEqual([]);
  });

  it("aceita imagem https e imagem raster embutida", () => {
    expect(
      validateAnnouncementHtml(
        '<img src="https://x.test/a.png"><img src="data:image/png;base64,AAAA">',
      ),
    ).toEqual([]);
  });
});

describe("buildAnnouncementFrame", () => {
  const doc = buildAnnouncementFrame(
    '<a href="https://x.test" onclick="x">ok</a>',
  );

  it("traz CSP restritiva e sem script", () => {
    expect(doc).toContain("Content-Security-Policy");
    expect(doc).toContain("default-src 'none'");
    expect(doc).not.toMatch(/script-src/);
  });

  it("força nova aba em todo link, antes dos demais atributos", () => {
    expect(doc).toContain(
      '<a target="_blank" rel="noopener noreferrer" href="https://x.test"',
    );
  });

  it("respeita prefers-reduced-motion", () => {
    expect(doc).toContain("prefers-reduced-motion");
  });
});

describe("schemas com bodyHtml", () => {
  const base = {
    format: "STRIP" as const,
    title: "Oferta",
    body: "Texto",
  };

  it("criação sem HTML segue válida (bodyHtml opcional)", () => {
    expect(announcementCreateSchema.safeParse(base).success).toBe(true);
  });

  it("criação com HTML válido passa; com script é recusada", () => {
    expect(
      announcementCreateSchema.safeParse({ ...base, bodyHtml: "<b>oi</b>" })
        .success,
    ).toBe(true);
    expect(
      announcementCreateSchema.safeParse({
        ...base,
        bodyHtml: "<script>1</script>",
      }).success,
    ).toBe(false);
  });

  it("edição aceita null para voltar ao texto e recusa HTML perigoso", () => {
    expect(announcementUpdateSchema.safeParse({ bodyHtml: null }).success).toBe(
      true,
    );
    expect(
      announcementUpdateSchema.safeParse({
        bodyHtml: '<a href="http://x">a</a>',
      }).success,
    ).toBe(false);
  });
});

describe("announcementHtmlFromText (anúncio antigo → código)", () => {
  it.each(["STRIP", "CORNER", "MODAL"] as const)(
    "gera código aceito pelo validador no formato %s",
    (format) => {
      const html = announcementHtmlFromText(
        {
          title: "Black Friday",
          body: "20% no Plus\naté domingo",
          linkLabel: "Assinar",
          linkUrl: "https://exemplo.com/plus",
        },
        format,
      );
      expect(validateAnnouncementHtml(html)).toEqual([]);
      expect(html).toContain("Black Friday");
      expect(html).toContain('href="https://exemplo.com/plus"');
    },
  );

  it("escapa o texto e descarta link que não seja https", () => {
    const html = announcementHtmlFromText(
      {
        title: "<script>alert(1)</script>",
        body: '<img src=x onerror="alert(1)">',
        linkLabel: "Ver",
        linkUrl: "javascript:alert(1)",
      },
      "CORNER",
    );
    expect(validateAnnouncementHtml(html)).toEqual([]);
    expect(html).not.toContain("<script");
    expect(html).not.toContain("<img");
    expect(html).toContain("&#60;script&#62;");
    expect(html).not.toContain("href=");
  });

  it("texto que parece CSS ou protocolo não dispara o validador", () => {
    const html = announcementHtmlFromText(
      {
        title: "@import e -moz-binding",
        body: "javascript: url(x) expression(1) behavior: a=b",
        linkLabel: null,
        linkUrl: null,
      },
      "MODAL",
    );
    expect(validateAnnouncementHtml(html)).toEqual([]);
  });

  it("sem link (ou sem texto do link) não gera botão", () => {
    const html = announcementHtmlFromText(
      { title: "Aviso", body: "Só texto", linkLabel: null, linkUrl: null },
      "STRIP",
    );
    expect(html).not.toContain("<a ");
  });
});
