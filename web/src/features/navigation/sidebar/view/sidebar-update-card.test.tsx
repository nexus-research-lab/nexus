// INPUT: Desktop update states and sky preference.
// OUTPUT: The card's visibility, copy, sky fallback and single start action.
// POS: Sidebar update entry DOM behaviour; polling and bridge calls are covered by the hook test.
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it, vi } from "vitest";

import { SidebarUpdateCard } from "./sidebar-update-card";

vi.mock("@/shared/i18n/i18n-context", () => ({
  useI18n: () => ({ t: (key: string, values?: { version?: string }) => (values?.version ? `${key}:${values.version}` : key) }),
}));

const idle = { starting: false, start: vi.fn() };

it("renders nothing without a desktop update", () => {
  const { container } = render(<SidebarUpdateCard skyVariant="night" update={{ ...idle, state: null }} />);
  expect(container.firstChild).toBeNull();
});

it("starts the native update from the whole card and switches copy once downloaded", async () => {
  const user = userEvent.setup();
  const start = vi.fn();
  const view = render(<SidebarUpdateCard skyVariant="day" update={{ starting: false, start, state: { version: "0.3.1", ready: false } }} />);
  const card = screen.getByRole("button", { name: /sidebar.update_card_available:0.3.1/ });
  expect(card.getAttribute("data-sky-variant")).toBe("day");
  expect(screen.getByText("sidebar.update_card_update")).toBeTruthy();
  await user.click(card);
  expect(start).toHaveBeenCalledOnce();

  view.rerender(<SidebarUpdateCard skyVariant={null} update={{ starting: false, start, state: { version: "0.3.1", ready: true } }} />);
  expect(screen.getByRole("button").className).toContain("sidebar-update-card-plain");
  expect(screen.getByText("sidebar.update_card_ready:0.3.1")).toBeTruthy();
  expect(screen.getByText("sidebar.update_card_restart")).toBeTruthy();

  view.rerender(<SidebarUpdateCard skyVariant="night" update={{ starting: true, start, state: { version: "0.3.1", ready: true } }} />);
  expect((screen.getByRole("button") as HTMLButtonElement).disabled).toBe(true);
  expect(screen.getByText("sidebar.update_card_starting")).toBeTruthy();
});
