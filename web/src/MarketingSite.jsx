import './marketing.css';

const features = [
  {
    number: '01',
    title: 'See every quote gap',
    description: 'Bring supplier, package, owner, due date, and next action into one dependable bid-day view.'
  },
  {
    number: '02',
    title: 'Keep follow-ups moving',
    description: 'Turn promises and unanswered requests into scheduled actions your team can actually close.'
  },
  {
    number: '03',
    title: 'Compare with context',
    description: 'Review received pricing alongside taxes, freight, installation, delivery terms, and exclusions.'
  },
  {
    number: '04',
    title: 'Give suppliers a clear path',
    description: 'Invite suppliers to their own portal to acknowledge an RFQ and send pricing and documents.'
  },
  {
    number: '05',
    title: 'Find the right suppliers',
    description: 'Match project scopes to supplier catalogs and service areas, or choose vendors manually.'
  },
  {
    number: '06',
    title: 'Approve before you report',
    description: 'Review supplier revisions, approve complete pricing, and export a clean PDF or CSV project report.'
  }
];

function ProductMark() {
  return <span className="marketing-mark" aria-hidden="true">
    <svg viewBox="0 0 32 32" fill="none">
      <path d="m8 17 5 5L25 9" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M5 13a11 11 0 0 1 18.2-7.9L26 8" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  </span>;
}

function Brand({ footer = false }) {
  return <a className={footer ? 'marketing-brand marketing-brand-footer' : 'marketing-brand'} href="/" aria-label="QuoteFlow home">
    <ProductMark />
    <span>Quote<span className="marketing-brand-accent">Flow</span></span>
  </a>;
}

function DashboardPreview() {
  return <div className="preview-frame" aria-label="Illustrative QuoteFlow dashboard preview">
    <div className="preview-toolbar">
      <div className="preview-window-dots"><i /><i /><i /></div>
      <span>QUOTEFLOW / BID READINESS</span>
      <span className="preview-live"><i /> SAMPLE</span>
    </div>
    <div className="preview-content">
      <div className="preview-heading">
        <div><span className="preview-kicker">ACTIVE BID · SAMPLE DATA</span><h2>Riverside Medical Center</h2><p>Bid submission · Dec 19</p></div>
        <span className="preview-deadline">13 DAYS LEFT</span>
      </div>
      <div className="preview-metrics">
        <div><span>Supplier responses</span><strong>40</strong><small>Across 10 packages</small></div>
        <div><span>Quotes received</span><strong>26</strong><small>Verified pricing</small></div>
        <div className="preview-metric-risk"><span>Still outstanding</span><strong>14</strong><small>Follow-up required</small></div>
      </div>
      <div className="preview-table">
        <div className="preview-table-head"><span>SUPPLIER / PACKAGE</span><span>STATUS</span><span>DUE</span><span>OWNER</span></div>
        <div className="preview-table-row"><span><i className="preview-supplier-icon">N</i><b>Northstar Supply</b><small>HVAC equipment</small></span><em className="preview-status preview-status-promise">PROMISED</em><span>Dec 16</span><span>Jordan Lee</span></div>
        <div className="preview-table-row"><span><i className="preview-supplier-icon preview-icon-gold">S</i><b>Summit Building Products</b><small>Structural steel</small></span><em className="preview-status">SENT</em><span>Dec 17</span><span>Casey Nguyen</span></div>
        <div className="preview-table-row"><span><i className="preview-supplier-icon preview-icon-blue">E</i><b>Evergreen Industrial</b><small>Fire protection</small></span><em className="preview-status preview-status-critical">CRITICAL</em><span>Dec 17</span><span>Alex Morgan</span></div>
      </div>
      <div className="preview-note"><span className="preview-note-mark">!</span><span><b>Promises stay outstanding.</b> Only recorded supplier quotations count as received.</span></div>
    </div>
  </div>;
}

