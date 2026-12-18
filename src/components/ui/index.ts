/**
 * Watermelon UI — the curated component set (Rule 7).
 *
 * Import UI from this barrel only:
 *   import { Button, Card, Toast } from "./components/ui";
 *
 * Adding a component here is an architecture change: the inventory below is the
 * approved vocabulary listed in `MASTER_GUARDRAILS.md` Rule 7,
 * `.cline/rules/tauri-standards.md` Rule 7 and `.cline/rules/ui-standards.md`
 * (which also tabulates where each control is mounted), and all of them must be
 * updated in the same change.
 *
 * The set: `Button`, `Input`, `Textarea`, `Slider`, `Combobox`, `Switch` / `SwitchControl`,
 * `Toggle` / `ToggleList`, `RadioGroup`, `Checkbox` (+ its `boxed` tile),
 * `Card` / `CardHeader` / `CardBody` / `CardFooter`, `Badge` (+ its `glow` halo),
 * `Modal` (+ `inert` for stacked dialogs), `Popover` (the anchored disclosure),
 * `Progress` (the native `<progress>` completion meter), `Spinner` (the
 * indeterminate activity mark), `Toast` / `ToastRegion` / `useToasts`, `cx`.
 *
 * `FieldHeader` is deliberately NOT exported: it is the shared label/help row
 * `Input`, `Textarea` and `Combobox` compose, not a control a view builds from.
 *
 * Styling lives in `./ui.css` and may reference `src/styles/theme.css` tokens
 * exclusively — never raw colours, radii or one-off layout values.
 */

export { cx, type ClassValue } from "./cx";

export { Button, type ButtonAlign, type ButtonProps, type ButtonRadius, type ButtonSize, type ButtonVariant } from "./Button";
export { Input, type InputProps, type InputSize } from "./Input";
export { Textarea, type TextareaProps } from "./Textarea";
export { Slider, type SliderProps } from "./Slider";
export {
  Switch,
  SwitchControl,
  type SwitchControlProps,
  type SwitchProps,
} from "./Switch";
export { Toggle, ToggleList, type ToggleListProps, type ToggleProps } from "./Toggle";
export { RadioGroup, type RadioGroupProps, type RadioOption } from "./Radio";
export { Checkbox, type CheckboxProps } from "./Checkbox";
export { Combobox, type ComboboxOption, type ComboboxProps } from "./Combobox";
export {
  Card,
  CardBody,
  CardFooter,
  CardHeader,
  type CardElement,
  type CardHeaderProps,
  type CardPadding,
  type CardProps,
  type CardSectionProps,
  type CardVariant,
} from "./Card";
export { Badge, type BadgeProps, type BadgeVariant } from "./Badge";
export { Modal, type ModalProps, type ModalSize } from "./Modal";
export { Popover, type PopoverProps, type PopoverTriggerMode, type PopoverTriggerVariant } from "./Popover";
export { Progress, type ProgressProps, type ProgressVariant } from "./Progress";
export { Spinner, type SpinnerProps, type SpinnerSize } from "./Spinner";
export {
  DEFAULT_TOAST_DURATION_MS,
  Toast,
  ToastRegion,
  useToasts,
  type ToastController,
  type ToastItem,
  type ToastPosition,
  type ToastProps,
  type ToastRegionProps,
  type ToastVariant,
} from "./Toast";

