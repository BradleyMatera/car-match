import React, { useState, useEffect, useContext, useRef } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import api from '../../api/client';
import { applySEO } from '../../utils/seo';
import { formatEventDate } from '../../utils/dates';
import AuthContext from '../../context/AuthContext';
import Icon from '../Icons';
import './Search.css';

const SECTIONS = [
  { key: 'members', label: 'Members', icon: 'users' },
  { key: 'threads', label: 'Forum Threads', icon: 'message' },
  { key: 'events', label: 'Events', icon: 'calendar' },
  { key: 'listings', label: 'Marketplace', icon: 'tag' },
  { key: 'businesses', label: 'Shops', icon: 'wrench' },
];

const Search = () => {
  const { token } = useContext(AuthContext);
  const [params, setParams] = useSearchParams();
  const q = params.get('q') || '';
  const [input, setInput] = useState(q);
  const [results, setResults] = useState(null);
  const [status, setStatus] = useState('idle');
  const timer = useRef(null);

  useEffect(() => {
    return applySEO({ title: 'Search', description: 'Search members, forums, events, marketplace listings and shops on CarMatch.', canonical: 'https://bradleymatera.github.io/car-match/search' });
  }, []);

  useEffect(() => {
    setInput(q);
    if (q.trim().length < 2) { setResults(null); setStatus('idle'); return; }
    setStatus('loading');
    clearTimeout(timer.current);
    const controller = new AbortController();
    timer.current = setTimeout(() => {
      api.search(q, token, { signal: controller.signal })
        .then((d) => { setResults(d); setStatus('ok'); })
        .catch((e) => { if (e?.name !== 'AbortError') setStatus('error'); });
    }, 250);
    return () => { clearTimeout(timer.current); controller.abort(); };
  }, [q, token]);

  const submit = (e) => {
    e.preventDefault();
    setParams(input.trim() ? { q: input.trim() } : {});
  };

  const total = results
    ? SECTIONS.reduce((n, s) => n + ((results[s.key] || []).length), 0)
    : 0;

  return (
    <div className="search-page">
      <header className="search-head">
        <h1>Search CarMatch</h1>
        <p className="search-sub">Members, threads, events, listings and shops — one box.</p>
      </header>

      <form className="search-bar" onSubmit={submit} role="search">
        <Icon name="search" size={18} />
        <input
          type="search"
          value={input}
          onChange={(e) => { setInput(e.target.value); setParams(e.target.value.trim() ? { q: e.target.value.trim() } : {}); }}
          placeholder="Try 'Mustang', 'car show Tampa', 'car_lover'…"
          aria-label="Search CarMatch"
          autoFocus
        />
      </form>

      {status === 'loading' && <div className="search-note">Searching…</div>}
      {status === 'error' && <div className="search-note">Search is unavailable right now. Try again shortly.</div>}
      {status === 'ok' && total === 0 && <div className="search-note">No matches for “{q}”.</div>}

      {status === 'ok' && total > 0 && SECTIONS.map((s) => {
        const items = results[s.key] || [];
        if (!items.length) return null;
        return (
          <section key={s.key} className="search-section">
            <h2><Icon name={s.icon} size={16} /> {s.label}</h2>
            <ul className="search-results">
              {items.map((it) => (
                <li key={`${s.key}-${it.id}`}>
                  <Link to={it.link} className="search-result">
                    {s.key === 'members' && (
                      <>
                        <span className="search-result-title">{it.name || it.username}</span>
                        <span className="search-result-meta">@{it.username}{it.location?.city ? ` · ${it.location.city}, ${it.location.state || ''}` : ''}</span>
                      </>
                    )}
                    {s.key === 'threads' && (
                      <>
                        <span className="search-result-title">{it.title}</span>
                        <span className="search-result-meta">by {it.by}</span>
                      </>
                    )}
                    {s.key === 'events' && (
                      <>
                        <span className="search-result-title">{it.title}</span>
                        <span className="search-result-meta">{it.date ? formatEventDate(it.date, { month: 'short', day: 'numeric', year: 'numeric' }) : ''}{it.location?.city ? ` · ${it.location.city}, ${it.location.state || ''}` : ''}</span>
                      </>
                    )}
                    {s.key === 'listings' && (
                      <>
                        <span className="search-result-title">{it.title}</span>
                        <span className="search-result-meta">{it.price != null ? `$${Number(it.price).toLocaleString()} · ` : ''}{it.category || ''}</span>
                      </>
                    )}
                    {s.key === 'businesses' && (
                      <>
                        <span className="search-result-title">{it.name}</span>
                        <span className="search-result-meta">{it.category || ''}{it.city ? ` · ${it.city}, ${it.state || ''}` : ''}</span>
                      </>
                    )}
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        );
      })}
    </div>
  );
};

export default Search;
