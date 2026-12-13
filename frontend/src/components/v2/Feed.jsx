import { useState, useEffect, useContext, useMemo } from 'react';
import { Link } from 'react-router-dom';
import api from '../../api/client';
import { applySEO } from '../../utils/seo';
import { parseEventDate } from '../../utils/dates';
import AuthContext from '../../context/AuthContext';
import { V2Header, V2Footer } from './Chrome';
import { Reveal } from '../../motion/primitives';

const KIND_LABEL = {
  thread: 'started a thread',
  post: 'replied',
  event: 'created an event',
  listing: 'listed for sale',
};
const PICS = [8, 5, 4, 6, 0, 1];

const rel = (ts) => {
  const d = new Date(ts);
  const mins = Math.floor((Date.now() - d.getTime()) / 60000);
  if (mins < 60) return `${Math.max(1, mins)}m ago`;
  if (mins < 1440) return `${Math.floor(mins / 60)}h ago`;
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
};

const FeedV2 = () => {
  const { token, currentUser } = useContext(AuthContext);
  const [items, setItems] = useState([]);
  const [status, setStatus] = useState('loading');
  const [tab, setTab] = useState('all');
  const [rsvps, setRsvps] = useState([]);
  const [suggested, setSuggested] = useState([]);

  useEffect(() => {
    applySEO({ title: 'Following — CarMatch', description: 'Recent activity from members you follow.' });
  }, []);

  useEffect(() => {
    if (!token) return;
    let alive = true;
    api.getFeed(token)
      .then(d => { if (alive) { setItems(d.data || []); setStatus('ok'); } })
      .catch(() => { if (alive) setStatus('error'); });
    api.getMyRsvps(token).then(d => { if (alive) setRsvps(d.data || d || []); }).catch(() => {});
    api.getMemberDirectory('', token).then(d => {
      if (alive) setSuggested((d.data || []).filter(m => m.username !== currentUser?.username).slice(0, 4));
    }).catch(() => {});
    return () => { alive = false; };
  }, [token, currentUser]);

  const visible = useMemo(() => {
    if (tab === 'events') return items.filter(i => i.kind === 'event');
    if (tab === 'threads') return items.filter(i => i.kind === 'thread' || i.kind === 'post');
    return items;
  }, [items, tab]);

  const lead = visible[0];
  const upcoming = useMemo(() => (rsvps || [])
    .map(e => ({ ...e, dateObj: parseEventDate(e.date || e.event?.date) }))
    .filter(e => e.dateObj && e.dateObj >= new Date())
    .sort((a, b) => a.dateObj - b.dateObj)
    .slice(0, 4), [rsvps]);

  const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];

  return (
    <div className="v2 v2-paper">
      <V2Header />
      <main className="v2-main">
        <span className="v2-eyebrow">Your feed　 /　 Following</span>
        <h1>From the <em>garage</em></h1>
        <div className="v2-tabs" role="tablist">
          {[['all', 'Following'], ['threads', 'Discussions'], ['events', 'Event updates']].map(([k, l]) => (
            <button key={k} className={`v2-tab${tab === k ? ' active' : ''}`} role="tab" aria-selected={tab === k} onClick={() => setTab(k)}>{l}</button>
          ))}
        </div>
        <div className="v2-two">
          <div>
            {status === 'loading' && <p>Loading activity…</p>}
            {status === 'error' && <p role="alert" style={{ color: '#ff704b', opacity: 1 }}>Could not load your feed right now.</p>}
            {status === 'ok' && visible.length === 0 && (
              <p>Nothing yet — follow members to see their activity here. <Link to="/members" style={{ textDecoration: 'underline' }}>Browse members</Link></p>
            )}
            {lead && (
              <figure>
                <div className={`v2-pic v2-p${PICS[0]}`} role="img" aria-label="Workshop photography" />
                <span className="v2-eyebrow"><Link to={`/u/${lead.by}`}>{lead.by}</Link>　 /　 {rel(lead.at)}</span>
                <h2>{lead.title}</h2>
                <p>{KIND_LABEL[lead.kind] || 'shared an update'}.</p>
                <Link className="v2-btn" to={lead.link} style={{ textDecoration: 'none' }}>Open　↗</Link>
              </figure>
            )}
            {visible.slice(1).map((it, i) => (
              <Reveal key={`${it.kind}-${it.id}`} delay={i * 0.04} y={12}>
                <Link className="v2-line" to={it.link}>
                  <span className="v2-eyebrow">{it.kind} · {rel(it.at)}</span>
                  <span><strong>{it.title}</strong><p>{it.by} {KIND_LABEL[it.kind] || 'shared'}</p></span>
                  <span aria-hidden="true">↗</span>
                </Link>
              </Reveal>
            ))}
          </div>
          <aside className="v2-aside">
            <div className="v2-pane">
              <h2>Your weekend</h2>
              {upcoming.map((e, i) => (
                <Reveal key={e.id || e._id} delay={i * 0.04} y={12}>
                  <Link className="v2-line" to={`/events?event=${e.id || e._id}`}>
                    <span className="v2-eyebrow">{String(e.dateObj.getDate()).padStart(2, '0')} {MONTHS[e.dateObj.getMonth()]}</span>
                    <span><strong>{e.title || e.name}</strong><p>{(e.location || 'TBA').split(',')[0]}</p></span>
                    <span aria-hidden="true">↗</span>
                  </Link>
                </Reveal>
              ))}
              {upcoming.length === 0 && <p style={{ fontSize: 15 }}>No RSVPs yet — <Link to="/events">browse events</Link>.</p>}
            </div>
            <h2>Suggested builders</h2>
            {suggested.map((m, i) => (
              <Reveal key={m.id || m.username} delay={i * 0.04} y={12}>
                <Link className="v2-line" to={`/u/${m.username}`}>
                  <span className="v2-eyebrow">＋</span>
                  <span><strong>{m.name || m.username}</strong><p>{m.carInterests?.[0] || `@${m.username}`}</p></span>
                  <span aria-hidden="true">↗</span>
                </Link>
              </Reveal>
            ))}
          </aside>
        </div>
      </main>
      <V2Footer />
    </div>
  );
};

export default FeedV2;
