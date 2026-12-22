import { fireEvent, render } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { useGlobalShortcuts } from "./use-global-shortcuts";

function ShortcutHarness({
  onFocusSearch,
  onToggleAssistant,
}: {
  onFocusSearch?: () => void;
  onToggleAssistant?: () => void;
}) {
  useGlobalShortcuts({ onFocusSearch, onToggleAssistant });
  return (
    <div>
      <input aria-label="text input" />
      <textarea aria-label="text area" />
      <select aria-label="select box">
        <option value="a">A</option>
      </select>
    </div>
  );
}

describe("useGlobalShortcuts", () => {
  it("triggers onFocusSearch on '/' outside editable targets only", () => {
    const onFocusSearch = vi.fn();
    const { getByLabelText } = render(<ShortcutHarness onFocusSearch={onFocusSearch} />);

    fireEvent.keyDown(document.body, { key: "/" });
    expect(onFocusSearch).toHaveBeenCalledTimes(1);

    fireEvent.keyDown(getByLabelText("text input"), { key: "/" });
    fireEvent.keyDown(getByLabelText("text area"), { key: "/" });
    fireEvent.keyDown(getByLabelText("select box"), { key: "/" });
    expect(onFocusSearch).toHaveBeenCalledTimes(1);
  });

  it("triggers onToggleAssistant on Alt+A only", () => {
    const onToggleAssistant = vi.fn();
    render(<ShortcutHarness onToggleAssistant={onToggleAssistant} />);

    fireEvent.keyDown(document.body, { key: "a" });
    fireEvent.keyDown(document.body, { key: "a", altKey: true, ctrlKey: true });
    expect(onToggleAssistant).not.toHaveBeenCalled();

    fireEvent.keyDown(document.body, { key: "a", altKey: true });
    fireEvent.keyDown(document.body, { key: "A", altKey: true });
    expect(onToggleAssistant).toHaveBeenCalledTimes(2);
  });
});
