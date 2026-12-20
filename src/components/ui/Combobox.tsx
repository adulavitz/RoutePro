import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { cx } from "./cx";
import { FieldHeader } from "./FieldHeader";

/**
 * Watermelon UI — Combobox (Rule 7 approved set).
 *
 * A text field that filters a list as you type and fills in the choice you pick: the control the
 * sign-in dialog needs ("type a few letters of the username, then choose the operator") and the one
 * the avatar picker needs ("choose an icon").  A plain `<select>` cannot do the first — there is
 * nothing to type into — which is why this exists rather than a native element.
 *
 * Semantics are the platform's, not an imitation of them: the field is a real `<input
 * role="combobox">` and the list is a real `role="listbox"` of `role="option"` elements, wired with
 * `aria-expanded` / `aria-controls` / `aria-activedescendant` so a screen reader announces the
 * active choice while focus stays in the field.  Arrow keys move, Enter commits, Escape closes,
 * Home/End jump — the keyboard contract a `select` has, kept.
 *
 * **Dismissing never traps the field.**  Escape closes the list alone; focus stays in a field that
 * a single click re-opens (no click-away required), and a committed choice is selected as it lands,
 * so the next keystroke starts a new search instead of appending to the label.
 *
 * **The list always anchors on the choice.**  Opening a picker highlights the current selection
 * (never row 0 by accident), so pressing Enter re-commits what the field shows instead of a
 * "clear"/"any" row the operator never aimed at; Enter with the list closed commits a typed value
 * that names an option exactly.  Every close — select, Escape, outside press — is synchronous:
 * no frame callback or timer is waiting to finish a dismissal.
 *
 * The FILTER is here; the DATA is not.  Options arrive already resolved (`{ value, label, hint }`),
 * so a caller can feed it a roster, a list of icons or anything else.  `help` adds a disclosure
 * beside the label (a `Popover` the caller supplies), the affordance a technical picker explains
 * itself with.
 */

export interface ComboboxOption {
  /** What gets committed — an operator's id as a string, or an icon key. */
  value: string;
  /** What is typed against and shown. */
  label: string;
  /** Optional second line: a role, a company, "not set yet". */
  hint?: string;
}

export interface ComboboxProps {
  label?: string;
  /**
   * Accessible name for the popup list; falls back to `label`.  Needed when a caller renders its
   * own visible label (and passes no `label`), so the `role="listbox"` still announces itself.
   */
  listboxLabel?: string;
  hint?: string;
  /**
   * Rendered beside the label as a `ui-cluster` header row — the `ⓘ` disclosure affordance a
   * picker field carries (a `Popover` supplied by the caller).  The label stretches, so the
   * trigger sits at the row's end.  Without a label it still renders, on its own row, so a
   * disclosure is never silently dropped.
   */
  help?: ReactNode;
  /** The text in the field.  The caller owns it, so typing and selection live in one place. */
  value: string;
  onValueChange: (next: string) => void;
  options: ReadonlyArray<ComboboxOption>;
  /**
   * Called when an option is committed, by click or by Enter.
   *
   * Optional: a caller that derives the committed value from its OWN text state (what the field
   * shows is what it stores) needs no separate signal — the label `onValueChange` receives already
   * carries the choice.
   */
  onSelect?: (value: string) => void;
  /** The current selection, so re-opening after a choice still lists everything. */
  selectedValue?: string | null;
  placeholder?: string;
  invalid?: boolean;
  disabled?: boolean;
  /** Shown when the typed fragment matches nothing — say so rather than an empty box. */
  emptyMessage?: string;
  id?: string;
  className?: string;
}

/** Case-insensitive "does this option answer what was typed". */
function matches(option: ComboboxOption, query: string): boolean {
  return (
    option.label.toLowerCase().includes(query) ||
    option.value.toLowerCase().includes(query) ||
    (option.hint?.toLowerCase().includes(query) ?? false)
  );
}

