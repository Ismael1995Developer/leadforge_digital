import { describe, expect, it } from "vitest";
import {
  MAX_ATTACHMENTS_PER_TICKET,
  MAX_ATTACHMENT_BYTES,
  MAX_TOTAL_BYTES,
  rejectAttachment,
  rejectAttachmentSet,
  formatBytes,
  ACCEPT_ATTRIBUTE,
} from "./attachments";

const png = (
  over: Partial<{ name: string; type: string; size: number }> = {},
) => ({
  name: "print.png",
  type: "image/png",
  size: 1024,
  ...over,
});

describe("rejectAttachment", () => {
  it("aceita os formatos que o briefing pediu", () => {
    const aceitos = [
      { name: "erro.png", type: "image/png", size: 10 },
      { name: "foto.jpg", type: "image/jpeg", size: 10 },
      { name: "nota.pdf", type: "application/pdf", size: 10 },
      { name: "doc.doc", type: "application/msword", size: 10 },
      {
        name: "doc.docx",
        type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        size: 10,
      },
      { name: "tela.mp4", type: "video/mp4", size: 10 },
      { name: "saida.log", type: "text/plain", size: 10 },
    ];
    for (const f of aceitos) expect(rejectAttachment(f)).toBeNull();
  });

  it("recusa executável disfarçado de imagem pelo MIME", () => {
    // O MIME vem do navegador e mente. A extensão precisa concordar.
    const r = rejectAttachment({
      name: "malware.exe",
      type: "image/png",
      size: 10,
    });
    expect(r?.reason).toBe("TYPE");
  });

  it("recusa imagem renomeada para .png com MIME executável", () => {
    // E a recíproca: extensão certa, MIME errado, também não passa.
    const r = rejectAttachment({
      name: "coisa.png",
      type: "application/x-msdownload",
      size: 10,
    });
    expect(r?.reason).toBe("TYPE");
  });

  it("recusa arquivo grande demais e diz o limite", () => {
    const r = rejectAttachment(png({ size: MAX_ATTACHMENT_BYTES + 1 }));
    expect(r?.reason).toBe("SIZE");
    expect(r?.message).toContain("10 MB");
  });

  it("aceita exatamente no limite — o teto não é exclusivo", () => {
    expect(rejectAttachment(png({ size: MAX_ATTACHMENT_BYTES }))).toBeNull();
  });

  it("recusa arquivo vazio", () => {
    expect(rejectAttachment(png({ size: 0 }))?.reason).toBe("EMPTY");
  });

  it("a mensagem é escrita para o solicitante, com o nome do arquivo", () => {
    const r = rejectAttachment({ name: "planilha.xyz", type: "x/y", size: 10 });
    expect(r?.message).toContain("planilha.xyz");
    expect(r?.message).not.toMatch(/MIME|mimetype|allowlist/i);
  });
});

describe("rejectAttachmentSet", () => {
  it("aceita um conjunto normal", () => {
    expect(rejectAttachmentSet([png(), png({ name: "outro.png" })])).toBeNull();
  });

  it("aceita nenhum anexo — anexar é opcional", () => {
    expect(rejectAttachmentSet([])).toBeNull();
  });

  it("recusa acima do número máximo de arquivos", () => {
    const muitos = Array.from({ length: MAX_ATTACHMENTS_PER_TICKET + 1 }, () =>
      png(),
    );
    expect(rejectAttachmentSet(muitos)?.reason).toBe("COUNT");
  });

  it("recusa quando a SOMA passa do teto, mesmo cada um cabendo", () => {
    // 4 × 8 MB = 32 MB: nenhum arquivo estoura sozinho, o conjunto sim.
    const oitoMB = 8 * 1024 * 1024;
    const set = Array.from({ length: 4 }, (_, i) =>
      png({ name: `v${i}.png`, size: oitoMB }),
    );
    expect(set.every((f) => f.size <= MAX_ATTACHMENT_BYTES)).toBe(true);
    const r = rejectAttachmentSet(set);
    expect(r?.reason).toBe("TOTAL");
    expect(MAX_TOTAL_BYTES).toBeLessThan(4 * oitoMB);
  });

  it("um arquivo ruim reprova o conjunto inteiro", () => {
    const r = rejectAttachmentSet([
      png(),
      { name: "x.exe", type: "application/x-msdownload", size: 10 },
    ]);
    expect(r?.reason).toBe("TYPE");
  });
});

describe("ACCEPT_ATTRIBUTE", () => {
  it("lista MIME e extensão — navegador filtra por um ou pelo outro", () => {
    expect(ACCEPT_ATTRIBUTE).toContain("image/png");
    expect(ACCEPT_ATTRIBUTE).toContain(".pdf");
    expect(ACCEPT_ATTRIBUTE).toContain("video/mp4");
  });
});

describe("formatBytes", () => {
  it("usa vírgula decimal, como o resto da interface em pt-BR", () => {
    expect(formatBytes(1_500_000)).toBe("1,4 MB");
    expect(formatBytes(2048)).toBe("2 KB");
    expect(formatBytes(512)).toBe("512 B");
  });
});
