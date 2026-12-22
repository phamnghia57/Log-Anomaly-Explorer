import { useEffect } from "react";

export function isEditableTarget(target: EventTarget | null): boolean {
  return (
    target instanceof HTMLElement &&
    (target.isContentEditable ||
      target.matches("input, textarea, select, [contenteditable='true'], [contenteditable='']"))
  );
}

export function useGlobalShortcuts({
  onFocusSearch,
  onToggleAssistant,
}: {
  onFocusSearch?: () => void;
  onToggleAssistant?: () => void;
}) {
  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      if (
        event.key === "/" &&
        !event.ctrlKey &&
        !event.metaKey &&
        !event.altKey &&
        !isEditableTarget(event.target) &&
        onFocusSearch
      ) {
        event.preventDefault();
        onFocusSearch();
        return;
      }

      if (
        event.altKey &&
        !event.ctrlKey &&
        !event.metaKey &&
        event.key.toLowerCase() === "a" &&
        onToggleAssistant
      ) {
        event.preventDefault();
        onToggleAssistant();
      }
    };

    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [onFocusSearch, onToggleAssistant]);
}
