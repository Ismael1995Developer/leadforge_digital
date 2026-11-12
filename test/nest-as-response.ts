/**
 * Fase 11 — testes que chamavam `route.ts` do Next passam a invocar o
 * controller Nest e receber a mesma forma de Response (JSON / arquivo) que
 * `handleApiError` já padroniza.
 */

import { Readable } from "node:stream";
import { StreamableFile } from "@nestjs/common";
import { NextResponse } from "next/server";
import { handleApiError } from "@backend/lib/api";

export async function nestAsJson(
  run: () => Promise<unknown>,
  okStatus = 200,
): Promise<Response> {
  try {
    const data = await run();
    return NextResponse.json(data, { status: okStatus });
  } catch (error) {
    return handleApiError(error);
  }
}

export type MockRes = {
  headers: Record<string, string>;
  /** Corpo enviado por `res.send(...)` (controllers que usam `@Res()`). */
  sent: Buffer | null;
  set: (h: Record<string, string>) => MockRes;
  send: (body: Buffer | string) => void;
};

export function mockRes(): MockRes {
  const headers: Record<string, string> = {};
  const res: MockRes = {
    headers,
    sent: null,
    set(h) {
      Object.assign(headers, h);
      return res;
    },
    send(body) {
      res.sent = Buffer.isBuffer(body) ? body : Buffer.from(body);
    },
  };
  return res;
}

async function bufferFromStreamable(file: StreamableFile): Promise<Buffer> {
  const stream = file.getStream();
  if (
    stream instanceof Readable ||
    typeof (stream as Readable).on === "function"
  ) {
    const chunks: Buffer[] = [];
    for await (const chunk of stream as Readable) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    }
    return Buffer.concat(chunks);
  }
  return Buffer.from(stream as Uint8Array);
}

export async function nestAsFile(
  run: (res: MockRes) => Promise<unknown>,
): Promise<Response> {
  try {
    const res = mockRes();
    const data = await run(res);
    if (data instanceof StreamableFile) {
      const body = await bufferFromStreamable(data);
      return new Response(new Uint8Array(body), {
        status: 200,
        headers: res.headers,
      });
    }
    if (res.sent) {
      return new Response(new Uint8Array(res.sent), {
        status: 200,
        headers: res.headers,
      });
    }
    return NextResponse.json(data ?? {}, { status: 200 });
  } catch (error) {
    return handleApiError(error);
  }
}

export function queryOf(req: Request): Record<string, string> {
  return Object.fromEntries(new URL(req.url).searchParams.entries());
}
