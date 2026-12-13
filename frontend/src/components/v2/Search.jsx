import { useState, useEffect, useContext, useRef } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import api from '../../api/client';
import { applySEO } from '../../utils/seo';
import { formatEventDate } from '../../utils/dates';
import AuthContext from '../../context/AuthContext';
import { V2Header, V2Footer } from './Chrome';

const SECTIONS = [
  { key: 'members', label: 'People' },
  { key: 'threads', label: 'Discussions' },
  { key: 'events', label: 'Events' },
  { key: 'listings', label: 'Marketplace' },
  { key: 'businesses', label: 'Shops' },
];

const meta = (key, it) => {
  switch (key) {
    case 'members': return `@${it.username}${it.location?.city ? ` · ${it.location.city}, ${it.location.state || ''}` : ''}`;
    case 'threads': return `by ${it.by}`;
    case 'events': return `${it.date ? formatEventDate(it.date, { month: 'short', day: 'numeric', year: 'numeric' }) : ''}${it.location?.city ? ` · ${it.location.city}, ${it.location.state || ''}` : ''}`;
    case 'listings': return `${it.price != null ? `$${Number(it.price).toLocaleString()} · ` : ''}${it.category || ''}`;
    case 'businesses': return `${it.category || ''}${it.city ? ` · ${it.city}, ${it.state || ''}` : ''}`;
    default: return '';
  }
};

const SearchV2 = () => {
  const { token } = useContext(AuthContext);
  const [params, setParams] = useSearchParams();
  const q = params.get('q') || '';
  const [input, setInput] = useState(q);
  const [results, setResults] = useState(null);
  const [status, setStatus] = useState('idle');
  const [group, setGroup] = useState('all');
  const timer = useRef(null);

  useEffect(() => {
    applySEO({ title: 'Search — CarMatch', description: 'Search members, forums, events, listings and shops.' });
  }, []);

  useEffect(() => {
    setInput(q);
    if (q.trim().length < 2) { setResults(null); setStatus('idle'); return; }
    setStatus('loading');
    clearTimeout(timer.current);
    const controller = new AbortController();
    timer.current = setTimeout(() => {
      api.search(q, token, { signal: controller.signal })
        .then(d => { setResults(d); setStatus('ok'); })
        .catch(e => { if (e?.name !== 'AbortError') setStatus('error'); });
    }, 250);
    return () => { clearTimeout(timer.current); controller.abort(); };
  }, [q, token]);

  const visibleSections = SECTIONS.filter(s => group === 'all' || s.key === group)
    .filter(s => (results?.[s.key] || []).length > 0);
  const total = results ? SECTIONS.reduce((n, s) => n + (results[s.key] || []).length, 0) : 0;
  const first = visibleSections[0];

  return (
    <div className="v2 v2-flat">
      <V2Header />
      <main className="v2-main">
        <span className="v2-eyebrow">Explore CarMatch</span>
        <h1>Search</h1>
        <form role="search" onSubmit={e => e.preventDefault()}>
          <label className="v2-label" htmlFor="v2-search">Search all sections
            <input id="v2-search" className="v2-field" type="search" value={input}
              onChange={e => { setInput(e.target.value); setParams(e.target.value.trim() ? { q: e.target.value.trim() } : {}); }}
              placeholder="⌕　 Wheels, members, meets…" autoFocus />
          </label>
        </form>
        <div className="v2-tabs" role="tablist">
          {[['all', 'All results'], ['listings', 'Marketplace'], ['threads', 'Discussions'], ['events', 'Events'], ['members', 'People'], ['businesses', 'Shops']].map(([k, l]) => (
            <button key={k} className={`v2-tab${group === k ? ' active' : ''}`} role="tab" aria-selected={group === k} onClick={() => setGroup(k)}>{l}</button>
          ))}
        </div>

        {status === 'idle' && <p>Type at least two characters to search members, threads, events, listings and shops.</p>}
        {status === 'loading' && <p>Searching…</p>}
        {status === 'error' && <p role="alert" style={{ color: '#ff704b', opacity: 1 }}>Search is unavailable right now. Try again shortly.</p>}
        {status === 'ok' && total === 0 && <p>No matches for “{q}”.</p>}

        {status === 'ok' && total > 0 && (
          <div className="v2-two">
            <div>
              {first && (
                <>
                  <h2>{first.label}</h2>
                  {(results[first.key] || []).slice(0, 3).map(it => (
                    <figure key={`${first.key}-${it.id}`} style={{ marginBottom: 12 }}>
                      <Link className="v2-line" to={it.link}>
                        <span className="v2-eyebrow">{first.label}</span>
                        <span><strong>{it.name || it.title || it.username}</strong><p>{meta(first.key, it)}</p></span>
                        <span aria-hidden="true">↗</span>
                      </Link>
                    </figure>
                  ))}
                </>
              )}
            </div>
            <aside className="v2-aside">
              {visibleSections.slice(first ? 1 : 0).map(s => (
                <div key={s.key}>
                  <h2>{s.label}</h2>
                  {(results[s.key] || []).map(it => (
                    <Link key={`${s.key}-${it.id}`} className="v2-line" to={it.link}>
                      <span className="v2-eyebrow">{s.label.slice(0, 8)}</span>
                      <span><strong>{it.name || it.title || it.username}</strong><p>{meta(s.key, it)}</p></span>
                      <span aria-hidden="true">↗</span>
                    </Link>
                  ))}
                </div>
              ))}
            </aside>
          </div>
        )}
      </main>
      <V2Footer />
    </div>
  );
};

export default SearchV2;
