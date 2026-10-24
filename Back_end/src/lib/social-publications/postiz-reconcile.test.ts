import { beforeEach, describe, expect, it, vi } from "vitest";
import { BadRequestError, NotFoundError } from "@backend/lib/api";
import { PostizProviderError } from "./postiz-provider";

const mocks = vi.hoisted(() => ({
  jobFindFirst: vi.fn(),
  jobUpdate: vi.fn(),
  postFindUniqueOrThrow: vi.fn(),
  recordJobEvent: vi.fn(),
  syncPost: vi.fn(),
  getTarget: vi.fn(),
  logWarn: vi.fn(),
}));

vi.mock("@backend/lib/prisma", () => ({
  prisma: {
    socialPublicationJob: {
      findFirst: mocks.jobFindFirst,
      update: mocks.jobUpdate,
    },
    contentPost: { findUniqueOrThrow: mocks.postFindUniqueOrThrow },
  },
}));

vi.mock("./events", () => ({ recordJobEvent: mocks.recordJobEvent }));
vi.mock("./repository", () => ({
  syncContentPostAfterJobChange: mocks.syncPost,
}));
vi.mock("./postiz-repository", () => ({
  getPostizPublishTarget: mocks.getTarget,
}));
vi.mock("@backend/lib/observability/logger", () => ({
  logWarn: mocks.logWarn,
}));

import {
  classifyReconciliation,
  normalizeContentForMatch,
  POSTIZ_RECONCILED_ABSENT_CODE,
  reconcilePostizOutcome,
} from "./postiz-reconcile";
import { POSTIZ_OUTCOME_UNKNOWN_CODE } from "./postiz-publish";

const ANCHOR = new Date("2026-09-14T12:00:00.000Z");

const input = {
  jobId: "job-a",
  tenantId: "tenant-a",
  space: "marketing",
  requestedById: "user-a",
};

function job(overrides: Record<string, unknown> = {}) {
  return {
    id: "job-a",
    tenantId: "tenant-a",
    space: "marketing",
    clientId: "client-a",
    postId: "post-a",
    channel: "FACEBOOK",
    status: "FALHA",
    externalId: null,
    lastErrorCode: POSTIZ_OUTCOME_UNKNOWN_CODE,
    claimedAt: ANCHOR,
    updatedAt: ANCHOR,
    ...overrides,
  };
}

function remotePost(overrides: Record<string, unknown> = {}) {
  return {
    id: "postiz-post-1",
    content: "<p>Texto aprovado</p>",
    integrationId: "fb-a",
    publishedAt: ANCHOR,
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.jobFindFirst.mockResolvedValue(job());
  mocks.postFindUniqueOrThrow.mockResolvedValue({
    id: "post-a",
    status: "APROVADO",
    description: "Texto aprovado",
  });
  mocks.getTarget.mockResolvedValue({
    externalIntegrationId: "fb-a",
    displayName: "Página A",
  });
  mocks.jobUpdate.mockImplementation(async ({ data }) => ({
    ...job(),
    ...data,
  }));
});

describe("normalizeContentForMatch", () => {
  it("compara o texto visível, não o HTML que o Postiz devolve", () => {
    expect(normalizeContentForMatch("<p>Olá &nbsp; mundo</p>")).toBe(
      "olá mundo",
    );
    expect(normalizeContentForMatch(null)).toBe("");
  });
});

describe("classifyReconciliation", () => {
  const base = {
    externalIntegrationId: "fb-a",
    content: "Texto aprovado",
    anchor: ANCHOR,
  };

  it("PUBLICADO quando integração + conteúdo + data casam", () => {
    expect(classifyReconciliation({ ...base, posts: [remotePost()] })).toEqual({
      outcome: "PUBLICADO",
      externalPostId: "postiz-post-1",
    });
  });

  it("NAO_PUBLICADO quando a listagem veio e nada casa", () => {
    expect(
      classifyReconciliation({
        ...base,
        posts: [remotePost({ content: "<p>Outro texto</p>" })],
      }),
    ).toEqual({ outcome: "NAO_PUBLICADO" });
  });

  it("não casa post de OUTRA integração, mesmo com texto idêntico", () => {
    expect(
      classifyReconciliation({
        ...base,
        posts: [remotePost({ integrationId: "fb-b" })],
      }),
    ).toEqual({ outcome: "NAO_PUBLICADO" });
  });

  it("não casa post idêntico fora da janela de tempo", () => {
    expect(
      classifyReconciliation({
        ...base,
        posts: [remotePost({ publishedAt: new Date("2026-08-01T12:00:00Z") })],
      }),
    ).toEqual({ outcome: "NAO_PUBLICADO" });
  });

  it("INDETERMINADO quando casa conteúdo mas não há data utilizável", () => {
    expect(
      classifyReconciliation({
        ...base,
        posts: [remotePost({ publishedAt: null })],
      }),
    ).toEqual({ outcome: "INDETERMINADO" });
  });
});

