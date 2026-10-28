import { readFileSync } from "fs";
import { join } from "path";
import { describe, expect, it } from "vitest";
import { SCHEDULED_JOBS } from "./jobs";

/** Chaves `@Post("…")` do CronController Nest — fonte das rotas após Fase 11. */
function nestCronKeys(): string[] {
  const fonte = readFileSync(
    join(process.cwd(), "Back_end/src/cron/cron.controller.ts"),
    "utf8",
  );
  const keys = [...fonte.matchAll(/@Post\("([a-z0-9-]+)"\)/g)].map((m) => m[1]);
  return [...new Set(keys)].sort();
}

describe("SCHEDULED_JOBS", () => {
  it("toda rota Nest de api/cron tem rotina agendada, e nenhuma rotina aponta para rota inexistente", () => {
    const routes = nestCronKeys();
    const keys = SCHEDULED_JOBS.map((j) => j.key).sort();
    expect(keys).toEqual(routes);
  });

  it("sem rotina duplicada", () => {
    const keys = SCHEDULED_JOBS.map((j) => j.key);
    expect(new Set(keys).size).toBe(keys.length);
  });
});
