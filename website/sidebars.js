// @ts-check
/** @type {import('@docusaurus/plugin-content-docs').SidebarsConfig} */
const sidebars = {
  docs: [
    'guide/intro',
    {
      type: 'category',
      label: 'Tutorials',
      link: {type: 'generated-index', slug: '/tutorials', title: 'Tutorials',
        description: 'Try a factory run, work through a ticket or inspect a signed decision.'},
      collapsed: false,
      items: [
        'guide/first-run',
        'guide/walkthroughs',
        'guide/commissaire-tutorial',
      ],
    },
    {
      type: 'category',
      label: 'How-to guides',
      link: {type: 'generated-index', slug: '/how-to', title: 'How-to guides',
        description: 'Set up a project, delegate a change or follow up on the result.'},
      collapsed: false,
      items: [
        'guide/setup',
        'guide/adopting-by-change-class',
        'guide/unattended',
        'guide/inspect-a-run',
        'guide/self-hosted-rig',
        'guide/governance-check',
        'guide/verify-run-evidence',
        'guide/change-a-skill',
        'guide/commissaire-reuse',
        'guide/governor-on-fly',
      ],
    },
    {
      type: 'category',
      label: 'Reference',
      link: {type: 'generated-index', slug: '/reference', title: 'Reference',
        description: 'Look up a default, command, supported environment or term.'},
      items: [
        'guide/configuration',
        'guide/skills',
        'guide/cli',
        'guide/harness-support',
        'reference/GLOSSARY',
        'concept/positioning-and-language',
      ],
    },
    {
      type: 'category',
      label: 'Explanation',
      items: [
        'concept/intro',
        'concept/what-is-faff',
        'concept/levels',
        'concept/governing-principles',
        'concept/execution-and-governance',
        'guide/run-outcomes',
        'guide/architecture',
        'concept/evidence',
      ],
    },
  ],
};
module.exports = sidebars;
