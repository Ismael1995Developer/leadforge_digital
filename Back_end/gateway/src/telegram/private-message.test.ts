import { describe, expect, it } from "vitest";
import { mapGramPrivate } from "./private-message";

const person = {
  id: 42,
  isPrivate: true,
  out: false,
  message: "olá",
  date: 1_700_000_000,
  chatId: 99n,
  peerId: { className: "PeerUser", userId: 99n },
  sender: { bot: false, firstName: "Ana", username: "ana_teste" },
};

describe("mapGramPrivate", () => {
  it("guarda o id do peer e o texto, sem o objeto do GramJS", () => {
    expect(mapGramPrivate(person)).toMatchObject({
      id: "42",
      peerId: "99",
      out: false,
      text: "olá",
      peerName: "Ana",
      peerUsername: "ana_teste",
    });
  });

  it("descarta grupo, canal, bot e texto vazio", () => {
    expect(mapGramPrivate({ ...person, isPrivate: false })).toBeNull();
    expect(
      mapGramPrivate({
        ...person,
        peerId: { className: "PeerChannel", channelId: 1 },
      }),
    ).toBeNull();
    expect(
      mapGramPrivate({
        ...person,
        peerId: { className: "PeerChat", chatId: 1 },
      }),
    ).toBeNull();
    expect(
      mapGramPrivate({ ...person, sender: { bot: true, firstName: "Bot" } }),
    ).toBeNull();
    expect(mapGramPrivate({ ...person, message: "  \u0000  " })).toBeNull();
  });
});
