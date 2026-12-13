import { useContext, useEffect, useMemo, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import api from '../../api/client';
import AuthContext from '../../context/AuthContext';
import { parseEventDate } from '../../utils/dates';
import { applySEO } from '../../utils/seo';
import { V2Header, V2Footer } from './Chrome';
import { Reveal } from '../../motion/primitives';
import EventDetail from './EventDetail';
import Events from '../Events';

// Race-themed events index. ?event= renders the native v2 detail view;
// ?manage= still delegates to the legacy component for the create/edit forms.
const EventsV2 = () => {
  const { currentUser } = useContext(AuthContext);
  const location = useLocation();
  const params = new URLSearchParams(location.search);
  const eventId = params.get('event');
  const delegated = params.get('manage');
  const [events, setEvents] = useState([]);
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState('upcoming');
  const [where, setWhere] = useState('');
  const [tag, setTag] = useState('');
  const [shown, setShown] = useState(4);

  useEffect(() => {
    applySEO({ title: 'Events — CarMatch', description: 'Upcoming meets, drives and shows near you.' });
    if (delegated || eventId) return;
    (async () => {
      setLoading(true);
      try {
        const evs = await api.getEvents();
        const today = new Date(); today.setHours(0, 0, 0, 0);
        setEvents((evs || [])
          .map(e => ({ ...e, dateObj: parseEventDate(e.date) }))
          .filter(e => e.dateObj)
          .sort((a, b) => a.dateObj - b.dateObj));
        setError(null);
      } catch {
        setEvents([]);
        setError('Events are unavailable right now.');
      } finally {
        setLoading(false);
      }
    })();
  }, [delegated, eventId]);

  const filtered = useMemo(() => {
    const today = new Date(); today.setHours(0, 0, 0, 0);
    const weekEnd = new Date(today); weekEnd.setDate(today.getDate() + (7 - today.getDay()) % 7 + 1);
    const monthEnd = new Date(today.getFullYear(), today.getMonth() + 1, 1);
    let list = events.filter(e => {
      if (tab === 'upcoming') return e.dateObj >= today;
      if (tab === 'weekend') { const dow = e.dateObj.getDay(); return e.dateObj >= today && e.dateObj < weekEnd && (dow === 0 || dow === 6); }
      if (tab === 'month') return e.dateObj >= today && e.dateObj < monthEnd;
      return true;
    });
    if (where.trim()) list = list.filter(e => (e.location || '').toLowerCase().includes(where.trim().toLowerCase()));
    if (tag) list = list.filter(e => (e.tags || []).some(t => t.toLowerCase() === tag.toLowerCase()));
    return list;
  }, [events, tab, where, tag]);

  const tags = useMemo(() => [...new Set(events.flatMap(e => e.tags || []))].slice(0, 8), [events]);
  const featured = filtered[0];
  const agenda = filtered.slice(1, shown + 1);
  const now = new Date();
  const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
  const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  const fmt = (e) => `${(e.location || 'TBA').split(',')[0]} · ${DAYS[e.dateObj.getDay()]}, ${e.time || e.startTime || 'time TBA'}`;
  const region = currentUser?.location?.city ? `${currentUser.location.city} region` : 'All regions';

  if (eventId) {
    return (
      <div className="v2 v2-race">
        <V2Header />
        <EventDetail eventId={eventId} />
        <V2Footer />
      </div>
    );
  }

  if (delegated) {
    return (
      <div className="v2 v2-race">
        <V2Header />
        <main className="v2-main"><Events /></main>
        <V2Footer />
      </div>
    );
  }

  return (
    <div className="v2 v2-race">
      <V2Header />
      <main className="v2-main">
        <span className="v2-eyebrow">{region}　 /　 {['January','February','March','April','May','June','July','August','September','October','November','December'][now.getMonth()]} {now.getFullYear()}</span>
        <h1>Event calendar</h1>
        <div className="v2-tabs" role="tablist">
          {[['upcoming', 'Upcoming'], ['weekend', 'This weekend'], ['month', 'This month']].map(([k, l]) => (
            <button key={k} className={`v2-tab${tab === k ? ' active' : ''}`} role="tab" aria-selected={tab === k} onClick={() => { setTab(k); setShown(4); }}>{l}</button>
          ))}
        </div>

        {featured ? (
          <Link to={`/events?event=${featured.id || featured._id}`} className="v2-drift" style={{ display: 'block', textDecoration: 'none' }}>
            <span className="v2-eyebrow" style={{ color: '#fff' }}>Featured event　 /　 {(featured.location || 'TBA').split(',')[0]}</span>
            <h1 style={{ marginBottom: 0 }}>{(featured.title || featured.name || 'Event').toUpperCase()}<span>.</span></h1>
            <span className="v2-btn" style={{ marginTop: 20 }}>Event details　↗</span>
          </Link>
        ) : (
          <div className="v2-drift">
            <span className="v2-eyebrow" style={{ color: '#fff' }}>Featured event</span>
            <h1 style={{ marginBottom: 0 }}>{loading ? 'LOADING…' : 'NOTHING SCHEDULED'}<span>.</span></h1>
            <Link className="v2-btn" to="/events?manage=1" style={{ marginTop: 20, textDecoration: 'none' }}>Host a meet　↗</Link>
          </div>
        )}

        <div className="v2-two">
          <div>
            <h2>On the calendar</h2>
            {agenda.map((e, i) => {
              const isDiscovered = (e.tags || []).includes('discovered') || e.source === 'google_events';
              const venue = e.venue?.name || (e.location || 'TBA').split(',')[0];
              const via = (e.providers || []).find((p) => p?.name)?.name || (() => { try { return e.sourceUrl ? new URL(e.sourceUrl).hostname.replace(/^www\./, '') : null; } catch { return null; } })();
              return (
                <Reveal key={e.id || e._id} delay={i * 0.04} y={12}>
                  <Link className="v2-line v2-ev-row" to={`/events?event=${e.id || e._id}`}>
                    {(e.thumbnail || e.image) && <img className="v2-ev-thumb" src={e.thumbnail || e.image} alt="" aria-hidden="true" loading="lazy" referrerPolicy="no-referrer" onError={x => { x.currentTarget.style.display = 'none'; }} />}
                    <span className="v2-eyebrow">{String(e.dateObj.getDate()).padStart(2, '0')} {MONTHS[e.dateObj.getMonth()]}</span>
                    <span><strong>{e.title || e.name}</strong><p>{venue}{e.dateText ? ` · ${e.dateText.split(',')[1]?.trim() || e.dateText}` : ''} · {(e.rsvpCount || 0)} going{isDiscovered ? (via ? ` · via ${via}` : ' · discovered') : ''}</p></span>
                    <span aria-hidden="true">↗</span>
                  </Link>
                </Reveal>
              );
            })}
            {agenda.length === 0 && !loading && (
              <p>{error || (featured ? 'No other events scheduled yet.' : 'No events match these filters.')}</p>
            )}
            {filtered.length > shown + 1 && (
              <button className="v2-btn" onClick={() => setShown(s => s + 4)}>More events　↗</button>
            )}
            {currentUser && <Link className="v2-ghost v2-btn" to="/events?manage=1" style={{ textDecoration: 'none' }}>Host an event　↗</Link>}
          </div>
          <aside className="v2-aside">
            <div className="v2-pane">
              <h2>Find a meet</h2>
              <label className="v2-label" htmlFor="v2-ev-where">Location
                <input id="v2-ev-where" className="v2-field" value={where} onChange={e => setWhere(e.target.value)} placeholder="City or region" />
              </label>
              <label className="v2-label" htmlFor="v2-ev-type">Event type
                <select id="v2-ev-type" className="v2-field" value={tag} onChange={e => setTag(e.target.value)}>
                  <option value="">All events</option>
                  {tags.map(t => <option key={t} value={t}>{t}</option>)}
                </select>
              </label>
              <button className="v2-btn" onClick={() => setShown(4)}>Apply filters　↗</button>
            </div>
          </aside>
        </div>
      </main>
      <V2Footer />
    </div>
  );
};

export default EventsV2;
