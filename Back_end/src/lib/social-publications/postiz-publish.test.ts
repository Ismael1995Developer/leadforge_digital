import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  BadRequestError,
  ConflictError,
  NotFoundError,
} from "@backend/lib/api";
import { PostizProviderError } from "./postiz-provider";

const mocks = vi.hoisted(() => ({
  jobFindFirst: vi.fn(),
  jobUpdate: vi.fn(),
  jobUpdateMany: vi.fn(),
  postFindUniqueOrThrow: vi.fn(),
  recordJobEvent: vi.fn(),
  syncPost: vi.fn(),
  resolveProvider: vi.fn(),
  getTarget: vi.fn(),
}));

vi.mock("@backend/lib/prisma", () => ({
  prisma: {
    socialPublicationJob: {
      findFirst: mocks.jobFindFirst,
      update: mocks.jobUpdate,
      updateMany: mocks.jobUpdateMany,
    },
    contentPost: { findUniqueOrThrow: mocks.postFindUniqueOrThrow },
  },
}));

vi.mock("./events", () => ({ recordJobEvent: mocks.recordJobEvent }));

vi.mock("./repository", () => ({
  syncContentPostAfterJobChange: mocks.syncPost,
}));

vi.mock("./postiz-repository", () => ({
  resolveSocialPublishingProvider: mocks.resolveProvider,
  getPostizPublishTarget: mocks.getTarget,
}));

import {
  POSTIZ_OUTCOME_UNKNOWN_CODE,
  publishPostizTextNow,
  retryPostizTextNow,
} from "./postiz-publish";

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
    status: "AGENDADO",
    externalId: null,
    lastErrorCode: null,
    ...overrides,
  };
}

function publisher(result?: unknown) {
  return {
    createTextPost: vi.fn().mockResolvedValue(
      result ?? {
        externalPostId: "postiz-post-1",
        externalIntegrationId: "fb-a",
        status: "SUBMITTED",
      },
    ),
  };
}

/** Último `data` gravado no job — o estado que sobra depois da tentativa. */
function lastJobUpdateData() {
  const calls = mocks.jobUpdate.mock.calls;
  return calls[calls.length - 1]?.[0]?.data;
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.jobFindFirst.mockResolvedValue(job());
  mocks.postFindUniqueOrThrow.mockResolvedValue({
    id: "post-a",
    status: "APROVADO",
    description: "  Texto aprovado  ",
  });
  mocks.resolveProvider.mockResolvedValue("POSTIZ");
  mocks.getTarget.mockResolvedValue({
    externalIntegrationId: "fb-a",
    displayName: "Página A",
  });
  mocks.jobUpdateMany.mockResolvedValue({ count: 1 });
  mocks.jobUpdate.mockImplementation(async ({ data }) => ({
    ...job(),
    ...data,
  }));
});

describe("publishPostizTextNow — publicação de texto", () => {
  it("publica o texto aprovado e persiste o externalPostId imediatamente", async () => {
    const provider = publisher();

    const result = await publishPostizTextNow({
      ...input,
      publisher: provider,
    });

    expect(provider.createTextPost).toHaveBeenCalledWith({
      externalIntegrationId: "fb-a",
      network: "FACEBOOK",
      content: "Texto aprovado",
    });
    expect(lastJobUpdateData()).toMatchObject({
      status: "PUBLICADO",
      externalId: "postiz-post-1",
      lastErrorCode: null,
    });
    expect(result.status).toBe("PUBLICADO");
    expect(mocks.syncPost).toHaveBeenCalledWith("post-a");
  });

  it("reivindica o job antes de enviar (claim atômico com status AGENDADO no WHERE)", async () => {
    await publishPostizTextNow({ ...input, publisher: publisher() });

    expect(mocks.jobUpdateMany).toHaveBeenCalledWith({
      where: { id: "job-a", status: "AGENDADO" },
      data: expect.objectContaining({ status: "PROCESSANDO" }),
    });
  });

  it("exige que a conta do canal já tenha sido escolhida — nunca escolhe sozinha", async () => {
    mocks.getTarget.mockRejectedValue(
      new BadRequestError(
        "Escolha qual conta do Postiz publica neste canal antes de publicar.",
      ),
    );
    const provider = publisher();

    await expect(
      publishPostizTextNow({ ...input, publisher: provider }),
    ).rejects.toBeInstanceOf(BadRequestError);
    expect(provider.createTextPost).not.toHaveBeenCalled();
    expect(mocks.jobUpdateMany).not.toHaveBeenCalled();
  });
});

