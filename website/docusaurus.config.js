// @ts-check
const {themes} = require('prism-react-renderer');

const repository = 'https://github.com/shftwst/faff';

/** @type {import('@docusaurus/types').Config} */
const config = {
  title: 'faff',
  tagline: 'An agentic software factory',
  url: 'https://shftwst.github.io',
  baseUrl: '/faff/',
  organizationName: 'shftwst',
  projectName: 'faff',
  onBrokenLinks: 'throw',
  markdown: {
    format: 'md',
    hooks: {onBrokenMarkdownLinks: 'throw'},
  },
  presets: [
    [
      'classic',
      /** @type {import('@docusaurus/preset-classic').Options} */
      ({
        docs: {
          path: '../docs',
          routeBasePath: '/',
          include: ['guide/**/*.md', 'concept/**/*.md', 'reference/GLOSSARY.md'],
          sidebarPath: require.resolve('./sidebars.js'),
          editUrl: repository + '/edit/main/docs/',
        },
        blog: false,
        theme: {customCss: require.resolve('./src/css/custom.css')},
      }),
    ],
  ],
  plugins: [
    [
      '@docusaurus/plugin-client-redirects',
      {
        redirects: [
          {to: '/guide/intro', from: '/guide'},
          {to: '/concept/intro', from: '/concept'},
        ],
      },
    ],
  ],
  themeConfig:
    /** @type {import('@docusaurus/preset-classic').ThemeConfig} */
    ({
      navbar: {
        title: 'faff',
        items: [
          {to: '/tutorials', label: 'Tutorials', position: 'left'},
          {to: '/how-to', label: 'How-to guides', position: 'left'},
          {to: '/reference', label: 'Reference', position: 'left'},
          {to: '/concept/intro', label: 'Explanation', position: 'left'},
          {href: repository, label: 'GitHub', position: 'right'},
        ],
      },
      footer: {
        links: [
          {
            title: 'Use faff',
            items: [
              {label: 'Documentation', to: '/guide/intro'},
              {label: 'Set up the factory', to: '/guide/setup'},
              {label: 'Review a run', to: '/guide/inspect-a-run'},
            ],
          },
          {
            title: 'Check a decision',
            items: [
              {label: 'Commissaire', to: '/concept/execution-and-governance'},
              {label: 'Signatures and evidence', to: '/guide/verify-run-evidence'},
              {label: 'Published results', to: '/concept/evidence'},
            ],
          },
          {
            title: 'Project',
            items: [
              {label: 'Source', href: repository},
              {label: 'Contribute', href: repository + '/blob/main/CONTRIBUTING.md'},
              {label: 'Report a vulnerability', href: repository + '/blob/main/SECURITY.md'},
            ],
          },
        ],
      },
      prism: {theme: themes.github, darkTheme: themes.dracula},
    }),
};

module.exports = config;
