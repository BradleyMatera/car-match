import { useContext, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { AnimatePresence, motion } from 'motion/react';
import api from '../../api/client';
import AuthContext from '../../context/AuthContext';
import Icon from '../Icons';

const GROUPS = [
  ['events', 'Events', 'calendar'],
  ['threads', 'Discussions', 'message'],
  ['members', 'Members', 'user'],
  ['listings', 'Marketplace', 'tag'],
  ['businesses', 'Shops', 'pin'],
];

// ⌘K command palette — the platform affordance: instant jump to any event,
// thread, member, listing or shop. Debounced grouped search, full keyboard nav.
const CommandPalette = ({ open, onClose }) => {
  const { token } = useContext(AuthContext);
  const navigate = useNavigate();
  const [q, setQ] = useState('');
  const [results, setResults] = useState(null);
  const [busy, setBusy] = useState(false);
  const [sel, setSel] = useState(0);
  const inputRef = useRef(null);
  const listRef = useRef(null);

  useEffect(() => {
    if (!open) return;
    setQ(''); setResults(null); setSel(0);
    const t = setTimeout(() => inputRef.current?.focus(), 60);
    return () => clearTimeout(t);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const query = q.trim();
    if (query.length < 2) { setResults(null); setBusy(false); return; }
    setBusy(true);
    const ctl = new AbortController();
    const t = setTimeout(async () => {
      try {
        const data = await api.search(query, token, { signal: ctl.signal });
        if (!ctl.signal.aborted) { setResults(data); setSel(0); }
      } catch { /* aborted or offline */ }
      finally { if (!ctl.signal.aborted) setBusy(false); }
    }, 220);
    return () => { clearTimeout(t); ctl.abort(); };
  }, [q, open, token]);

  const flat = useMemo(() => {
    if (!results) return [];
    return GROUPS.flatMap(([key, label, icon]) =>
      (results[key] || []).map(r => ({ ...r, group: label, icon })));
  }, [results]);

  useEffect(() => {
    listRef.current?.querySelector(`[data-idx="${sel}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [sel]);

  const go = (item) => { if (!item) return; onClose(); navigate(item.link); };

  const onKey = (e) => {
    if (e.key === 'Escape') { e.preventDefault(); onClose(); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); setSel(s => Math.min(s + 1, flat.length - 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setSel(s => Math.max(s - 1, 0)); }
    else if (e.key === 'Enter') { e.preventDefault(); go(flat[sel]); }
  };

  let idx = -1;
  return (
    <AnimatePresence>
      {open && (
        <motion.div className="v2-pal-backdrop" role="presentation"
          initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
          transition={{ duration: 0.15 }} onMouseDown={onClose}>
          <motion.div className="v2-pal" role="dialog" aria-modal="true" aria-label="Search CarMatch"
            initial={{ opacity: 0, y: -14, scale: 0.985 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -10, scale: 0.985 }}
            transition={{ type: 'spring', stiffness: 480, damping: 36 }}
            onMouseDown={e => e.stopPropagation()}>
            <div className="v2-pal-input">
              <Icon name="search" size={17} />
              <input ref={inputRef} value={q} onChange={e => setQ(e.target.value)} onKeyDown={onKey}
                placeholder="Search events, discussions, members, listings…" aria-label="Search" />
              <kbd>esc</kbd>
            </div>
            <div className="v2-pal-list" ref={listRef} role="listbox">
              {q.trim().length < 2 && (
                <p className="v2-pal-hint">Type to search across the whole site — events, builds, members, listings, shops.</p>
              )}
              {q.trim().length >= 2 && !busy && flat.length === 0 && (
                <p className="v2-pal-hint">Nothing found for “{q.trim()}”.</p>
              )}
              {busy && <p className="v2-pal-hint">Searching…</p>}
              {!busy && GROUPS.map(([key, label, icon]) => {
                const items = (results?.[key] || []);
                if (!items.length) return null;
                return (
                  <div key={key} className="v2-pal-group">
                    <span className="v2-eyebrow">{label}</span>
                    {items.map(r => {
                      idx += 1;
                      const i = idx;
                      return (
                        <button key={`${key}-${r.id}`} data-idx={i} role="option" aria-selected={i === sel}
                          className={`v2-pal-item${i === sel ? ' sel' : ''}`}
                          onMouseEnter={() => setSel(i)} onClick={() => go(r)}>
                          <Icon name={icon} size={14} />
                          <span className="v2-pal-title">{r.title || r.name || r.username}</span>
                          <span className="v2-pal-meta">{r.by ? `by ${r.by}` : r.date || r.location?.city || ''}</span>
                        </button>
                      );
                    })}
                  </div>
                );
              })}
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
};

export default CommandPalette;