describe("publishPostizTextNow — idempotência (P0)", () => {
  it("job que já tem externalId não é reenviado", async () => {
    mocks.jobFindFirst.mockResolvedValue(job({ externalId: "postiz-post-1" }));
    const provider = publisher();

    await expect(
      publishPostizTextNow({ ...input, publisher: provider }),
    ).rejects.toBeInstanceOf(ConflictError);
    expect(provider.createTextPost).not.toHaveBeenCalled();
    expect(mocks.jobUpdateMany).not.toHaveBeenCalled();
  });

  it("job cuja tentativa anterior ficou sem confirmação não é reenviado", async () => {
    mocks.jobFindFirst.mockResolvedValue(
      job({ status: "FALHA", lastErrorCode: POSTIZ_OUTCOME_UNKNOWN_CODE }),
    );
    const provider = publisher();

    await expect(
      publishPostizTextNow({ ...input, publisher: provider }),
    ).rejects.toBeInstanceOf(ConflictError);
    expect(provider.createTextPost).not.toHaveBeenCalled();
  });

  it("perder o claim numa corrida não envia nada", async () => {
    mocks.jobUpdateMany.mockResolvedValue({ count: 0 });
    const provider = publisher();

    await expect(
      publishPostizTextNow({ ...input, publisher: provider }),
    ).rejects.toBeInstanceOf(ConflictError);
    expect(provider.createTextPost).not.toHaveBeenCalled();
  });

  it("erro de rede na escrita marca resultado INCERTO e proíbe retry automático", async () => {
    const provider = {
      createTextPost: vi
        .fn()
        .mockRejectedValue(
          new PostizProviderError("NETWORK", "rede", undefined, true),
        ),
    };

    await expect(
      publishPostizTextNow({ ...input, publisher: provider }),
    ).rejects.toMatchObject({ outcomeUnknown: true });

    expect(lastJobUpdateData()).toMatchObject({
      status: "FALHA",
      lastErrorCode: POSTIZ_OUTCOME_UNKNOWN_CODE,
      lastRetryable: false,
    });
    // Nunca grava externalId numa tentativa incerta.
    expect(lastJobUpdateData()).not.toHaveProperty("externalId");
  });

  it("5xx na escrita também é INCERTO (o post pode ter sido criado antes do erro)", async () => {
    const provider = {
      createTextPost: vi
        .fn()
        .mockRejectedValue(
          new PostizProviderError("PROVIDER", "indisponível", 502, true),
        ),
    };

    await expect(
      publishPostizTextNow({ ...input, publisher: provider }),
    ).rejects.toBeInstanceOf(PostizProviderError);
    expect(lastJobUpdateData()).toMatchObject({
      lastErrorCode: POSTIZ_OUTCOME_UNKNOWN_CODE,
      lastRetryable: false,
    });
  });

  it("429 é falha conhecida (nada foi criado) e fica retryable", async () => {
    const provider = {
      createTextPost: vi
        .fn()
        .mockRejectedValue(
          new PostizProviderError("RATE_LIMIT", "limite", 429, false),
        ),
    };

    await expect(
      publishPostizTextNow({ ...input, publisher: provider }),
    ).rejects.toBeInstanceOf(PostizProviderError);
    expect(lastJobUpdateData()).toMatchObject({
      status: "FALHA",
      lastErrorCode: "POSTIZ_RATE_LIMIT",
      lastRetryable: true,
    });
  });

  it("erro inesperado (não PostizProviderError) é tratado como INCERTO, nunca como 'não publicou'", async () => {
    const provider = {
      createTextPost: vi.fn().mockRejectedValue(new Error("boom")),
    };

    await expect(
      publishPostizTextNow({ ...input, publisher: provider }),
    ).rejects.toMatchObject({ outcomeUnknown: true });
    expect(lastJobUpdateData()).toMatchObject({
      lastErrorCode: POSTIZ_OUTCOME_UNKNOWN_CODE,
    });
  });
});

