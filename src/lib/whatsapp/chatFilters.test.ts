import { describe, expect, it } from "vitest";
import {
  DEFAULT_FILTERS,
  countActiveFilters,
  hasActiveFilters,
  mergeServerChatsPage,
  overlayLiveChats,
  periodSince,
  type ChatFilterValues,
} from "./chatFilters";
import type { WaChat } from "./types";

function makeChat(overrides: Partial<WaChat> = {}): WaChat {
  return {
    id: "5511999999999@s.whatsapp.net",
    name: "Cliente Teste",
    unread: 0,
    timestamp: 1000,
    lastText: "oi",
    lastFromMe: false,
    isGroup: false,
    ...overrides,
  };
}

describe("hasActiveFilters / countActiveFilters", () => {
  it("DEFAULT_FILTERS não conta como filtro ativo", () => {
    expect(hasActiveFilters(DEFAULT_FILTERS)).toBe(false);
    expect(countActiveFilters(DEFAULT_FILTERS)).toBe(0);
  });

  it("busca em branco (só espaços) não conta como filtro ativo", () => {
    const filters: ChatFilterValues = { ...DEFAULT_FILTERS, search: "   " };
    expect(hasActiveFilters(filters)).toBe(false);
  });

  it("conta cada campo alterado independentemente", () => {
    const filters: ChatFilterValues = {
      ...DEFAULT_FILTERS,
      status: "novo",
      department: "comercial",
      assignee: "user-1",
      tag: "vip",
      unreadOnly: true,
      period: "7d",
      search: "joão",
    };
    expect(countActiveFilters(filters)).toBe(7);
    expect(hasActiveFilters(filters)).toBe(true);
  });

  it("um único filtro ativo já conta 1", () => {
    expect(countActiveFilters({ ...DEFAULT_FILTERS, unreadOnly: true })).toBe(
      1,
    );
    expect(countActiveFilters({ ...DEFAULT_FILTERS, groupsOnly: true })).toBe(
      1,
    );
  });
});

describe("periodSince", () => {
  it("'todos' não define corte de data", () => {
    expect(periodSince("todos")).toBeUndefined();
  });

  it("'hoje' corta 1 dia atrás", () => {
    const nowSec = Math.floor(Date.now() / 1000);
    const since = periodSince("hoje")!;
    expect(Math.abs(nowSec - since - 24 * 60 * 60)).toBeLessThan(5);
  });

  it("'7d' corta 7 dias atrás", () => {
    const nowSec = Math.floor(Date.now() / 1000);
    const since = periodSince("7d")!;
    expect(Math.abs(nowSec - since - 7 * 24 * 60 * 60)).toBeLessThan(5);
  });

  it("'30d' corta 30 dias atrás", () => {
    const nowSec = Math.floor(Date.now() / 1000);
    const since = periodSince("30d")!;
    expect(Math.abs(nowSec - since - 30 * 24 * 60 * 60)).toBeLessThan(5);
  });
});

describe("overlayLiveChats", () => {
  it("atualiza campos das linhas já visíveis com o que está na lista viva", () => {
    const filtered = [makeChat({ id: "a", unread: 0, lastText: "velho" })];
    const live = [makeChat({ id: "a", unread: 2, lastText: "novo" })];
    const next = overlayLiveChats(filtered, live, false);
    expect(next[0]?.unread).toBe(2);
    expect(next[0]?.lastText).toBe("novo");
  });

  it("mantém a linha inalterada quando não há atualização na lista viva", () => {
    const chat = makeChat({ id: "a" });
    const next = overlayLiveChats([chat], [], false);
    expect(next[0]).toEqual(chat);
  });

  it("remove a linha quando unreadOnly está ativo e ela deixou de ter não-lidas", () => {
    const filtered = [makeChat({ id: "a", unread: 1 })];
    const live = [makeChat({ id: "a", unread: 0 })];
    const next = overlayLiveChats(filtered, live, true);
    expect(next).toHaveLength(0);
  });

  it("preserva a linha com unreadOnly ativo se ainda tem não-lidas", () => {
    const filtered = [makeChat({ id: "a", unread: 3 })];
    const live = [makeChat({ id: "a", unread: 5 })];
    const next = overlayLiveChats(filtered, live, true);
    expect(next).toHaveLength(1);
    expect(next[0]?.unread).toBe(5);
  });

  it("preserva a ordem original da página filtrada", () => {
    const filtered = [makeChat({ id: "a" }), makeChat({ id: "b" })];
    const live = [makeChat({ id: "b", unread: 9 }), makeChat({ id: "a" })];
    const next = overlayLiveChats(filtered, live, false);
    expect(next.map((c) => c.id)).toEqual(["a", "b"]);
  });
});

describe("mergeServerChatsPage", () => {
  it("página fresca vem primeiro, na ordem do servidor", () => {
    const existing = [makeChat({ id: "a" }), makeChat({ id: "b" })];
    const fresh = [makeChat({ id: "c" }), makeChat({ id: "a" })];
    const merged = mergeServerChatsPage(existing, fresh);
    expect(merged.map((c) => c.id)).toEqual(["c", "a", "b"]);
  });

  it("não duplica itens que estão em ambas as páginas", () => {
    const existing = [makeChat({ id: "a" })];
    const fresh = [makeChat({ id: "a" })];
    const merged = mergeServerChatsPage(existing, fresh);
    expect(merged.filter((c) => c.id === "a")).toHaveLength(1);
  });

  it("mantém itens carregados via 'Carregar mais' que saíram da página 1", () => {
    const existing = [
      makeChat({ id: "a" }),
      makeChat({ id: "carregado-depois" }),
    ];
    const fresh = [makeChat({ id: "a" })];
    const merged = mergeServerChatsPage(existing, fresh);
    expect(merged.map((c) => c.id)).toContain("carregado-depois");
  });
});
