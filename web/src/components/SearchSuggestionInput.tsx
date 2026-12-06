import { useState, type ComponentProps, type KeyboardEvent } from "react";
import { Input } from "@/components/ui/input";

type SearchSuggestionInputProps = Pick<ComponentProps<typeof Input>, "id" | "name" | "className" | "placeholder" | "ref"> & {
  value: string;
  onChange: (value: string) => void;
  onBlur: () => void;
  suggestions: readonly string[];
};

export function SearchSuggestionInput({
  id, value, onChange, onBlur, suggestions, ...inputProps
}: SearchSuggestionInputProps) {
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);
  const listId = `${id}-suggestions`;
  const search = open && editing ? value.trim().toLowerCase() : "";
  const options = suggestions.filter((option) => option.toLowerCase().includes(search)).slice(0, 8);
  const activeOption = open ? options[activeIndex] : undefined;

  function openList() {
    if (open) return;
    setEditing(false);
    setActiveIndex(-1);
    setOpen(true);
  }

  function select(option: string) {
    onChange(option);
    setOpen(false);
  }

  function handleKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.nativeEvent.isComposing) return;

    switch (event.key) {
      case "ArrowDown":
      case "ArrowUp":
        event.preventDefault();
        if (!open) openList();
        setActiveIndex(event.key === "ArrowDown"
          ? Math.min(activeOption ? activeIndex + 1 : 0, options.length - 1)
          : activeOption ? Math.max(activeIndex - 1, 0) : options.length - 1);
        break;
      case "Enter":
        if (!activeOption) return;
        event.preventDefault();
        select(activeOption);
        break;
      case "Escape":
        if (!open) return;
        event.preventDefault();
        event.stopPropagation();
        setOpen(false);
        break;
    }
  }

  return (
    <div className="relative">
      <Input
        {...inputProps}
        id={id}
        value={value}
        role="combobox"
        autoComplete="off"
        aria-autocomplete="list"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        aria-activedescendant={activeOption ? `${listId}-${activeIndex}` : undefined}
        onFocus={openList}
        onClick={openList}
        onBlur={() => {
          setOpen(false);
          onBlur();
        }}
        onChange={(event) => {
          onChange(event.target.value);
          setEditing(true);
          setActiveIndex(-1);
          setOpen(true);
        }}
        onKeyDown={handleKeyDown}
      />
      {open && (
        <div className="absolute inset-x-0 top-full z-10 mt-1 rounded-lg border bg-popover p-1 text-sm text-popover-foreground shadow-md">
          <ul id={listId} role="listbox" aria-labelledby={`${id}-label`}>
            {options.map((option, index) => (
              <li key={option} role="presentation">
                <button
                  type="button"
                  tabIndex={-1}
                  role="option"
                  aria-selected={index === activeIndex}
                  id={`${listId}-${index}`}
                  className="w-full break-words rounded-md px-2 py-1.5 text-left hover:bg-accent aria-selected:bg-accent"
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => select(option)}
                >
                  {option}
                </button>
              </li>
            ))}
          </ul>
          {options.length === 0 && (
            <p role="status" className="px-2 py-1.5 text-muted-foreground">
              {suggestions.length === 0 ? "Chưa có gợi ý từ log." : "Không có gợi ý phù hợp."} Bạn vẫn có thể tự nhập.
            </p>
          )}
        </div>
      )}
    </div>
  );
}
