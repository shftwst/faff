import React, {useState} from 'react';
import Link from '@docusaurus/Link';
import Layout from '@theme/Layout';

const modes = {
  Automated: {
    summary: 'Agents can challenge a design, build changes in parallel and merge under your rules. Questions that need you go back on the ticket.',
    decision: 'Choose the work, set a budget and say which checks must pass before a merge.',
    followUp: 'Trace a merge to the evidence in Git. In governed runs, verify the signed permission to merge.',
    link: 'Run one ticket',
    to: '/guide/unattended#run-one-ticket',
  },
  Interactive: {
    summary: 'Work through a change with your agent. Review the specification together and resolve design questions during the build.',
    decision: 'Confirm the scope and decide whether to merge the reviewed change.',
    followUp: 'Compare the acceptance criteria with the tests and the proposed diff.',
    link: 'Work through a change',
    to: '/guide/walkthroughs',
  },
};

const sections = [
  {
    title: 'Tutorials',
    links: [
      ['Inspect a recorded run', '/guide/first-run'],
      ['Build interactively', '/guide/walkthroughs'],
      ['Try a signed decision', '/guide/commissaire-tutorial'],
    ],
  },
  {
    title: 'How-to guides',
    links: [
      ['Connect a reviewer', '/guide/setup#choose-a-reviewer'],
      ['Run one ticket', '/guide/unattended#run-one-ticket'],
      ['Verify run evidence', '/guide/verify-run-evidence'],
    ],
  },
  {
    title: 'Reference',
    links: [
      ['Factory settings', '/guide/configuration#factory-settings'],
      ['Skills and slots', '/guide/skills'],
      ['CLI commands', '/guide/cli'],
    ],
  },
  {
    title: 'Explanation',
    links: [
      ['How the factory works', '/concept/what-is-faff'],
      ['Who can approve a change?', '/concept/execution-and-governance'],
      ['Why a finished run needs you', '/guide/run-outcomes'],
    ],
  },
];

function DeliveryModes() {
  const [mode, setMode] = useState('Automated');
  const selected = modes[mode];
  return (
    <section className="deliveryModes" aria-labelledby="modes-heading">
      <h2 id="modes-heading">How work runs</h2>
      <div className="modeChoices" role="group" aria-label="Compare delivery modes">
        {Object.keys(modes).map(key => (
          <button key={key} type="button" aria-pressed={mode === key}
            onClick={() => setMode(key)}>{key}</button>
        ))}
      </div>
      <div aria-live="polite" aria-atomic="true">
        <p className="modeSummary">{selected.summary}</p>
        <dl>
          <dt>You decide</dt><dd>{selected.decision}</dd>
          <dt>You check</dt><dd>{selected.followUp}</dd>
        </dl>
        <Link to={selected.to}>{selected.link} <span aria-hidden="true">→</span></Link>
      </div>
    </section>
  );
}

export default function Home() {
  return (
    <Layout title="Agentic software factory"
      description="Delegate software delivery to agents. Keep control of product goals, decide which changes can merge and trace the decisions behind them in Git.">
      <main className="factoryHome">
        <div className="homeIntro">
          <section aria-labelledby="home-title">
            <p className="homeLabel">faff</p>
            <h1 id="home-title">An agentic<br />software factory</h1>
            <p className="homeSummary">
              You should be able to stop watching your agents and
              still answer for what they ship.
            </p>
            <p className="homeSummary">
              You set the product goals. faff coordinates planning,
              implementation and review. See
              {' '}<Link to="/guide/harness-support">what your agent harness can run</Link>
              {' '}and how to <Link to="/concept/governing-principles#what-survives-the-session">trace a decision in Git</Link>.
            </p>
            <div className="homeActions">
              <Link className="homeStart" to="/guide/setup">Set up the factory</Link>
              <Link to="/concept/intro#the-ideas-behind-faff">The ideas behind faff <span aria-hidden="true">→</span></Link>
            </div>
          </section>
          <DeliveryModes />
        </div>
        <section className="readingList" aria-labelledby="browse-heading">
          <div className="readingTitle">
            <h2 id="browse-heading">Documentation</h2>
            <Link to="/guide/intro">All pages <span aria-hidden="true">→</span></Link>
          </div>
          <div className="readingGroups">
            {sections.map(({title, links}) => (
              <div key={title}>
                <h3>{title}</h3>
                <ul>
                  {links.map(([text, to]) => <li key={to}><Link to={to}>{text}</Link></li>)}
                </ul>
              </div>
            ))}
          </div>
        </section>
      </main>
    </Layout>
  );
}
