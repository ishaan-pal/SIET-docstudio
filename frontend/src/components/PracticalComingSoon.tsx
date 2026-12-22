import { ArrowLeft, FlaskConical } from "lucide-react";

function LabBuddy() {
  return (
    <svg className="pcs-buddy" viewBox="0 0 160 170" role="img" aria-labelledby="pcs-buddy-title">
      <title id="pcs-buddy-title">A cheerful paper character holding a lab flask</title>
      <g className="pcs-bubbles" aria-hidden="true">
        <circle cx="128" cy="58" r="4" />
        <circle cx="136" cy="44" r="3" />
        <circle cx="126" cy="30" r="2.4" />
      </g>
      <g className="pcs-body">
        <path className="pcs-sheet" d="M28 22h70l22 22v104a8 8 0 0 1-8 8H28a8 8 0 0 1-8-8V30a8 8 0 0 1 8-8z" />
        <path className="pcs-fold" d="M98 22v16a6 6 0 0 0 6 6h16z" />
        <line className="pcs-margin" x1="36" y1="30" x2="36" y2="148" />
        <g className="pcs-eyes">
          <ellipse cx="56" cy="84" rx="5" ry="6.5" />
          <ellipse cx="86" cy="84" rx="5" ry="6.5" />
        </g>
        <circle className="pcs-shine" cx="58" cy="81" r="1.7" />
        <circle className="pcs-shine" cx="88" cy="81" r="1.7" />
        <ellipse className="pcs-cheek" cx="46" cy="98" rx="6.5" ry="4" />
        <ellipse className="pcs-cheek" cx="96" cy="98" rx="6.5" ry="4" />
        <path className="pcs-smile" d="M62 98q9 9 18 0" />
        <line className="pcs-text" x1="46" y1="122" x2="98" y2="122" />
        <line className="pcs-text" x1="46" y1="132" x2="84" y2="132" />
      </g>
      <g className="pcs-flask">
        <path className="pcs-glass" d="M118 72h16v14l14 26a6 6 0 0 1-5.3 9h-33.4a6 6 0 0 1-5.3-9l14-26z" />
        <path className="pcs-liquid" d="M110 104h32l4.5 8.5a3.5 3.5 0 0 1-3.1 5.5h-34.8a3.5 3.5 0 0 1-3.1-5.5z" />
        <line className="pcs-rim" x1="115" y1="72" x2="137" y2="72" />
      </g>
    </svg>
  );
}

export function PracticalComingSoon({ onBack }: { onBack: () => void }) {
  return (
    <main className="document-home document-pending-home">
      <div className="document-home-inner">
        <header className="document-home-header">
          <div className="brand-lockup">
            <div className="brand-mark">S</div>
            <div><strong>SIET Studio</strong><span>DOCUMENT WORKSPACE</span></div>
          </div>
          <button type="button" className="document-home-back" onClick={onBack}><ArrowLeft size={15} /> All document types</button>
        </header>

        <section className="document-pending-card pcs-card" aria-labelledby="pcs-heading">
          <LabBuddy />
          <div className="pcs-copy">
            <span className="pcs-badge"><FlaskConical size={14} aria-hidden="true" /> Coming soon</span>
            <h1 id="pcs-heading">Practical File is still in the lab</h1>
            <p>
              We&apos;re mixing the experiments, aims, procedures and output tables into a proper SIET practical file workspace.
              It&apos;ll be ready shortly. Until then, project reports, seminar reports and synopses are fully available.
            </p>
            <button type="button" className="document-pending-action" onClick={onBack}><ArrowLeft size={15} /> Choose another document</button>
          </div>
        </section>
      </div>
    </main>
  );
}
