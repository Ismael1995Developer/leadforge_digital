import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  buildLogsQuery,
  buildExportUrl,
  computeTotalPages,
  defaultPeriod,
} from "./client";

describe("buildLogsQuery", () => {
  it("inclui só os filtros informados", () => {
    const query = buildLogsQuery({ level: "ERROR", scope: "api" });
    const params = new URLSearchParams(query);
    expect(params.get("level")).toBe("ERROR");
    expect(params.get("scope")).toBe("api");
    expect(params.has("action")).toBe(false);
    expect(params.has("requestId")).toBe(false);
  });

  it("omite campos vazios/undefined", () => {
    const query = buildLogsQuery({
      level: undefined,
      scope: "",
      message: "timeout",
    });
    const params = new URLSearchParams(query);
    expect(params.has("level")).toBe(false);
    expect(params.has("scope")).toBe(false);
    expect(params.get("message")).toBe("timeout");
  });

  it("inclui page/pageSize quando informados", () => {
    const query = buildLogsQuery({ page: 3, pageSize: 50 });
    const params = new URLSearchParams(query);
    expect(params.get("page")).toBe("3");
    expect(params.get("pageSize")).toBe("50");
  });

  it("todos os filtros permitidos juntos produzem a query esperada", () => {
    const query = buildLogsQuery({
      level: "CRITICAL",
      scope: "api",
      action: "unhandled-error",
      requestId: "req-1",
      from: "2026-08-01",
      to: "2026-08-18",
      message: "timeout",
      page: 2,
      pageSize: 20,
    });
    const params = new URLSearchParams(query);
    expect(Object.fromEntries(params.entries())).toEqual({
      level: "CRITICAL",
      scope: "api",
      action: "unhandled-error",
      requestId: "req-1",
      from: "2026-08-01",
      to: "2026-08-18",
      message: "timeout",
      page: "2",
      pageSize: "20",
    });
  });
});

describe("buildExportUrl", () => {
  it("source=file só aceita from/to/level/scope", () => {
    const url = buildExportUrl("file", {
      from: "2026-08-01",
      to: "2026-08-18",
      level: "ERROR",
      scope: "api",
      action: "unhandled-error",
      requestId: "req-1",
      message: "timeout",
    });
    expect(url).toBe(
      "/api/painel/observabilidade/logs/export?source=file&level=ERROR&scope=api&from=2026-08-01&to=2026-08-18",
    );
  });

  it("source=db também aceita action/requestId/message", () => {
    const url = buildExportUrl("db", {
      from: "2026-08-01",
      to: "2026-08-18",
      action: "unhandled-error",
      requestId: "req-1",
      message: "timeout",
    });
    const params = new URLSearchParams(url.split("?")[1]);
    expect(params.get("source")).toBe("db");
    expect(params.get("action")).toBe("unhandled-error");
    expect(params.get("requestId")).toBe("req-1");
    expect(params.get("message")).toBe("timeout");
  });

  it("nunca aceita filename/path — a assinatura não tem esses campos", () => {
    // buildExportUrl só recebe os filtros tipados de TechnicalLogListFilters
    // (menos page/pageSize) — não existe parâmetro de arquivo pra passar.
    const url = buildExportUrl("file", {
      from: "2026-08-01",
      to: "2026-08-01",
    });
    expect(url).not.toContain("filename");
    expect(url).not.toContain("path");
    expect(url).not.toContain("..");
  });
});

describe("computeTotalPages", () => {
  it("arredonda pra cima e nunca fica abaixo de 1", () => {
    expect(computeTotalPages(0, 20)).toBe(1);
    expect(computeTotalPages(1, 20)).toBe(1);
    expect(computeTotalPages(20, 20)).toBe(1);
    expect(computeTotalPages(21, 20)).toBe(2);
    expect(computeTotalPages(100, 20)).toBe(5);
  });
});

describe("defaultPeriod", () => {
  it("from e to são o mesmo dia, no formato YYYY-MM-DD", () => {
    const { from, to } = defaultPeriod();
    expect(from).toBe(to);
    expect(from).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it("usa o dia LOCAL (não UTC) — bate com os componentes locais do relógio", () => {
    const { from } = defaultPeriod();
    const now = new Date();
    const expected = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
    expect(from).toBe(expected);
  });
});

describe("defaultPeriod — virada do dia (fuso America/Sao_Paulo, UTC-3)", () => {
  const originalTZ = process.env.TZ;

  beforeEach(() => {
    process.env.TZ = "America/Sao_Paulo";
  });

  afterEach(() => {
    vi.useRealTimers();
    if (originalTZ === undefined) delete process.env.TZ;
    else process.env.TZ = originalTZ;
  });

  it("23h50 BRT de um dia (já é 02h50 UTC do dia seguinte) — 'hoje' continua sendo o dia local, não o de UTC", () => {
    // 2026-08-17 23:50 BRT = 2026-08-18 02:50 UTC
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-08-18T02:50:00.000Z"));

    const { from, to } = defaultPeriod();
    expect(from).toBe("2026-08-17");
    expect(to).toBe("2026-08-17");

    // Prova que a implementação ANTIGA (baseada em UTC) estaria errada
    // exatamente neste instante — mostraria o dia seguinte.
    expect(new Date().toISOString().slice(0, 10)).toBe("2026-08-18");
  });

  it("00h10 BRT — já é o novo dia local, mesmo sendo cedo em UTC também", () => {
    // 2026-08-18 00:10 BRT = 2026-08-18 03:10 UTC
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-08-18T03:10:00.000Z"));

    const { from, to } = defaultPeriod();
    expect(from).toBe("2026-08-18");
    expect(to).toBe("2026-08-18");
  });

  it("meio do dia, longe de qualquer virada — local e UTC concordam", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-08-17T15:00:00.000Z")); // 12h BRT
    const { from, to } = defaultPeriod();
    expect(from).toBe("2026-08-17");
    expect(to).toBe("2026-08-17");
  });
});
