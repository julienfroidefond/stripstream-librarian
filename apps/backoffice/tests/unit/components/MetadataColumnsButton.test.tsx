import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const refresh = vi.fn();

vi.mock("next/navigation", () => ({
  useRouter: () => ({
    refresh,
    push: vi.fn(),
    replace: vi.fn(),
    back: vi.fn(),
    prefetch: vi.fn(),
  }),
  usePathname: () => "/",
  useSearchParams: () => new URLSearchParams(),
}));

import { MetadataColumnsButton } from "@/app/components/MetadataColumnsButton";
import { SERIES_COLUMNS, defaultVisibleColumns } from "@/lib/metadata/columns";

function openChooser() {
  fireEvent.click(screen.getByRole("button", { name: /metadata\.columns\.button/ }));
}

function checkbox(name: string) {
  return screen.getByRole("checkbox", { name });
}

function clearCookies() {
  document.cookie = "metadata_columns_series=;path=/;max-age=0";
  document.cookie = "metadata_columns_books=;path=/;max-age=0";
}

describe("MetadataColumnsButton", () => {
  beforeEach(() => {
    refresh.mockClear();
    clearCookies();
  });

  it("proposes every column, including the ones hidden by default", () => {
    render(<MetadataColumnsButton kind="series" visible={["cover", "name"]} />);

    openChooser();

    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(screen.getByText("metadata.columns.title")).toBeInTheDocument();
    for (const column of SERIES_COLUMNS) {
      expect(checkbox(column.labelKey)).toBeInTheDocument();
    }
  });

  it("adds a column and persists the selection in the series cookie", () => {
    render(<MetadataColumnsButton kind="series" visible={["cover", "name"]} />);

    openChooser();
    fireEvent.click(checkbox("metadata.table.provider"));
    fireEvent.click(screen.getByRole("button", { name: "metadata.columns.apply" }));

    expect(document.cookie).toContain("metadata_columns_series=cover,name,provider");
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("removes a column from the selection", () => {
    render(<MetadataColumnsButton kind="series" visible={["name", "provider", "rating"]} />);

    openChooser();
    fireEvent.click(checkbox("metadata.table.provider"));
    fireEvent.click(screen.getByRole("button", { name: "metadata.columns.apply" }));

    expect(document.cookie).toContain("metadata_columns_series=name,rating");
  });

  it("never lets the identity column be hidden", () => {
    render(<MetadataColumnsButton kind="books" visible={["title", "pages"]} />);

    openChooser();

    expect(checkbox("metadata.table.title")).toBeDisabled();
    expect(checkbox("metadata.table.title")).toBeChecked();
  });

  it("can show every column and fall back to the defaults", () => {
    render(<MetadataColumnsButton kind="series" visible={["name"]} />);

    openChooser();
    fireEvent.click(screen.getByRole("button", { name: "metadata.columns.selectAll" }));
    fireEvent.click(screen.getByRole("button", { name: "metadata.columns.apply" }));

    expect(document.cookie).toContain(
      "metadata_columns_series=cover,name,library,provider,status,year,age,genres,volumes,read,missing,rating"
    );

    clearCookies();
    openChooser();
    fireEvent.click(screen.getByRole("button", { name: "metadata.columns.reset" }));
    fireEvent.click(screen.getByRole("button", { name: "metadata.columns.apply" }));

    expect(document.cookie).toContain(`metadata_columns_series=${defaultVisibleColumns("series").join(",")}`);
  });

  it("writes the books cookie for the books table", () => {
    render(<MetadataColumnsButton kind="books" visible={["title"]} />);

    openChooser();
    fireEvent.click(checkbox("metadata.table.isbn"));
    fireEvent.click(screen.getByRole("button", { name: "metadata.columns.apply" }));

    expect(document.cookie).toContain("metadata_columns_books=title,isbn");
  });

  it("starts from the current selection every time the modal opens", () => {
    render(<MetadataColumnsButton kind="series" visible={["name", "provider"]} />);

    openChooser();
    fireEvent.click(checkbox("metadata.table.rating"));
    fireEvent.click(screen.getByRole("button", { name: "metadata.columns.apply" }));

    openChooser();

    expect(checkbox("metadata.table.rating")).not.toBeChecked();
    expect(checkbox("metadata.table.provider")).toBeChecked();
  });
});
