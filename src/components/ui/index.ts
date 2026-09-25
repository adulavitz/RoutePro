/**
 * Watermelon UI — the curated component set (Rule 7).
 *
 * Import UI from this barrel only:
 *   import { Button, Card, Toast } from "./components/ui";
 *
 * Adding a component here is an architecture change: the inventory below is the
 * approved vocabulary listed in `MASTER_GUARDRAILS.md` Rule 7 and
 * `.cline/rules/ui-standards.md`, and it must be updated in the same change.
 * Styling lives in `./ui.css` and may reference `src/styles/theme.css` tokens
 * exclusively — never raw colours, radii or one-off layout values.
 */

export { cx, type ClassValue } from "./cx";

export { Button, type ButtonAlign, type ButtonProps, type ButtonRadius, type ButtonSize, type ButtonVariant } from "./Button";
export { Input, type InputProps, type InputSize } from "./Input";
export {
  Switch,
  SwitchControl,
  type SwitchControlProps,
  type SwitchProps,
} from "./Switch";
export { Toggle, ToggleList, type ToggleListProps, type ToggleProps } from "./Toggle";
export { RadioGroup, type RadioGroupProps, type RadioOption } from "./Radio";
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
