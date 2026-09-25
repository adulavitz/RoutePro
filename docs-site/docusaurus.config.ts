import type {Config} from '@docusaurus/types';
import type * as Preset from '@docusaurus/preset-classic';
import {themes as prismThemes} from 'prism-react-renderer';

/**
 * Docusaurus configuration for the EMBEDDED offline documentation site.
 *
 * This is not a second product — it is the documentation subsystem of the desktop
 * application. `npm run docs:build` (scripts/docs-build.mjs) runs
 * `docusaurus build` and copies `build/**` into `../public/docs`, which Vite
 * copies into `dist/docs`, which Tauri embeds into the binary. The Rust module
 * `src-tauri/src/docs_window.rs` then opens it in its own independent
 * `WebviewWindow` — offline, with no server and no network access.
 *
 * Two decisions here are load-bearing, and both are about that packaging:
 *
 *   1. `baseUrl: '/docs/'` — the site is served from the *same origin* as the
 *      application (`http://tauri.localhost` packaged, `http://localhost:1420`
 *      in dev), so every emitted asset URL must be namespaced under `/docs/`.
 *      Tauri's asset handler (tauri 2.11 `AppManager::get_asset`) resolves the
 *      request path as-is, then `<path>.html`, then `<path>/index.html`, so a
 *      request for `docs/` serves `docs/index.html` **while the browser's
 *      pathname stays `/docs/`** — which is exactly the route Docusaurus's
 *      router expects. That is why the window URL keeps its trailing slash.
 *
 *   2. `trailingSlash: true` — every route is emitted as `<route>/index.html`,
 *      which is what makes the directory-index fallback above resolve, and what
 *      makes a reload (Ctrl+R) on a deep page work in the packaged webview.
 *
 * The site is deliberately self-contained: no Algolia search, no analytics, no
 * external fonts, no CDN assets. `@docusaurus/plugin-sitemap` is off because a
 * sitemap is meaningless for a bundle that is never crawled.
 */
const config: Config = {
  title: 'Tauri Master Template',
  tagline: 'Product documentation, bundled inside the desktop application.',
  favicon: 'img/favicon.svg',

  // Only used to build absolute metadata URLs. Tauri's own asset origin is the
  // host that serves the embedded front end in a packaged build.
  url: 'http://tauri.localhost',
  baseUrl: '/docs/',

  organizationName: 'tauri-master-template',
  projectName: 'tauri-master-template',

  // Emit `<route>/index.html` for every page (see note 2 above).
  trailingSlash: true,
  // A broken internal link is a build failure, not a shipped 404.
  onBrokenLinks: 'throw',

  i18n: {
    defaultLocale: 'en',
    locales: ['en'],
  },

  presets: [
    [
      'classic',
      {
        docs: {
          path: 'docs',
          // `routeBasePath: '/'` puts the documentation tree at the site root, so
          // the emitted routes are `user-help/**` and `technical/**` — which, under
          // `baseUrl: '/docs/'`, are exactly `/docs/user-help/**` and
          // `/docs/technical/**`.  (Leaving the default `routeBasePath: 'docs'`
          // would double the segment: `/docs/docs/user-help/…`.)
          //
          // Both paths therefore share one docs instance with two independent
          // sidebar trees (sidebars.ts).  Keeping a single instance avoids the
          // documented multi-instance caveat that a non-default instance is not
          // reachable from the `useDocsVersion`-style theme hooks.
          routeBasePath: '/',
          sidebarPath: './sidebars.ts',
          breadcrumbs: true,
          showLastUpdateTime: false,
          // No repository link: the docs ship offline and an "edit this page"
          // affordance pointing at a stranger's fork would be a lie.
          editUrl: undefined,
        },
        blog: false,
        sitemap: false,
        theme: {
          // Token sheet first (Rule 7: it owns the raw values), then the chrome
          // that consumes it.
          customCss: ['./src/css/tokens.css', './src/css/custom.css'],
        },
      } satisfies Preset.Options,
    ],
  ],

  themeConfig: {
    image: 'img/logo.svg',
    colorMode: {
      // Maritime dark is the product default; the switch stays available because
      // the token sheet carries a light remap of the same variable names.
      defaultMode: 'dark',
      disableSwitch: false,
      respectPrefersColorScheme: false,
    },
    navbar: {
      title: 'Tauri Master Template',
      logo: {
        alt: 'Anchor mark',
        src: 'img/logo.svg',
      },
      items: [
        {
          type: 'docSidebar',
          sidebarId: 'userHelpSidebar',
          position: 'left',
          label: 'User Help',
        },
        {
          type: 'docSidebar',
          sidebarId: 'technicalSidebar',
          position: 'left',
          label: 'Technical',
        },
        {to: '/', label: 'Overview', position: 'right'},
      ],
    },
    footer: {
      style: 'dark',
      links: [
        {
          title: 'User Help',
          items: [
            {label: 'Getting started', to: '/user-help/getting-started'},
            {label: 'Reading the log files', to: '/user-help/support/diagnostics'},
          ],
        },
        {
          title: 'Technical',
          items: [
            {label: 'Architecture overview', to: '/technical/architecture/overview'},
            {
              label: 'Embedding this documentation',
              to: '/technical/guides/embedding-documentation',
            },
          ],
        },
      ],
      copyright: 'Built into the application — offline, no server required.',
    },
    prism: {
      theme: prismThemes.oneLight,
      darkTheme: prismThemes.oneDark,
      additionalLanguages: ['rust', 'bash', 'toml', 'json', 'powershell'],
    },
    tableOfContents: {
      minHeadingLevel: 2,
      maxHeadingLevel: 3,
    },
  } satisfies Preset.ThemeConfig,
};

export default config;
