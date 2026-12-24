import { render, screen, fireEvent, cleanup } from "@testing-library/react";
import { describe, it, expect, vi, afterEach } from "vitest";
import { HostContextMenu, type MenuItem } from "./HostContextMenu";

afterEach(cleanup);

const items = (pick: () => void): MenuItem[] => [
  { label: "Edit", onClick: () => {} },
  {
    kind: "submenu",
    label: "Move to group",
    items: [
      { label: "prod", onClick: pick },
      { kind: "separator" },
      { label: "New group…", onClick: () => {} },
    ],
  },
];

describe("a submenu row", () => {
  it("keeps its choices hidden until it is hovered", () => {
    render(<HostContextMenu x={10} y={10} items={items(() => {})} onClose={() => {}} />);
    expect(screen.queryByRole("menuitem", { name: "prod" })).toBeNull();
    fireEvent.mouseEnter(screen.getByRole("menuitem", { name: /Move to group/ }).parentElement!);
    expect(screen.getByRole("menuitem", { name: "prod" })).toBeInTheDocument();
  });

  it("opens on a click too — not every pointer hovers", () => {
    render(<HostContextMenu x={10} y={10} items={items(() => {})} onClose={() => {}} />);
    fireEvent.click(screen.getByRole("menuitem", { name: /Move to group/ }));
    expect(screen.getByRole("menuitem", { name: "prod" })).toBeInTheDocument();
  });

  it("picking a choice runs it and closes the whole menu", () => {
    const pick = vi.fn();
    const close = vi.fn();
    render(<HostContextMenu x={10} y={10} items={items(pick)} onClose={close} />);
    fireEvent.mouseEnter(screen.getByRole("menuitem", { name: /Move to group/ }).parentElement!);
    fireEvent.click(screen.getByRole("menuitem", { name: "prod" }));
    expect(pick).toHaveBeenCalledOnce();
    expect(close).toHaveBeenCalledOnce();
  });

  it("opening the submenu does not close the menu", () => {
    const close = vi.fn();
    render(<HostContextMenu x={10} y={10} items={items(() => {})} onClose={close} />);
    fireEvent.click(screen.getByRole("menuitem", { name: /Move to group/ }));
    expect(close).not.toHaveBeenCalled();
  });

  it("a click inside the open submenu is not a click outside the menu", () => {
    const close = vi.fn();
    render(<HostContextMenu x={10} y={10} items={items(() => {})} onClose={close} />);
    fireEvent.mouseEnter(screen.getByRole("menuitem", { name: /Move to group/ }).parentElement!);
    // The panel is a DOM child of the menu, so the outside-click guard
    // must let a press on it through.
    fireEvent.mouseDown(screen.getByRole("menuitem", { name: "New group…" }));
    expect(close).not.toHaveBeenCalled();
  });

  it("says it has a menu behind it, for screen readers", () => {
    render(<HostContextMenu x={10} y={10} items={items(() => {})} onClose={() => {}} />);
    const row = screen.getByRole("menuitem", { name: /Move to group/ });
    expect(row).toHaveAttribute("aria-haspopup", "menu");
    expect(row).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(row);
    expect(row).toHaveAttribute("aria-expanded", "true");
  });
});

describe("a row hint", () => {
  it("shows the preview value next to the label", () => {
    const menu: MenuItem[] = [
      { label: "Local address", hint: "127.0.0.1:25432", onClick: () => {} },
    ];
    render(<HostContextMenu x={10} y={10} items={menu} onClose={() => {}} />);
    const row = screen.getByRole("menuitem", { name: /Local address/ });
    expect(row).toHaveTextContent("Local address");
    expect(row).toHaveTextContent("127.0.0.1:25432");
  });

  it("an empty hint renders nothing extra", () => {
    const menu: MenuItem[] = [{ label: "Copy", hint: "", onClick: () => {} }];
    render(<HostContextMenu x={10} y={10} items={menu} onClose={() => {}} />);
    expect(screen.getByRole("menuitem", { name: "Copy" })).toHaveTextContent("Copy");
  });
});
