import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import {
  DownloadActionsProvider,
  useDownloadActions,
} from "@/app/(app)/downloads/useDownloadActions";

function DeleteButton() {
  const actions = useDownloadActions();
  return (
    <button
      type="button"
      onClick={() => actions.run({ target: "torrent", verb: "delete" }, "dl-1")}
    >
      delete-row
    </button>
  );
}

describe("DownloadActionsProvider — confirmation dialog", () => {
  it("pads the confirmation body and lays the footer buttons out to the right", () => {
    render(
      <DownloadActionsProvider onRefresh={vi.fn()}>
        <DeleteButton />
      </DownloadActionsProvider>,
    );

    fireEvent.click(screen.getByText("delete-row"));

    const message = screen.getByText("downloads.confirmDelete");
    expect(message).toHaveClass("px-5", "py-4");

    const footer = screen.getByText("common.cancel").closest("div");
    expect(footer).toHaveClass("flex", "justify-end", "gap-2");
  });
});
