/**
 * Manutenção programada (Feature-064): regra pura de seleção, situação,
 * números e validação de entrada.
 */
import { describe, expect, it } from "vitest";
import { maintenanceState } from "./schedule";
import {
  rankAnnouncements,
  selectAnnouncements,
  selectMaintenance,
  selectNews,
  withMaintenanceReach,
  type AnnouncementRow,
} from "./select";
import { maintenanceCreateSchema, maintenanceUpdateSchema } from "./validation";

const NOW = new Date("2026-12-01T12:00:00.000Z");
const HOUR = 60 * 60 * 1000;

function row(over: Partial<AnnouncementRow> = {}): AnnouncementRow {
  return {
    id: "m1",
    kind: "MAINTENANCE",
    format: "MODAL",
    status: "ACTIVE",
    title: "Manutenção",
    body: "Sistema fora do ar das 22h às 23h.",
    linkLabel: null,
    linkUrl: null,
    packages: [],
    products: ["erp_juridico"],
    startsAt: null,
    endsAt: new Date(NOW.getTime() + 24 * HOUR),
    priority: 0,
    createdAt: new Date("2026-11-30T00:00:00.000Z"),
    deletedAt: null,
    maintenanceStartsAt: new Date(NOW.getTime() + 10 * HOUR),
    maintenanceEndsAt: new Date(NOW.getTime() + 11 * HOUR),
    showPopup: true,
    publishedAt: new Date("2026-11-30T10:00:00.000Z"),
    ...over,
  };
}

const legispro = { now: NOW, packageCode: "free", productKey: "erp_juridico" };

describe("selectMaintenance", () => {
  it("entrega o aviso ativo, com a janela da manutenção e sem dado interno", () => {
    const out = selectMaintenance([row()], legispro);
    expect(out).toEqual([
      {
        id: "m1",
        title: "Manutenção",
        body: "Sistema fora do ar das 22h às 23h.",
        startsAt: "2026-12-01T22:00:00.000Z",
        endsAt: "2026-12-01T23:00:00.000Z",
        showPopup: true,
        publishedAt: "2026-11-30T10:00:00.000Z",
        live: true,
      },
    ]);
    expect(JSON.stringify(out)).not.toMatch(
      /products|packages|createdById|priority|deletedAt|status/,
    );
  });

  it("desativado ou expirado para de abrir (live false) e segue só no histórico", () => {
    const live = (r: AnnouncementRow) =>
      selectMaintenance([r], legispro).map((m) => m.live);
    expect(live(row({ status: "PAUSED" }))).toEqual([false]);
    // A expiração é exclusiva: no instante exato já saiu.
    expect(live(row({ endsAt: NOW }))).toEqual([false]);
  });

  it("histórico: só o que foi publicado, não apagado, do sistema e com até 30 dias", () => {
    expect(selectMaintenance([row({ deletedAt: NOW })], legispro)).toEqual([]);
    expect(
      selectMaintenance([row({ products: ["leadforge_flow"] })], legispro),
    ).toEqual([]);
    // Desligado sem nunca ter sido publicado: nunca chegou a ninguém.
    expect(
      selectMaintenance(
        [row({ status: "PAUSED", publishedAt: null })],
        legispro,
      ),
    ).toEqual([]);
    const venceu = (dias: number) =>
      row({ endsAt: new Date(NOW.getTime() - dias * 24 * HOUR) });
    expect(selectMaintenance([venceu(29)], legispro)).toHaveLength(1);
    expect(selectMaintenance([venceu(30)], legispro)).toEqual([]);
  });

  it("vigentes antes do histórico", () => {
    const encerrado = row({
      id: "velho",
      status: "PAUSED",
      maintenanceStartsAt: new Date(NOW.getTime() - 5 * HOUR),
    });
    const out = selectMaintenance([encerrado, row()], legispro);
    expect(out.map((m) => [m.id, m.live])).toEqual([
      ["m1", true],
      ["velho", false],
    ]);
  });

  it("público vazio (todos os compatíveis) chega ao LegisPro", () => {
    expect(selectMaintenance([row({ products: [] })], legispro)).toHaveLength(
      1,
    );
  });

  it("só MAINTENANCE: promoção e novidade não viram aviso de manutenção", () => {
    expect(
      selectMaintenance(
        [row({ kind: "PROMO" }), row({ kind: "NEWS" })],
        legispro,
      ),
    ).toEqual([]);
  });

  it("aviso sem data de manutenção (dado ruim) fica de fora", () => {
    expect(
      selectMaintenance([row({ maintenanceStartsAt: null })], legispro),
    ).toEqual([]);
  });

  it("a manutenção mais próxima vem primeiro; sem previsão de fim vai null", () => {
    const depois = row({
      id: "m2",
      maintenanceStartsAt: new Date(NOW.getTime() + 20 * HOUR),
      maintenanceEndsAt: null,
    });
    const out = selectMaintenance([depois, row()], legispro);
    expect(out.map((m) => m.id)).toEqual(["m1", "m2"]);
    expect(out[1]?.endsAt).toBeNull();
  });

  it("anúncios, novidades e o /flow ignoram a manutenção", () => {
    const ctx = { ...legispro, dismissedIds: new Set<string>() };
    expect(rankAnnouncements([row()], ctx)).toEqual([]);
    expect(selectAnnouncements([row({ products: [] })], ctx)).toEqual([]);
    expect(selectNews([row()], { ...legispro, readIds: new Set() })).toEqual(
      [],
    );
  });
});

