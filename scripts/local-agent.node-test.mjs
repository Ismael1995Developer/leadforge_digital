import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, writeFile, rm, access, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import {
  cacheKey,
  safeFiles,
  generate,
  withLock,
  matches,
  gitInputs,
} from "./local-agent.mjs";

const config = { context: 4096, outputTokens: 256, timeoutMs: 30 };

test("cache é invalidado por conteúdo, modelo, digest e parâmetros", () => {
  const original = cacheKey("a", "review", "diff", config, "v1");
  assert.equal(original, cacheKey("a", "review", "diff", config, "v1"));
  for (const candidate of [
    cacheKey("b", "review", "diff", config, "v1"),
    cacheKey("a", "review", "novo diff", config, "v1"),
    cacheKey("a", "summary", "diff", config, "v1"),
    cacheKey("a", "review", "diff", { ...config, outputTokens: 128 }, "v1"),
    cacheKey("a", "review", "diff", config, "v2"),
  ])
    assert.notEqual(original, candidate);
});

test("seleção rejeita traversal, secrets, diretórios e excesso de arquivos", async () => {
  const root = await mkdtemp(join(tmpdir(), "agent-paths-"));
  try {
    await writeFile(join(root, "code.ts"), "export const n = 1;");
    await writeFile(join(root, "worker.py"), "print('ok')\n");
    assert.deepEqual(await safeFiles(root, ["code.ts", "worker.py"]), [
      "code.ts",
      "worker.py",
    ]);
    for (const paths of [
      ["../secret.ts"],
      [".env.json"],
      [".mcp.json"],
      ["."],
      [],
      ["code.ts", "code.ts", "code.ts"],
    ]) {
      await assert.rejects(safeFiles(root, paths));
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("seleção rejeita symlink para fora do repositório", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "agent-link-"));
  const outside = await mkdtemp(join(tmpdir(), "agent-outside-"));
  try {
    await writeFile(join(outside, "secret.ts"), "const privateValue = 1;");
    try {
      await symlink(
        join(outside, "secret.ts"),
        join(root, "linked.ts"),
        "file",
      );
    } catch (error) {
      if (error.code === "EPERM") {
        t.skip("Windows sem privilégio para symlink");
        return;
      }
      throw error;
    }
    await assert.rejects(safeFiles(root, ["linked.ts"]), /fora|simbólicos/);
    await writeFile(join(root, ".env"), "PRIVATE_VALUE=fake-test-value");
    await symlink(join(root, ".env"), join(root, "alias.ts"), "file");
    await assert.rejects(safeFiles(root, ["alias.ts"]), /simbólicos|sensível/);
  } finally {
    await rm(root, { recursive: true, force: true });
    await rm(outside, { recursive: true, force: true });
  }
});

test("requisição limita contexto/saída e desativa thinking; não manda ferramentas", async () => {
  const result = await generate("local", "material", config, {
    fetcher: async (url, options) => {
      assert.equal(url, "http://127.0.0.1:11434/api/chat");
      const body = JSON.parse(options.body);
      assert.equal(body.think, false);
      assert.equal(body.keep_alive, 0);
      assert.equal(body.options.num_predict, 256);
      assert.equal(body.options.num_ctx, 4096);
      assert.equal(body.tools, undefined);
      return {
        ok: true,
        json: async () => ({
          done: true,
          done_reason: "stop",
          message: { content: "sem achados" },
          total_duration: 1e9,
        }),
      };
    },
  });
  assert.equal(result.answer, "sem achados");
  assert.equal(result.metrics.totalSeconds, 1);
});

test("timeout aborta a requisição, não apenas a espera pelo resultado", async () => {
  let aborted = false;
  await assert.rejects(
    generate("local", "material", config, {
      fetcher: async (_url, { signal }) =>
        new Promise((resolve, reject) => {
          const timer = setTimeout(
            () => resolve({ ok: false, status: 500 }),
            1000,
          );
          signal.addEventListener(
            "abort",
            () => {
              aborted = true;
              clearTimeout(timer);
              reject(signal.reason);
            },
            { once: true },
          );
        }),
    }),
    /timeout/i,
  );
  assert.equal(aborted, true);
});

test("resposta truncada ou vazia nunca é considerada revisão concluída", async () => {
  for (const data of [
    { done: true, done_reason: "length", message: { content: "parcial" } },
    { done: false, message: { content: "parcial" } },
    { done: true, message: { content: "" } },
  ])
    await assert.rejects(
      generate("local", "material", config, {
        fetcher: async () => ({ ok: true, json: async () => data }),
      }),
      /incompleta/,
    );
});

test("lock impede sobreposição e é liberado também após erro", async () => {
  const dir = await mkdtemp(join(tmpdir(), "agent-lock-"));
  const lock = join(dir, "run.lock");
  try {
    await assert.rejects(
      withLock(lock, async () => {
        await assert.rejects(
          withLock(lock, async () => "não deve executar"),
          /ocupado/,
        );
        throw new Error("falha simulada");
      }),
      /falha simulada/,
    );
    await assert.rejects(access(lock), /ENOENT/);
    assert.equal(await withLock(lock, async () => 42), 42);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("benchmark reprova falsos positivos e resultados incorretos", () => {
  assert.equal(matches({ bug: false }, { bug: false }), true);
  assert.equal(matches({ bug: true }, { bug: false }), false);
  assert.equal(matches({ emptyResult: "0" }, { emptyResult: "NaN" }), false);
});

test("Git trata colchetes de rotas Next como caminho literal", async () => {
  const root = await mkdtemp(join(tmpdir(), "agent-git-"));
  const git = (args) =>
    promisify(execFile)("git", args, { cwd: root, windowsHide: true });
  try {
    await git(["init", "--quiet"]);
    await git([
      "-c",
      "user.name=Agent Test",
      "-c",
      "user.email=agent-test@example.invalid",
      "commit",
      "--allow-empty",
      "--quiet",
      "-m",
      "fixture",
    ]);
    await writeFile(join(root, "[id].ts"), "export const literal = 1;");
    await writeFile(join(root, "i.ts"), "export const unrelated = 1;");
    const fresh = await gitInputs(root, ["[id].ts"]);
    assert.deepEqual(fresh.newFiles, ["[id].ts"]);
    await git(["add", "."]);
    await git([
      "-c",
      "user.name=Agent Test",
      "-c",
      "user.email=agent-test@example.invalid",
      "commit",
      "--quiet",
      "-m",
      "files",
    ]);
    await writeFile(join(root, "[id].ts"), "export const literal = 2;");
    await writeFile(join(root, "i.ts"), "export const unrelated = 2;");
    const changed = await gitInputs(root, ["[id].ts"]);
    assert.match(changed.diff, /literal/);
    assert.doesNotMatch(changed.diff, /unrelated/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
