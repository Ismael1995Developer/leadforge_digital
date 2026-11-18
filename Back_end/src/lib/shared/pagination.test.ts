import { describe, expect, it } from "vitest";
import { DEFAULT_PAGE_SIZE, MAX_PAGE_SIZE, pageArgs } from "./pagination";

describe("pageArgs", () => {
  it("sem valores: página 1 e tamanho padrão", () => {
    expect(pageArgs()).toEqual({
      page: 1,
      pageSize: DEFAULT_PAGE_SIZE,
      skip: 0,
      take: DEFAULT_PAGE_SIZE,
    });
  });

  it("calcula skip pela página", () => {
    expect(pageArgs("3", "10")).toMatchObject({ page: 3, skip: 20, take: 10 });
  });

  it("tamanho acima do teto cai no teto (nunca 'tudo')", () => {
    expect(pageArgs(1, 100_000).pageSize).toBe(MAX_PAGE_SIZE);
  });

  it("valores inválidos caem no padrão", () => {
    expect(pageArgs("abc", "-5")).toMatchObject({
      page: 1,
      pageSize: DEFAULT_PAGE_SIZE,
    });
    expect(pageArgs(0, 0)).toMatchObject({
      page: 1,
      pageSize: DEFAULT_PAGE_SIZE,
    });
  });

  it("aceita padrão e teto próprios", () => {
    expect(pageArgs(undefined, undefined, { defaultSize: 50 }).pageSize).toBe(
      50,
    );
    expect(pageArgs(1, 80, { maxSize: 30 }).pageSize).toBe(30);
  });
});
