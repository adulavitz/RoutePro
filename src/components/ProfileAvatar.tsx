import { cx } from "./ui";

/**
 * Opt-in profile skeleton — the signed-in operator's avatar, wherever the shell draws one.
 *
 * Shipped **unmounted**.  It exists so a rail, a header and a profile menu cannot disagree about
 * what an avatar looks like: one component decides that a resolved `source` is an image and an
 * unresolved one is initials.
 *
 * An avatar is a *presentation*, not a record, so this type is deliberately local rather than in
 * `src/types.ts` (which mirrors Rust records, Rule 3).  A fork whose backend returns something
 * else maps into this shape at the call site.
 *
 * `initials` is normally derived by the caller's records; the component still carries its own
 * fallback rule, because an operator whose avatar read failed — or a window in a bridge-less
 * preview with no backend to ask — must render something a human recognises rather than an empty
 * disc.
 *
 * Rule 7: the disc is the `.avatar__disc` token class from `src/App.css` — a decorative span inside
 * a real `Button`, so only the SHAPE is declared here (the same precedent `.about__image` sets).
 */

/** The resolved avatar: a picture, or the initials to draw, or neither. */
export interface AvatarView {
  /** An image URL (`data:`, an asset URL, or a `blob:` preview).  `null` falls back to initials. */
  source?: string | null;
  /** Pre-computed initials.  Omitted or empty derives them from `fallbackName`. */
  initials?: string | null;
}

/** At most three initials — "Ada Lovelace" → "AL", "Bosun" → "B", "" → "?". */
export function initialsOf(name: string): string {
  const words = name.split(/[\s-]+/).filter((word) => word.length > 0);
  if (words.length === 0) return "?";
  return words
    .slice(0, 3)
    .map((word) => word.charAt(0).toUpperCase())
    .join("");
}

export interface ProfileAvatarProps {
  /** The resolved avatar, or `null` while it is still being read (or could not be). */
  avatar?: AvatarView | null;
  /** The name the fallback initials come from. */
  fallbackName: string;
  /** The rail's 26 px disc, or a dialog header's 40 px one. */
  size?: "sm" | "lg";
  className?: string;
}

export function ProfileAvatar({
  avatar,
  fallbackName,
  size = "sm",
  className,
}: ProfileAvatarProps) {
  const initials = avatar?.initials || initialsOf(fallbackName);
  const hasPicture = Boolean(avatar?.source);

  return (
    <span
      className={cx(
        "avatar__disc",
        hasPicture && "avatar__disc--image",
        size === "lg" && "avatar__disc--lg",
        className,
      )}
      // Decorative: the control around it carries the accessible name, so announcing the initials
      // would say the same thing twice.
      aria-hidden="true"
    >
      {avatar?.source ? (
        <img className="avatar__image" src={avatar.source} alt="" />
      ) : (
        initials
      )}
    </span>
  );
}

export default ProfileAvatar;