describe("reconcilePostizOutcome", () => {
  it("consulta a MESMA janela usada no casamento por data", async () => {
    const listRecentPosts = vi.fn().mockResolvedValue([]);
    await reconcilePostizOutcome({ ...input, lister: { listRecentPosts } });

    const [window] = listRecentPosts.mock.calls[0];
    expect(window.from).toBeInstanceOf(Date);
    expect(window.to).toBeInstanceOf(Date);
    // Ancora = claimedAt do job; janela simétrica de 6h.
    expect(window.from.getTime()).toBe(ANCHOR.getTime() - 6 * 3600 * 1000);
    expect(window.to.getTime()).toBe(ANCHOR.getTime() + 6 * 3600 * 1000);
  });

  it("confirma publicação: grava o externalId real e marca PUBLICADO", async () => {
    const result = await reconcilePostizOutcome({
      ...input,
      lister: { listRecentPosts: vi.fn().mockResolvedValue([remotePost()]) },
    });

    expect(result.outcome).toBe("PUBLICADO");
    expect(mocks.jobUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: "PUBLICADO",
          externalId: "postiz-post-1",
          lastErrorCode: null,
        }),
      }),
    );
    expect(mocks.syncPost).toHaveBeenCalledWith("post-a");
  });

  it("confirma ausência: troca a marca de incerteza e libera o retry", async () => {
    const result = await reconcilePostizOutcome({
      ...input,
      lister: { listRecentPosts: vi.fn().mockResolvedValue([]) },
    });

    expect(result.outcome).toBe("NAO_PUBLICADO");
    expect(mocks.jobUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          lastErrorCode: POSTIZ_RECONCILED_ABSENT_CODE,
          lastRetryable: true,
        }),
      }),
    );
  });

  it("não conseguir consultar o Postiz NUNCA vira 'não publicou' — segue bloqueado", async () => {
    const result = await reconcilePostizOutcome({
      ...input,
      lister: {
        listRecentPosts: vi
          .fn()
          .mockRejectedValue(
            new PostizProviderError("NETWORK", "sem rede", undefined, false),
          ),
      },
    });

    expect(result.outcome).toBe("INDETERMINADO");
    expect(mocks.jobUpdate).not.toHaveBeenCalled();
  });

  it("formato inesperado do Postiz mantém o bloqueio", async () => {
    const result = await reconcilePostizOutcome({
      ...input,
      lister: {
        listRecentPosts: vi
          .fn()
          .mockRejectedValue(
            new PostizProviderError("PROVIDER", "formato inesperado"),
          ),
      },
    });

    expect(result.outcome).toBe("INDETERMINADO");
    expect(mocks.jobUpdate).not.toHaveBeenCalled();
  });

  it("resultado ambíguo na listagem mantém o bloqueio", async () => {
    const result = await reconcilePostizOutcome({
      ...input,
      lister: {
        listRecentPosts: vi
          .fn()
          .mockResolvedValue([remotePost({ publishedAt: null })]),
      },
    });

    expect(result.outcome).toBe("INDETERMINADO");
    expect(mocks.jobUpdate).not.toHaveBeenCalled();
  });

  it("recusa reconciliar job que não está com resultado incerto", async () => {
    mocks.jobFindFirst.mockResolvedValue(
      job({ lastErrorCode: "POSTIZ_RATE_LIMIT" }),
    );

    await expect(
      reconcilePostizOutcome({
        ...input,
        lister: { listRecentPosts: vi.fn() },
      }),
    ).rejects.toBeInstanceOf(BadRequestError);
  });

  it("job que já tem externalId é reportado como publicado sem consultar", async () => {
    mocks.jobFindFirst.mockResolvedValue(job({ externalId: "postiz-post-1" }));
    const lister = { listRecentPosts: vi.fn() };

    const result = await reconcilePostizOutcome({ ...input, lister });

    expect(result.outcome).toBe("PUBLICADO");
    expect(lister.listRecentPosts).not.toHaveBeenCalled();
    expect(mocks.jobUpdate).not.toHaveBeenCalled();
  });

  it("não reconcilia job de outro tenant/space", async () => {
    mocks.jobFindFirst.mockResolvedValue(null);

    await expect(
      reconcilePostizOutcome({
        ...input,
        lister: { listRecentPosts: vi.fn() },
      }),
    ).rejects.toBeInstanceOf(NotFoundError);
  });
});
