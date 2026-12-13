import { useContext, useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { AnimatePresence, motion } from 'motion/react';
import AuthContext from '../../context/AuthContext';
import Icon from '../Icons';
import NotificationBell from '../NotificationBell';
import CommandPalette from './CommandPalette';

// Three-slash mark — reuse the reference SVG (inline, currentColor).
export const Mark = ({ width = 43, height = 30 }) => (
  <svg width={width} height={height} viewBox="0 0 43 30" fill="currentColor" aria-hidden="true">
    <path d="M0 25 13 5h8L8 25zm12 0L25 5h7L19 25zm11 0L36 5h7L30 25z" />
  </svg>
);

const NAV_LINKS = [
  ['Events', '/events', 'flag'],
  ['Clubs', '/clubs', 'users'],
  ['Forums', '/forums', 'message'],
  ['Marketplace', '/marketplace', 'tag'],
  ['Shops', '/businesses', 'wrench'],
];

const FOOTER_LINKS = [
  ['Events', '/events'],
  ['Journal', '/feed'],
  ['Members', '/members'],
  ['Clubs', '/clubs'],
  ['Forums', '/forums'],
  ['Garage tools', '/vehicle-lookup'],
];

// Shared header for the v2 system — a masthead, not a link pile: brand
// lockup, primary sections with an animated active marker, ⌘K search,
// notification bell, avatar menu; scroll-compacts over content. Mobile
// gets a full-height editorial drawer. Esc + focus return throughout.
export const V2Header = ({ home = false }) => {
  const { currentUser, logout } = useContext(AuthContext);
  const [open, setOpen] = useState(false);
  const [palette, setPalette] = useState(false);
  const [menu, setMenu] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  const burgerRef = useRef(null);
  const location = useLocation();
  const navigate = useNavigate();

  useEffect(() => {
    const on = () => setScrolled(window.scrollY > 10);
    on();
    window.addEventListener('scroll', on, { passive: true });
    return () => window.removeEventListener('scroll', on);
  }, []);

  useEffect(() => {
    const on = (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); setPalette(p => !p); }
      else if (e.key === 'Escape') { setOpen(false); setMenu(false); setPalette(false); }
    };
    document.addEventListener('keydown', on);
    return () => document.removeEventListener('keydown', on);
  }, []);

  useEffect(() => {
    if (!menu) return;
    const on = (e) => { if (!e.target.closest('.v2-acct')) setMenu(false); };
    document.addEventListener('mousedown', on);
    return () => document.removeEventListener('mousedown', on);
  }, [menu]);

  useEffect(() => { setOpen(false); setMenu(false); }, [location.pathname, location.search]);

  const initials = (currentUser?.name || currentUser?.username || '?')
    .split(/\s+/).map(w => w[0]).join('').slice(0, 2).toUpperCase();
  const isActive = (to) => location.pathname === to;
  const links = [...NAV_LINKS, ...(currentUser ? [['Journal', '/feed', 'road']] : [])];

  return (
    <>
      <header className={`v2-header${open ? ' open' : ''}${scrolled ? ' is-scrolled' : ''}`}>
        <Link to="/" className="v2-brand" aria-label="CarMatch home">
          <Mark />CarMatch
        </Link>
        <nav className="v2-nav" aria-label="Primary">
          {links.map(([label, to]) => (
            <Link key={label} to={to} className={isActive(to) ? 'active' : ''}>
              {label}
              {isActive(to) && <motion.span className="v2-navline" layoutId="v2navline" transition={{ type: 'spring', stiffness: 500, damping: 40 }} />}
            </Link>
          ))}
        </nav>
        <div className="v2-links">
          <button className="v2-searchpill" onClick={() => setPalette(true)} aria-label="Search (Ctrl+K)">
            <Icon name="search" size={15} /><span>Search</span><kbd>⌘K</kbd>
          </button>
          {currentUser ? (
            <>
              <NotificationBell />
              <div className="v2-acct">
                <button className="v2-avatar" onClick={() => setMenu(m => !m)} aria-expanded={menu} aria-label="Account menu">
                  {initials}
                </button>
                <AnimatePresence>
                  {menu && (
                    <motion.div className="v2-menu" role="menu"
                      initial={{ opacity: 0, y: -6, scale: 0.98 }} animate={{ opacity: 1, y: 0, scale: 1 }}
                      exit={{ opacity: 0, y: -6, scale: 0.98 }} transition={{ duration: 0.14 }}>
                      <span className="v2-menu-user"><strong>{currentUser.name || currentUser.username}</strong><span className="v2-eyebrow">@{currentUser.username}</span></span>
                      <Link role="menuitem" to="/profile"><Icon name="user" size={14} />Profile</Link>
                      <Link role="menuitem" to="/profile?tab=garage"><Icon name="car" size={14} />My garage</Link>
                      <Link role="menuitem" to="/messages"><Icon name="mail" size={14} />Inbox</Link>
                      <Link role="menuitem" to="/profile?tab=settings&section=appearance"><Icon name="gear" size={14} />Settings</Link>
                      {currentUser.role === 'admin' && <Link role="menuitem" to="/admin"><Icon name="shield" size={14} />Staff</Link>}
                      <button role="menuitem" onClick={() => { logout(); navigate('/'); }}><Icon name="logout" size={14} />Sign out</button>
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>
            </>
          ) : (
            <>
              <Link to="/login">Sign in</Link>
              <Link to="/signup" className="v2-join">Join free</Link>
            </>
          )}
          <button className="v2-burger" ref={burgerRef} aria-expanded={open} aria-label="Toggle navigation"
            onClick={() => setOpen(o => !o)}>{open ? '✕' : '☰'}</button>
        </div>
      </header>

      <CommandPalette open={palette} onClose={() => setPalette(false)} />

      <AnimatePresence>
        {open && (
          <motion.div className="v2-drawer" role="dialog" aria-modal="true" aria-label="Menu"
            initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.18 }}>
            <motion.nav
              initial="closed" animate="open" exit="closed"
              variants={{ open: { transition: { staggerChildren: 0.045, delayChildren: 0.08 } }, closed: {} }}
              aria-label="Mobile">
              {[...links, ['Members', '/members', 'users'], ['Search', '/search', 'search'], ['Garage tools', '/vehicle-lookup', 'gauge']]
                .map(([label, to, icon]) => (
                  <motion.div key={label} variants={{ open: { opacity: 1, x: 0 }, closed: { opacity: 0, x: -18 } }} transition={{ type: 'spring', stiffness: 380, damping: 34 }}>
                    <Link className={`v2-drawer-link${isActive(to) ? ' active' : ''}`} to={to}>
                      <Icon name={icon} size={19} /><span>{label}</span><span aria-hidden="true">↗</span>
                    </Link>
                  </motion.div>
                ))}
            </motion.nav>
            <motion.div className="v2-drawer-foot" initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: 0.35 }}>
              {currentUser ? (
                <>
                  <Link to="/profile">@{currentUser.username}</Link>
                  <button onClick={() => { logout(); navigate('/'); }}>Sign out</button>
                </>
              ) : (
                <><Link to="/login">Sign in</Link><Link to="/signup" className="v2-join">Join free　↗</Link></>
              )}
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </>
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
