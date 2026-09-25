import Link from '@docusaurus/Link';
import type {ReactNode} from 'react';
import styles from './PathCard.module.css';

/** One entry point listed inside a path card. */
export interface PathCardEntry {
  label: string;
  /** Route relative to the site root — `@docusaurus/Link` prepends `baseUrl`. */
  to: string;
}

export interface PathCardProps {
  /** Small label above the title, e.g. "Path 1". */
  eyebrow: string;
  title: string;
  description: ReactNode;
  /** Landing route of this documentation path, e.g. `/user-help/`. */
  to: string;
  /** Call-to-action copy for the landing route. */
  cta: string;
  entries: PathCardEntry[];
}

/**
 * One documentation path on the landing page.
 *
 * The landing page ships two of these (User Help, Technical), so the shape of the
 * site's navigation is visible before anything is read.  Styling lives in
 * `PathCard.module.css` and references the maritime tokens only — the same
 * variables the desktop application's windows use, so the docs cannot drift into
 * a second visual language.
 */
export default function PathCard({
  eyebrow,
  title,
  description,
  to,
  cta,
  entries,
}: PathCardProps): ReactNode {
  return (
    <article className={styles.card}>
      <span className={styles.eyebrow}>{eyebrow}</span>
      <h2 className={styles.title}>
        <Link to={to} className={styles.titleLink}>
          {title}
        </Link>
      </h2>
      <p className={styles.description}>{description}</p>
      <ul className={styles.entries}>
        {entries.map((entry) => (
          <li key={entry.to}>
            <Link to={entry.to}>{entry.label}</Link>
          </li>
        ))}
      </ul>
      <Link className={styles.cta} to={to}>
        {cta}
        <span aria-hidden="true"> →</span>
      </Link>
    </article>
  );
}
