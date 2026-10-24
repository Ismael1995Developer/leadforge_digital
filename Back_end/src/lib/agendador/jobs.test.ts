import { readdirSync } from "fs";
import { join } from "path";
import { describe, expect, it } from "vitest";
import { SCHEDULED_JOBS } from "./jobs";

describe("SCHEDULED_JOBS", () => {
  it("toda rota de api/cron tem rotina agendada, e nenhuma rotina aponta para rota inexistente", () => {
    const cronDir = join(
      process.cwd(),
      "Front_End",
      "src",
      "app",
      "api",
      "cron",
    );
    const routes = readdirSync(cronDir, { withFileTypes: true })
      .filter((d) => d.isDirectory())
      .map((d) => d.name)
      .sort();
    const keys = SCHEDULED_JOBS.map((j) => j.key).sort();
    expect(keys).toEqual(routes);
  });

  it("sem rotina duplicada", () => {
    const keys = SCHEDULED_JOBS.map((j) => j.key);
    expect(new Set(keys).size).toBe(keys.length);
  });
});
