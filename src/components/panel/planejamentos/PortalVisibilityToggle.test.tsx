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
import { PortalVisibilityToggle } from "./PortalVisibilityToggle";

const fetchMock = vi.fn();

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("PortalVisibilityToggle", () => {
  it("liberar envia só { visible } e recarrega", async () => {
    const onChanged = vi.fn();
    fetchMock.mockResolvedValue({
      ok: true,
      json: async () => ({
        portal: { visible: true, acceptsCorrectionNow: true },
      }),
    });
    render(
      <PortalVisibilityToggle
        projectId="p1"
        portal={{ visible: false, acceptsCorrectionNow: true }}
        onChanged={onChanged}
      />,
    );

    fireEvent.click(
      screen.getByRole("checkbox", { name: /Visível no portal de chamados/ }),
    );

    await waitFor(() => expect(onChanged).toHaveBeenCalled());
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("/api/painel/planejamentos/p1/portal");
    expect(init.method).toBe("PATCH");
    expect(JSON.parse(init.body)).toEqual({ visible: true });
  });

  it("liberado fora de Beta/garantia avisa que está oculto no portal", () => {
    render(
      <PortalVisibilityToggle
        projectId="p1"
        portal={{ visible: true, acceptsCorrectionNow: false }}
        onChanged={() => {}}
      />,
    );
    expect(
      screen.getByText(/só aparece em Beta ou garantia válida/),
    ).toBeVisible();
  });
});
