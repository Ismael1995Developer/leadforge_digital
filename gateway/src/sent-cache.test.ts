/**
 * Cache persistido das mensagens enviadas (resposta ao pedido de reenvio do
 * WhatsApp). O que importa é o conteúdo voltar do disco IDÊNTICO: o Baileys
 * reenvia exatamente o que `getMessage` devolve, codificado de novo em
 * protobuf — campo binário corrompido vira mensagem ilegível no destino.
 *
 * Usa o `proto` real do Baileys (sem mock) para provar isso byte a byte.
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { proto } from "@whiskeysockets/baileys";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { SentMessageCache, type MessageContent } from "./sent-cache";

let dir: string;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "wpp-sent-cache-"));
});

afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

function encode(content: MessageContent): Buffer {
  return Buffer.from(proto.Message.encode(content).finish());
}

/** Grava, "reinicia" (instância nova na mesma pasta) e lê de volta. */
function roundTrip(id: string, content: MessageContent) {
  const cache = new SentMessageCache(dir);
  cache.set(id, content);
  cache.flush();
  return new SentMessageCache(dir).get(id);
}

describe("SentMessageCache — sobrevive a restart sem corromper o proto", () => {
  it("texto", () => {
    const content = proto.Message.fromObject({ conversation: "olá" });
    const loaded = roundTrip("m1", content);
    expect(encode(loaded!)).toEqual(encode(content));
  });

  it("mídia: bytes (chave, hash, miniatura) e campos de 64 bits", () => {
    const content = proto.Message.fromObject({
      imageMessage: {
        url: "https://mmg.whatsapp.net/x",
        mimetype: "image/jpeg",
        caption: "proposta",
        mediaKey: Buffer.from([1, 2, 3, 250, 0, 7]),
        fileSha256: new Uint8Array([9, 8, 7, 6]),
        fileEncSha256: Buffer.from("abc"),
        jpegThumbnail: Buffer.alloc(64, 0xab),
        fileLength: 123_456_789,
        mediaKeyTimestamp: 1_760_000_000,
      },
    });
    const loaded = roundTrip("m2", content);
    expect(loaded).toBeDefined();
    expect(encode(loaded!)).toEqual(encode(content));
  });

  it("objeto simples (não instância do proto) com Buffer e Uint8Array", () => {
    // Sem a conversão própria de bytes, o JSON transformaria o Buffer em
    // `{type, data}` e o Uint8Array em `{"0": …}` — o encode gravaria vazio.
    const content = {
      imageMessage: {
        mimetype: "image/jpeg",
        mediaKey: Buffer.from([1, 2, 3, 250, 0, 7]),
        fileSha256: new Uint8Array([9, 8, 7, 6]),
        jpegThumbnail: Buffer.alloc(32, 0xcd),
      },
    } as MessageContent;
    const loaded = roundTrip("m-plain", content);
    expect(encode(loaded!)).toEqual(encode(content));
  });

  it("resposta citando outra mensagem (contextInfo aninhado)", () => {
    const content = proto.Message.fromObject({
      extendedTextMessage: {
        text: "segue",
        contextInfo: {
          stanzaId: "ABC",
          participant: "5511999999999@s.whatsapp.net",
          quotedMessage: { conversation: "pode mandar?" },
        },
      },
    });
    expect(encode(roundTrip("m3", content)!)).toEqual(encode(content));
  });
});

describe("SentMessageCache — limite e ciclo de vida", () => {
  it("despeja as mais antigas além do limite, inclusive ao recarregar", () => {
    const cache = new SentMessageCache(dir, 3);
    for (const id of ["a", "b", "c", "d"]) {
      cache.set(id, { conversation: id });
    }
    expect(cache.get("a")).toBeUndefined();
    expect(cache.get("d")).toEqual({ conversation: "d" });
    cache.flush();

    const reloaded = new SentMessageCache(dir, 2);
    expect(reloaded.get("b")).toBeUndefined();
    expect(reloaded.get("c")).toEqual({ conversation: "c" });
    expect(reloaded.get("d")).toEqual({ conversation: "d" });
  });

  it("clear apaga memória e arquivo — pendência de gravação não ressuscita", () => {
    const cache = new SentMessageCache(dir);
    cache.set("a", { conversation: "a" });
    cache.flush();
    cache.set("b", { conversation: "b" }); // gravação pendente
    cache.clear();
    cache.flush();

    expect(cache.get("a")).toBeUndefined();
    expect(fs.existsSync(path.join(dir, "sent-messages.json"))).toBe(false);
    expect(new SentMessageCache(dir).get("b")).toBeUndefined();
  });

  it("arquivo corrompido não derruba a sessão — começa vazio", () => {
    fs.writeFileSync(path.join(dir, "sent-messages.json"), "{não é json");
    const cache = new SentMessageCache(dir);
    expect(cache.get("qualquer")).toBeUndefined();
    cache.set("a", { conversation: "a" });
    expect(cache.get("a")).toEqual({ conversation: "a" });
  });
});