export default function MarketingSite() {
  return <main className="marketing-site">
    <header className="marketing-header">
      <Brand />
      <nav className="marketing-nav" aria-label="Main navigation">
        <a href="#features">Features</a>
        <a href="#workflow">How it works</a>
        <a href="#security">Data separation</a>
        <a href="#pricing">Pricing</a>
      </nav>
      <div className="marketing-header-actions">
        <a className="marketing-login" href="/login">Log in</a>
        <a className="marketing-button marketing-button-small" href="/signup">Create an account <span>— Explore for free</span></a>
      </div>
    </header>

    <section className="marketing-hero">
      <div className="marketing-hero-copy">
        <p className="marketing-eyebrow"><span /> BUILT FOR CONSTRUCTION ESTIMATING TEAMS</p>
        <h1>Know where every quote stands <em>before bid day.</em></h1>
        <p className="marketing-hero-description">QuoteFlow brings supplier responses, follow-ups, and bid-day gaps into one clear workspace, so your team can focus on the work that moves the number.</p>
        <div className="marketing-hero-actions">
          <a className="marketing-button" href="/signup">Create your free account <span aria-hidden="true">→</span></a>
          <a className="marketing-text-link" href="#features">Explore the platform <span aria-hidden="true">↓</span></a>
        </div>
        <div className="marketing-reassurance"><span><i>✓</i> Free during launch</span><span><i>✓</i> No credit card</span><span><i>✓</i> Set up your own workspace</span></div>
      </div>
      <div className="marketing-hero-visual"><DashboardPreview /></div>
    </section>

    <section className="marketing-outcomes" aria-label="QuoteFlow outcomes">
      <div><span className="outcome-symbol">01</span><span><b>One quote log</b><small>Supplier responses in one view</small></span></div>
      <div><span className="outcome-symbol">02</span><span><b>Clear ownership</b><small>Every follow-up has a next step</small></span></div>
      <div><span className="outcome-symbol">03</span><span><b>Supplier portal</b><small>Give vendors a direct response path</small></span></div>
      <div><span className="outcome-symbol">04</span><span><b>Private workspace</b><small>Your company data stays yours</small></span></div>
    </section>

    <section className="marketing-section marketing-features" id="features">
      <div className="marketing-section-heading">
        <p className="marketing-eyebrow">THE QUOTEFLOW WORKSPACE</p>
        <h2>From quote chase to bid-day clarity.</h2>
        <p>Less hunting through inboxes. More confidence in what is covered, what is missing, and what happens next.</p>
      </div>
      <div className="marketing-feature-grid">
        {features.map((feature) => <article className="marketing-feature-card" key={feature.number}>
          <span className="feature-number">{feature.number}</span>
          <span className="feature-rule" />
          <h3>{feature.title}</h3>
          <p>{feature.description}</p>
        </article>)}
      </div>
    </section>

    <section className="marketing-workflow" id="workflow">
      <div className="workflow-copy">
        <p className="marketing-eyebrow">A PRACTICAL WORKFLOW</p>
        <h2>Know the next move, not just the latest status.</h2>
        <p>QuoteFlow is designed around the daily rhythm of estimating and procurement: request pricing, track the promise, follow up, then compare the quote that came back.</p>
        <a className="marketing-text-link" href="/signup">Start your free workspace <span aria-hidden="true">→</span></a>
      </div>
      <ol className="workflow-steps">
        <li><span>1</span><div><b>Build your bid quote log</b><p>Add packages, suppliers, owners, requested dates, and the details vendors need to price the work.</p></div></li>
        <li><span>2</span><div><b>Keep every follow-up visible</b><p>Record supplier activity, schedule the next action, and surface overdue or critical gaps.</p></div></li>
        <li><span>3</span><div><b>Compare and approve</b><p>Review supplier revisions, compare charges and exclusions, and approve quotations with your estimating team.</p></div></li>
        <li><span>4</span><div><b>Export the approved report</b><p>Generate clean PDF and CSV project reports after every RFQ item has an approved quotation.</p></div></li>
      </ol>
    </section>

    <section className="marketing-access-section" id="security">
      <div className="access-copy">
        <p className="marketing-eyebrow">BUILT FOR YOUR COMPANY</p>
        <h2>Your team’s bids belong to your team.</h2>
        <p>Each contractor signup creates a separate company workspace. Supplier profiles can be discovered across QuoteFlow, while each supplier only sees its own assigned RFQs and quotes.</p>
      </div>
      <div className="access-points">
        <div><span>01</span><p><b>Separate company workspaces</b><small>Bids, suppliers, quote activity, and team access are scoped to the signed-in organization.</small></p></div>
        <div><span>02</span><p><b>Role-aware team access</b><small>Invite estimators, procurement teammates, managers, and suppliers with purpose-specific access.</small></p></div>
        <div><span>03</span><p><b>Supplier-specific portal</b><small>Suppliers see their assigned requests, not your internal notes, plugs, or other vendors’ quotes.</small></p></div>
      </div>
    </section>

    <section className="marketing-pricing" id="pricing">
      <div className="pricing-copy">
        <p className="marketing-eyebrow">LAUNCH PRICING</p>
        <h2>Start free. Build a better bid day.</h2>
        <p>QuoteFlow has just launched. Explore the platform and set up your company workspace at no cost while we introduce the product.</p>
      </div>
      <article className="pricing-card">
        <div className="pricing-card-top"><span>QUOTE FLOW · LAUNCH ACCESS</span><span className="pricing-badge">FREE FOR NOW</span></div>
        <p className="pricing-price"><strong>$0</strong><span>during launch</span></p>
        <p className="pricing-card-copy">No credit card required to create an account and explore QuoteFlow.</p>
        <ul><li>Bid and supplier quote tracking</li><li>Follow-ups, owners, and due dates</li><li>Supplier catalog and service-area matching</li><li>Quote comparison, approvals, and documented plugs</li><li>Approved project reports in PDF and CSV</li><li>Team invitations and supplier portal</li><li>A separate company workspace</li></ul>
        <a className="marketing-button pricing-cta" href="/signup">Create an account — Explore for free <span aria-hidden="true">→</span></a>
        <small>We’ll communicate any future pricing changes before they take effect.</small>
      </article>
    </section>

    <section className="marketing-final-cta">
      <div><p className="marketing-eyebrow">YOUR NEXT BID STARTS HERE</p><h2>Get every supplier response in view.</h2><p>Create your company workspace and explore QuoteFlow for free during launch.</p></div>
      <a className="marketing-button marketing-button-light" href="/signup">Create your free account <span aria-hidden="true">→</span></a>
    </section>

    <footer className="marketing-footer">
      <Brand footer />
      <p>Supplier quote accountability for construction estimating teams.</p>
      <div><a href="#features">Features</a><a href="#pricing">Pricing</a><a href="/login">Log in</a><a href="/signup">Create account</a></div>
      <small>© {new Date().getFullYear()} QuoteFlow. Free during launch.</small>
    </footer>
  </main>;
}