describe("maintenanceState", () => {
  const base = { status: "ACTIVE", startsAt: null, endsAt: NOW };
  it("ativo, desativado, expirado e agendado", () => {
    const amanha = new Date(NOW.getTime() + 24 * HOUR);
    expect(maintenanceState({ ...base, endsAt: amanha }, NOW)).toBe("ACTIVE");
    expect(
      maintenanceState({ ...base, status: "PAUSED", endsAt: amanha }, NOW),
    ).toBe("INACTIVE");
    // Expirado vence o status: desligado e vencido aparece como expirado.
    expect(maintenanceState({ ...base, status: "PAUSED" }, NOW)).toBe(
      "EXPIRED",
    );
    expect(maintenanceState(base, NOW)).toBe("EXPIRED");
    expect(
      maintenanceState({ ...base, startsAt: amanha, endsAt: null }, NOW),
    ).toBe("SCHEDULED");
  });
});

describe("withMaintenanceReach", () => {
  const items = [{ id: "m1" }, { id: "m2" }];

  it("pendentes = alcançados − confirmados; sem recibo = zero", () => {
    const out = withMaintenanceReach(
      items,
      new Map([["m1", { reached: 10, acknowledged: 7 }]]),
    );
    expect(out[0]?.reach).toEqual({ reached: 10, acknowledged: 7, pending: 3 });
    expect(out[1]?.reach).toEqual({ reached: 0, acknowledged: 0, pending: 0 });
  });

  it("confirmado nunca passa de alcançado (pendente nunca negativo)", () => {
    const out = withMaintenanceReach(
      [{ id: "m1" }],
      new Map([["m1", { reached: 2, acknowledged: 5 }]]),
    );
    expect(out[0]?.reach).toEqual({ reached: 5, acknowledged: 5, pending: 0 });
  });

  it("ponte fora do ar: null, sem zero inventado", () => {
    expect(withMaintenanceReach(items, null).map((i) => i.reach)).toEqual([
      null,
      null,
    ]);
  });
});

describe("validação da manutenção", () => {
  const valido = {
    active: true,
    target: "erp_juridico",
    title: "Manutenção programada",
    body: "Linha 1\nLinha 2",
    maintenanceStartsAt: "2026-12-01T22:00:00.000-03:00",
    maintenanceEndsAt: "2026-12-01T23:00:00.000-03:00",
    expiresAt: "2026-12-02T00:00:00.000-03:00",
  };

  it("aceita o mínimo e aplica os padrões (pop-up ligado)", () => {
    const parsed = maintenanceCreateSchema.parse({
      ...valido,
      maintenanceEndsAt: undefined,
    });
    expect(parsed.showPopup).toBe(true);
    expect(parsed.maintenanceEndsAt).toBeNull();
  });

  it("recusa campo desconhecido, HTML de controle, data sem fuso e sistema fora da lista", () => {
    for (const extra of [
      { tenantId: "outro" },
      { linkUrl: "https://a.com" },
      { status: "ACTIVE" },
      { title: "a\u0000b" },
      { maintenanceStartsAt: "2026-12-01T22:00" },
      { target: "leadforge_flow" },
      { title: "x".repeat(81) },
      { body: "x".repeat(501) },
    ]) {
      expect(
        maintenanceCreateSchema.safeParse({ ...valido, ...extra }).success,
        JSON.stringify(extra),
      ).toBe(false);
    }
  });

  it("previsão de encerramento antes do início é recusada", () => {
    const res = maintenanceCreateSchema.safeParse({
      ...valido,
      maintenanceEndsAt: "2026-12-01T21:00:00.000-03:00",
    });
    expect(res.success).toBe(false);
  });

  it("edição parcial não preenche o que não veio; vazia é recusada", () => {
    expect(maintenanceUpdateSchema.parse({ active: false })).toEqual({
      active: false,
    });
    expect(maintenanceUpdateSchema.safeParse({}).success).toBe(false);
  });

  it("o texto fica texto: tag HTML passa como caractere comum, sem virar marcação", () => {
    // A tela renderiza como texto (React escapa); aqui só se garante que não
    // existe um campo HTML para o aviso de manutenção.
    const parsed = maintenanceCreateSchema.parse({
      ...valido,
      title: "<script>alert(1)</script>",
    });
    expect(parsed.title).toBe("<script>alert(1)</script>");
    expect(Object.keys(parsed)).not.toContain("bodyHtml");
  });
});