export function Combobox({
  label,
  listboxLabel,
  hint,
  help,
  value,
  onValueChange,
  options,
  onSelect,
  selectedValue,
  placeholder,
  invalid = false,
  disabled = false,
  emptyMessage = "Nothing matches that.",
  id,
  className,
}: ComboboxProps) {
  const generatedId = useId();
  const inputId = id ?? generatedId;
  const listId = `${inputId}-list`;
  const hintId = hint ? `${inputId}-hint` : undefined;

  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  /** Bumped on every commit so the layout effect selects the freshly written label. */
  const [selectRequest, setSelectRequest] = useState(0);
  const containerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const selected = options.find((option) => option.value === selectedValue);
  const query = value.trim().toLowerCase();
  // A field still reading as the current selection is not a search: show the whole list, so
  // re-opening a picker never greets the operator with a list of one.
  const showingSelection = selected !== undefined && selected.label === value;
  const visible =
    query === "" || showingSelection ? options : options.filter((o) => matches(o, query));

  // Keep the active row inside the list as it shrinks while typing.
  useEffect(() => {
    setActiveIndex((current) => (current >= visible.length ? 0 : current));
  }, [visible.length]);

  // After a commit, select the committed label once React has written it: the next keystroke then
  // starts a new search instead of appending to text the operator would have to delete.  A layout
  // effect keyed on the commit counter — not a timer or frame callback — so the selection lands in
  // the same frame the value does.
  useLayoutEffect(() => {
    if (selectRequest === 0) return;
    const input = inputRef.current;
    if (!input || !input.isConnected) return;
    input.focus({ preventScroll: true });
    input.select();
  }, [selectRequest]);

  // A press anywhere else closes the list.  `mousedown`, so the press that lands on an option is
  // handled by the option's own handler rather than being swallowed by this listener.
  useEffect(() => {
    if (!open) return undefined;
    function handlePointerDown(event: MouseEvent): void {
      if (!containerRef.current?.contains(event.target as Node)) setOpen(false);
    }
    document.addEventListener("mousedown", handlePointerDown);
    return () => document.removeEventListener("mousedown", handlePointerDown);
  }, [open]);

  /** The current selection's row in the visible list, or the first row when there is none. */
  function initialActiveIndex(): number {
    if (selectedValue == null) return 0;
    const index = visible.findIndex((option) => option.value === selectedValue);
    return index >= 0 ? index : 0;
  }

  function openList(): void {
    setActiveIndex(initialActiveIndex());
    setOpen(true);
  }

  /** The option a typed fragment names exactly (by value or label), when there is one. */
  function optionForTypedText(): ComboboxOption | null {
    const typed = value.trim().toLowerCase();
    if (typed === "") return null;
    return (
      options.find((option) => option.value.toLowerCase() === typed) ??
      options.find((option) => option.label.toLowerCase() === typed) ??
      null
    );
  }

  function commit(index: number): void {
    const option = visible[index];
    if (!option) return;
    onValueChange(option.label);
    onSelect?.(option.value);
    setOpen(false);
    setSelectRequest((count) => count + 1);
  }

  function handleKeyDown(event: KeyboardEvent<HTMLInputElement>): void {
    if (disabled) return;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (!open) {
        openList();
        return;
      }
      const count = visible.length;
      if (count === 0) return;
      const step = event.key === "ArrowDown" ? 1 : -1;
      setActiveIndex((current) => (current + step + count) % count);
      return;
    }
    if (event.key === "Home" && open) {
      event.preventDefault();
      setActiveIndex(0);
      return;
    }
    if (event.key === "End" && open) {
      event.preventDefault();
      setActiveIndex(Math.max(0, visible.length - 1));
      return;
    }
    if (event.key === "Enter") {
      if (open) {
        event.preventDefault();
        commit(activeIndex);
        return;
      }
      // A closed list still honours a typed value that is an option: Enter commits it instead of
      // discarding the operator's typing (or reopening the list to row 0).
      const typed = optionForTypedText();
      if (!typed) return;
      event.preventDefault();
      commit(visible.findIndex((option) => option.value === typed.value));
      return;
    }
    if (event.key === "Escape" && open) {
      // Escape closes the LIST and must not reach a dialog behind it: an operator dismissing a
      // username suggestion would otherwise also dismiss the sign-in surface they are standing on.
      event.preventDefault();
      event.stopPropagation();
      setOpen(false);
      return;
    }
    if (event.key === "Tab") setOpen(false);
  }

  const activeOption = visible[activeIndex];
  const activeId = activeOption ? `${listId}-option-${activeIndex}` : undefined;

  return (
    <div className={cx("ui-field", "ui-combobox", className)} ref={containerRef}>
      {/* One shared header row (`FieldHeader`), so this primitive and `Input` cannot drift. */}
      <FieldHeader label={label} help={help} inputId={inputId} />

      <input
        ref={inputRef}
        id={inputId}
        className={cx("ui-input", "ui-input--md", invalid && "ui-input--invalid")}
        role="combobox"
        autoComplete="off"
        aria-expanded={open}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={open ? activeId : undefined}
        aria-describedby={hintId}
        aria-invalid={invalid || undefined}
        placeholder={placeholder}
        disabled={disabled}
        value={value}
        onChange={(event) => {
          onValueChange(event.target.value);
          openList();
          setActiveIndex(0);
        }}
        onFocus={() => openList()}
        // A click re-opens a list Escape closed.  The field is already focused by then, so `onFocus`
        // cannot fire again and the operator would otherwise have to click away and back to
        // re-engage the picker.
        onClick={() => openList()}
        onKeyDown={handleKeyDown}
      />

      {open ? (
        <ul className="ui-combobox__list" id={listId} role="listbox" aria-label={listboxLabel ?? label}>
          {visible.length === 0 ? (
            <li className="ui-combobox__empty" role="presentation">
              {emptyMessage}
            </li>
          ) : (
            visible.map((option, index) => (
              <li
                key={option.value}
                id={`${listId}-option-${index}`}
                role="option"
                aria-selected={option.value === selectedValue}
                className={cx(
                  "ui-combobox__option",
                  index === activeIndex && "ui-combobox__option--active",
                )}
                // The press keeps focus in the field (`preventDefault` on mousedown) and the
                // choice commits on `click` — the same press that started on the option ends on
                // it, so no trailing click can land on the input and re-open the list.
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => commit(index)}
                onMouseEnter={() => setActiveIndex(index)}
              >
                <span className="ui-combobox__label">{option.label}</span>
                {option.hint ? <span className="ui-hint">{option.hint}</span> : null}
              </li>
            ))
          )}
        </ul>
      ) : null}

      {hint ? (
        <p className="ui-hint" id={hintId}>
          {hint}
        </p>
      ) : null}
    </div>
  );
}

export default Combobox;
