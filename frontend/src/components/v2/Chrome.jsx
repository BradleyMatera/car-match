import { useContext, useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import AuthContext from '../../context/AuthContext';
import Icon from '../Icons';
import NotificationBell from '../NotificationBell';

// Three-slash mark — reuse the reference SVG (inline, currentColor).
export const Mark = ({ width = 43, height = 30 }) => (
  <svg width={width} height={height} viewBox="0 0 43 30" fill="currentColor" aria-hidden="true">
    <path d="M0 25 13 5h8L8 25zm12 0L25 5h7L19 25zm11 0L36 5h7L30 25z" />
  </svg>
);

const NAV_LINKS = [
  ['Events', '/events'],
  ['My garage', '/profile?tab=garage'],
  ['Clubs', '/clubs'],
  ['Forums', '/forums'],
  ['Marketplace', '/marketplace'],
  ['Shops', '/businesses'],
];

const FOOTER_LINKS = [
  ['Events', '/events'],
  ['Journal', '/feed'],
  ['Members', '/members'],
  ['Clubs', '/clubs'],
  ['Forums', '/forums'],
  ['Garage tools', '/vehicle-lookup'],
];

// Shared header for the v2 system: brand lockup, primary nav, real account
// controls (search, bell, feed, members, profile, admin when authorized,
// sign-out), keyboard-accessible mobile collapse with Escape + focus return.
export const V2Header = ({ home = false }) => {
  const { currentUser, logout } = useContext(AuthContext);
  const [open, setOpen] = useState(false);
  const burgerRef = useRef(null);
  const headerRef = useRef(null);
  const navigate = useNavigate();

  useEffect(() => {
    if (!open) return;
    const onKey = (e) => {
      if (e.key === 'Escape') { setOpen(false); burgerRef.current?.focus(); }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open]);

  const close = () => setOpen(false);
  const initials = (currentUser?.name || currentUser?.username || '?')
    .split(/\s+/).map(w => w[0]).join('').slice(0, 2).toUpperCase();

  return (
    <header className={`v2-header${open ? ' open' : ''}`} ref={headerRef}>
      <Link to="/" className="v2-brand" aria-label="CarMatch home">
        <Mark />CarMatch
      </Link>
      <nav className="v2-nav" aria-label="Primary" onClick={close}>
        {NAV_LINKS.map(([label, to]) => <Link key={label} to={to}>{label}</Link>)}
        {currentUser && (
          <>
            <Link className="v2-nav-extra" to="/messages">Inbox</Link>
            <Link className="v2-nav-extra" to="/members">Members</Link>
            <Link className="v2-nav-extra" to="/clubs">Clubs</Link>
            <Link className="v2-nav-extra" to="/feed">Journal</Link>
            {currentUser.role === 'admin' && <Link className="v2-nav-extra" to="/admin">Staff</Link>}
            <button className="v2-nav-signout" onClick={() => { logout(); navigate('/'); }}>Sign out</button>
          </>
        )}
      </nav>
      <div className="v2-links">
        <Link to="/search" aria-label="Search" style={{ display: 'inline-flex' }}><Icon name="search" size={18} /></Link>
        {currentUser ? (
          <>
            <Link to="/messages">Inbox</Link>
            <NotificationBell />
            {currentUser.role === 'admin' && <Link to="/admin">Staff</Link>}
            <Link to="/profile" aria-label="My profile">{initials}</Link>
            <button className="v2-ghost v2-btn v2-signout" style={{ margin: 0 }}
              onClick={() => { logout(); navigate('/'); }}>Sign out</button>
          </>
        ) : (
          <>
            <Link to="/login">Sign in</Link>
            <Link to="/signup" className="v2-join">Join free</Link>
          </>
        )}
        <button className="v2-burger" ref={burgerRef} aria-expanded={open} aria-label="Toggle navigation"
          onClick={() => setOpen(o => !o)}>☰</button>
      </div>
    </header>
  );
};

export const V2Footer = ({ home = false }) => {
  const { currentUser } = useContext(AuthContext);
  return (
  <footer className="v2-footer">
    <Link to="/" className="v2-brand"><Mark />CarMatch</Link>
    <nav className="v2-nav" aria-label="Footer">
      {FOOTER_LINKS.map(([label, to]) => <Link key={label} to={to}>{label}</Link>)}
      {currentUser
        ? <Link to="/profile">My profile　↗</Link>
        : <Link to="/signup">Join free　↗</Link>}
    </nav>
    <div className="v2-meta">
      <span>© 2026 CarMatch</span>
      <a href="#top" onClick={(e) => { e.preventDefault(); window.scrollTo({ top: 0, behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }); }}>Back to top ↑</a>
    </div>
  </footer>
  );
};

// Row primitive used across v2 screens — anchor or button, eyebrow, title,
// meta line, chevron.
export const V2Line = ({ as: As = Link, to, onClick, kicker, title, meta, children }) => (
  <As className="v2-line" to={to} onClick={onClick}>
    <span className="v2-eyebrow">{kicker}</span>
    <span><strong>{title}</strong>{meta ? <p>{meta}</p> : null}{children}</span>
    <span aria-hidden="true">↗</span>
  </As>
);

export const V2Eyebrow = ({ children }) => <span className="v2-eyebrow">{children}</span>;
export const V2Pic = ({ n, className = '', style }) => (
  <div className={`v2-pic v2-p${n} ${className}`} role="img" aria-label="" style={style} />
);
