// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "@testing-library/jest-dom/vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { ProjetoReunioes } from "./ProjetoReunioes";

const fetchMock = vi.fn();

function respond(body: unknown, ok = true) {
  return Promise.resolve({
    ok,
    status: ok ? 200 : 409,
    json: async () => body,
  });
}

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("ProjetoReunioes", () => {
  it("colaborador vê as reuniões, mas não o vínculo", () => {
    render(
      <ProjetoReunioes
        canLink={false}
        projectId="p1"
        meetings={[
          {
            id: "m1",
            title: "Kickoff",
            status: "ENDED",
            startedAt: "2026-09-10T13:00:00.000Z",
            endedAt: null,
            durationSeconds: 0,
          },
        ]}
        onLinked={() => {}}
      />,
    );
    expect(screen.getByText("Kickoff")).toBeVisible();
    expect(
      screen.queryByRole("button", { name: /Vincular reunião existente/ }),
    ).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("sem reuniões: estado vazio", () => {
    render(
      <ProjetoReunioes
        canLink
        projectId="p1"
        meetings={[]}
        onLinked={() => {}}
      />,
    );
    expect(screen.getByText("Nenhuma reunião vinculada.")).toBeVisible();
  });

  it("lista as reuniões vinculadas com status e duração", () => {
    render(
      <ProjetoReunioes
        canLink
        projectId="p1"
        meetings={[
          {
            id: "m1",
            title: "Kickoff",
            status: "ENDED",
            startedAt: "2026-09-10T13:00:00.000Z",
            endedAt: "2026-09-10T14:00:00.000Z",
            durationSeconds: 3600,
          },
        ]}
        onLinked={() => {}}
      />,
    );
    expect(screen.getByText("Kickoff")).toBeVisible();
    expect(screen.getByText(/1h/)).toBeVisible();
  });

  it("vincular reunião existente envia só o meetingId e recarrega", async () => {
    const onLinked = vi.fn();
    fetchMock
      .mockReturnValueOnce(
        respond({
          meetings: [
            {
              id: "m9",
              title: "Alinhamento",
              status: "ENDED",
              startedAt: "2026-09-12T13:00:00.000Z",
            },
          ],
        }),
      )
      .mockReturnValueOnce(respond({ alreadyLinked: false }));
    render(
      <ProjetoReunioes
        canLink
        projectId="p1"
        meetings={[]}
        onLinked={onLinked}
      />,
    );

    fireEvent.click(
      screen.getByRole("button", { name: /Vincular reunião existente/ }),
    );
    fireEvent.change(await screen.findByLabelText("Reunião"), {
      target: { value: "m9" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Vincular" }));

    await waitFor(() => expect(onLinked).toHaveBeenCalled());
    const [url, init] = fetchMock.mock.calls[1];
    expect(url).toBe("/api/painel/planejamentos/p1/reunioes");
    expect(JSON.parse(init.body)).toEqual({ meetingId: "m9" });
  });

  it("conflito do servidor aparece como erro", async () => {
    fetchMock
      .mockReturnValueOnce(
        respond({
          meetings: [
            {
              id: "m9",
              title: "Alinhamento",
              status: "ENDED",
              startedAt: "2026-09-12T13:00:00.000Z",
            },
          ],
        }),
      )
      .mockReturnValueOnce(
        respond(
          { error: "Esta reunião já está vinculada a outro projeto." },
          false,
        ),
      );
    render(
      <ProjetoReunioes
        canLink
        projectId="p1"
        meetings={[]}
        onLinked={() => {}}
      />,
    );
    fireEvent.click(
      screen.getByRole("button", { name: /Vincular reunião existente/ }),
    );
    fireEvent.change(await screen.findByLabelText("Reunião"), {
      target: { value: "m9" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Vincular" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Esta reunião já está vinculada a outro projeto.",
    );
  });
});
