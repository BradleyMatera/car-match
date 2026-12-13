import { V2Header, V2Footer } from './Chrome';

// Auth grid shared by login/signup/reset/verify — artwork crop + form column.
const AuthShell = ({ pic, children, footnote }) => (
  <div className="v2 v2-flat">
    <V2Header />
    <main className="v2-main">
      <div className="v2-authgrid">
        <div className={`v2-pic v2-p${pic}`} role="img" aria-label="Workshop photography" />
        <div>
          <span className="v2-eyebrow">Member access</span>
          {children}
          {footnote}
        </div>
      </div>
    </main>
    <V2Footer />
  </div>
);

export default AuthShell;
