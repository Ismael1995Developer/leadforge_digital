import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Bug-004: o painel inteiro passa pelo NestJS (`API_NEST_URL` +
 * `API_NEST_PREFIXOS` no build). Com o container `api` fora da rede, todo
 * `/api/painel/**` respondia 500 e o healthcheck do `website`, que só olhava
 * `/`, continuava verde.
 */

const DOCKER = join(process.cwd(), "Back_end", "infra", "docker");

function healthcheckDoWebsite(): string {
  const compose = readFileSync(join(DOCKER, "docker-compose.yml"), "utf8");
  const website = compose.split(/^ {2}api:\s*$/m)[0];
  const teste = website.match(/healthcheck:\s*\n\s*test:\s*\n?\s*(\[[^\]]+\])/);
  if (!teste) throw new Error("healthcheck do website não encontrado");
  return teste[1];
}

function apiNestUrlDoBuild(): string {
  const dockerfile = readFileSync(join(DOCKER, "Dockerfile"), "utf8");
  const url = dockerfile.match(/^ARG API_NEST_URL=(\S+)$/m)?.[1];
  if (!url) throw new Error("ARG API_NEST_URL não encontrado no Dockerfile");
  return url;
}

describe("healthcheck do website (Bug-004)", () => {
  it("continua conferindo o próprio Next", () => {
    expect(healthcheckDoWebsite()).toContain("http://127.0.0.1:3000");
  });

  it("fica vermelho quando o NestJS para onde o Next desvia não responde", () => {
    expect(healthcheckDoWebsite()).toContain(
      `${apiNestUrlDoBuild()}/health/ready`,
    );
  });
});
