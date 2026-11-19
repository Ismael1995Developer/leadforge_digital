import { EventEmitter } from "node:events";
import { describe, expect, it } from "vitest";
import { clientAbortSignal } from "./client-abort";

const fakeRes = (writableFinished: boolean) =>
  Object.assign(new EventEmitter(), { writableFinished });

describe("clientAbortSignal (Feature-045.11)", () => {
  it("conexão fechada antes de responder: aborta", () => {
    const res = fakeRes(false);
    const signal = clientAbortSignal(res as never);
    res.emit("close");
    expect(signal.aborted).toBe(true);
  });

  it("resposta já enviada: o fechamento normal não aborta", () => {
    const res = fakeRes(true);
    const signal = clientAbortSignal(res as never);
    res.emit("close");
    expect(signal.aborted).toBe(false);
  });
});