describe("publishPostizTextNow — fronteiras de estado e provider", () => {
  it("job de cliente LEGACY nunca sai pelo Postiz", async () => {
    mocks.resolveProvider.mockResolvedValue("LEGACY");
    const provider = publisher();

    await expect(
      publishPostizTextNow({ ...input, publisher: provider }),
    ).rejects.toBeInstanceOf(ConflictError);
    expect(provider.createTextPost).not.toHaveBeenCalled();
  });

  it("recusa canal diferente de Facebook nesta fase", async () => {
    mocks.jobFindFirst.mockResolvedValue(job({ channel: "INSTAGRAM" }));

    await expect(publishPostizTextNow(input)).rejects.toBeInstanceOf(
      BadRequestError,
    );
  });

  it("recusa job que não está AGENDADO", async () => {
    mocks.jobFindFirst.mockResolvedValue(job({ status: "PROCESSANDO" }));

    await expect(publishPostizTextNow(input)).rejects.toBeInstanceOf(
      ConflictError,
    );
  });

  it("recusa post não aprovado e post sem texto", async () => {
    mocks.postFindUniqueOrThrow.mockResolvedValue({
      status: "RASCUNHO",
      description: "texto",
    });
    await expect(publishPostizTextNow(input)).rejects.toBeInstanceOf(
      BadRequestError,
    );

    mocks.postFindUniqueOrThrow.mockResolvedValue({
      status: "APROVADO",
      description: "   ",
    });
    await expect(publishPostizTextNow(input)).rejects.toBeInstanceOf(
      BadRequestError,
    );
  });

  it("não encontra job de outro tenant/space", async () => {
    mocks.jobFindFirst.mockResolvedValue(null);

    await expect(publishPostizTextNow(input)).rejects.toBeInstanceOf(
      NotFoundError,
    );
    expect(mocks.jobFindFirst).toHaveBeenCalledWith({
      where: { id: "job-a", tenantId: "tenant-a", space: "marketing" },
    });
  });
});

describe("retryPostizTextNow — retry não duplica publicação", () => {
  it("recusa retry de job que já publicou e não mexe no estado", async () => {
    mocks.jobFindFirst.mockResolvedValue(
      job({ status: "FALHA", externalId: "postiz-post-1" }),
    );

    await expect(retryPostizTextNow(input)).rejects.toBeInstanceOf(
      ConflictError,
    );
    expect(mocks.jobUpdate).not.toHaveBeenCalled();
  });

  it("recusa retry de tentativa INCERTA sem apagar a marca que a bloqueia", async () => {
    mocks.jobFindFirst.mockResolvedValue(
      job({ status: "FALHA", lastErrorCode: POSTIZ_OUTCOME_UNKNOWN_CODE }),
    );

    await expect(retryPostizTextNow(input)).rejects.toBeInstanceOf(
      ConflictError,
    );
    // O reset do retry limparia lastErrorCode — provar que ele não roda é o
    // que garante que a próxima tentativa continua bloqueada.
    expect(mocks.jobUpdate).not.toHaveBeenCalled();
  });

  it("recusa retry de job que não está em FALHA", async () => {
    mocks.jobFindFirst.mockResolvedValue(job({ status: "AGENDADO" }));

    await expect(retryPostizTextNow(input)).rejects.toBeInstanceOf(
      ConflictError,
    );
    expect(mocks.jobUpdate).not.toHaveBeenCalled();
  });

  it("retry de falha conhecida reseta e reenvia uma vez", async () => {
    mocks.jobFindFirst
      .mockResolvedValueOnce(
        job({ status: "FALHA", lastErrorCode: "POSTIZ_RATE_LIMIT" }),
      )
      .mockResolvedValueOnce(job({ status: "AGENDADO" }));
    const provider = publisher();

    const result = await retryPostizTextNow({
      ...input,
      publisher: provider,
    });

    expect(provider.createTextPost).toHaveBeenCalledTimes(1);
    expect(result.status).toBe("PUBLICADO");
  });
});
