import Layout from '@theme/Layout';
import Link from '@docusaurus/Link';
import useDocusaurusContext from '@docusaurus/useDocusaurusContext';
import type {ReactNode} from 'react';
import PathCard from '../components/PathCard';
import styles from './index.module.css';

/**
 * Custom React landing page for the embedded documentation site.
 *
 * It exists so a reader who opens the docs window (or the `docs/` route) sees the
 * two documentation paths laid out as equal, first-class surfaces instead of the
 * bare Docusaurus start page.  The page reads its identity from `siteConfig`
 * (`docusaurus.config.ts`), so no product name is typed into a view.
 *
 * Styling: `index.module.css` composes the maritime tokens from
 * `src/css/tokens.css` — the same values the desktop application renders with.
 */
export default function Home(): ReactNode {
  const {siteConfig} = useDocusaurusContext();

  return (
    <Layout title="Overview" description={siteConfig.tagline}>
      <main className={styles.page}>
        <section className={styles.hero}>
          <span className={styles.mark} aria-hidden="true">
            ⚓
          </span>
          <h1 className={styles.title}>{siteConfig.title}</h1>
          <p className={styles.tagline}>{siteConfig.tagline}</p>
          <div className={styles.badges}>
            <span className={styles.badge}>Offline bundle</span>
            <span className={styles.badge}>Rust-owned filesystem</span>
            <span className={styles.badge}>Watermelon UI tokens</span>
          </div>
          <div className={styles.actions}>
            <Link className={styles.primaryAction} to="/user-help/">
              Start with User Help
            </Link>
            <Link className={styles.secondaryAction} to="/technical/">
              Read the Technical Documentation
            </Link>
          </div>
        </section>

        <section className={styles.paths}>
          <PathCard
            eyebrow="Path 1"
            title="User Help"
            description="Task-first guidance for the person at the workstation: first run, the dashboard, preferences, and what to do when something misbehaves."
            to="/user-help/"
            cta="Open User Help"
            entries={[
              {label: 'Getting started', to: '/user-help/getting-started/'},
              {label: 'Using the dashboard', to: '/user-help/using-the-dashboard/'},
              {label: 'Reading the log files', to: '/user-help/support/diagnostics/'},
            ]}
          />
          <PathCard
            eyebrow="Path 2"
            title="Technical Documentation"
            description="How the product is built and why: the native runtime, the guarded IPC bridge, runtime-spawned windows, and the guardrails an extension has to respect."
            to="/technical/"
            cta="Open Technical Documentation"
            entries={[
              {label: 'Architecture overview', to: '/technical/architecture/overview/'},
              {label: 'Multi-window runtime', to: '/technical/architecture/multi-window/'},
              {label: 'Embedding documentation', to: '/technical/guides/embedding-documentation/'},
              {label: 'Dynamic port binding', to: '/technical/guides/dynamic-port-binding/'},
            ]}
          />
        </section>

        <section className={styles.facts}>
          <div className={styles.fact}>
            <span className={styles.factLabel}>Offline by construction</span>
            <p className={styles.factDetail}>
              Pages, styles and code highlighting are compiled into the desktop
              binary. No server, no CDN, no analytics, no external fonts — the
              documentation opens the same way with the network cable unplugged.
            </p>
          </div>
          <div className={styles.fact}>
            <span className={styles.factLabel}>One origin with the app</span>
            <p className={styles.factDetail}>
              The site is namespaced under <code>/docs/</code> and served by the
              same asset handler as the application UI, so it loads inside its own
              native window instead of a browser tab.
            </p>
          </div>
          <div className={styles.fact}>
            <span className={styles.factLabel}>Source beside the code</span>
            <p className={styles.factDetail}>
              Markdown lives in <code>docs-site/docs/user-help</code> and{" "}
              <code>docs-site/docs/technical</code>. Drop a file in either folder
              and it appears in that path&apos;s sidebar.
            </p>
          </div>
        </section>
      </main>
    </Layout>
  );
}
