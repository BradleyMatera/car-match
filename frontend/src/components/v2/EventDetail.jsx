import { useContext, useEffect, useMemo, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import api from '../../api/client';
import AuthContext from '../../context/AuthContext';
import { toast } from '../../utils/toast';
import { parseEventDate } from '../../utils/dates';
import Icon from '../Icons';
import { Reveal } from '../../motion/primitives';

const LEGACY_LINE = /^(📅|📍|🔗)\s*/;

// Strip legacy emoji-tagged ingest lines (📅 date / 📍 place / 🔗 link) that
// older discovered events still carry inside their description text.
const cleanDescription = (raw) => (raw || '')
  .split('\n')
  .filter(l => !LEGACY_LINE.test(l.trim()))
  .join('\n')
  .trim();

const directionsUrl = (venue, location) => {
  const parts = [];
  [venue?.name, ...(venue?.address || []), venue?.city, venue?.state]
    .filter(Boolean)
    .forEach(p => { if (!parts.some(q => q === p || q.includes(p) || p.includes(q))) parts.push(p); });
  const q = parts.join(', ') || location || '';
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(q)}`;
};

const fmtWhen = (ev) => {
  if (ev.dateText) return ev.dateText;
  const d = parseEventDate(ev.date);
  return d ? d.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' }) : 'Date TBA';
};

const venueLines = (ev) => {
  const out = [];
  if (ev.venue?.name) out.push(ev.venue.name);
  (ev.venue?.address || []).forEach(a => { if (!out.includes(a)) out.push(a); });
  const cs = [ev.venue?.city, ev.venue?.state].filter(Boolean).join(', ');
  if (cs && !out.some(l => l.includes(cs))) out.push(cs);
  if (!out.length && ev.location) out.push(ev.location);
  return out;
};

const EventDetail = ({ eventId }) => {
  const { currentUser, token, loadingAuth } = useContext(AuthContext);
  const location = useLocation();
  const navigate = useNavigate();
  const [ev, setEv] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [rsvped, setRsvped] = useState(false);
  const [rsvpBusy, setRsvpBusy] = useState(false);
  const [threadPosts, setThreadPosts] = useState([]);
  const [editing, setEditing] = useState(false);
  const [edit, setEdit] = useState(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [shareNote, setShareNote] = useState('');

  const eventKey = ev?.id || ev?._id;
  const isOwner = Boolean(currentUser && ev?.createdByUserId && String(ev.createdByUserId) === String(currentUser.id));
  const canManage = isOwner || currentUser?.developerOverride || currentUser?.role === 'admin';
  const discovered = (ev?.tags || []).includes('discovered') || ev?.source === 'google_events';

  useEffect(() => {
    let live = true;
    (async () => {
      setLoading(true); setError(null);
      try {
        const data = await api.getEvent(eventId);
        const evd = data?.data || data;
        if (!evd || (!evd.id && !evd._id)) { setError('Event not found.'); return; }
        if (!live) return;
        setEv(evd);
        if (evd.threadId) {
          const t = await api.getThreadById(evd.threadId).catch(() => null);
          if (live && t?.posts) setThreadPosts(t.posts.slice(-3));
        }
      } catch (e) {
        if (live) setError(e.message || 'Could not load this event.');
      } finally {
        if (live) setLoading(false);
      }
    })();
    return () => { live = false; };
  }, [eventId]);

  useEffect(() => {
    if (!currentUser || !token) return;
    api.getMyRsvps(token).then(list => {
      setRsvped((list || []).some(r => String(r.eventId ?? r.id) === String(eventKey)));
    }).catch(() => {});
  }, [currentUser, token, eventKey]);

  const when = useMemo(() => (ev ? fmtWhen(ev) : ''), [ev]);
  const whereLines = useMemo(() => (ev ? venueLines(ev) : []), [ev]);
  const desc = useMemo(() => cleanDescription(ev?.description), [ev]);
  // Last-resort outbound for discovered events whose upstream listing exposed
  // no link — a Google search for the title + venue is still a real path to it.
  const searchUrl = useMemo(() => {
    if (!ev) return '';
    const q = [ev.title || ev.name, ev.venue?.name, ev.venue?.city, ev.venue?.state].filter(Boolean).join(' ');
    return `https://www.google.com/search?q=${encodeURIComponent(q)}`;
  }, [ev]);
  const fbSearchUrl = useMemo(() => {
    if (!ev) return '';
    const q = [ev.title || ev.name, ev.venue?.city, ev.venue?.state].filter(Boolean).join(' ');
    return `https://www.facebook.com/events/search/?q=${encodeURIComponent(q)}`;
  }, [ev]);

  const toggleRsvp = async () => {
    if (!currentUser) { navigate('/login', { state: { from: `${location.pathname}${location.search}` } }); return; }
    setRsvpBusy(true);
    try {
      const res = rsvped ? await api.cancelRsvp(token, eventKey) : await api.rsvpToEvent(token, eventKey);
      const next = res?.data?.id ? res.data : (res?.id ? res : null);
      if (next) setEv(next);
      setRsvped(!rsvped);
      toast.success(rsvped ? 'RSVP removed' : 'You are marked as going');
    } catch (e) {
      toast.error(e.message || 'RSVP failed');
    } finally { setRsvpBusy(false); }
  };

  const share = async () => {
    const url = `${window.location.origin}${import.meta.env.BASE_URL}events?event=${eventKey}`;
    try { await navigator.clipboard.writeText(url); setShareNote('Link copied'); setTimeout(() => setShareNote(''), 2500); }
    catch { setShareNote(url); }
  };

  const startEdit = () => setEdit({
    name: ev.title || ev.name || '', description: desc || ev.description || '', date: ev.date || '',
    location: ev.location || '', image: ev.image || '', sourceUrl: ev.sourceUrl || '', ticketUrl: ev.ticketUrl || '',
    venueName: ev.venue?.name || '', dateText: ev.dateText || '',
  });

  const saveEdit = async (e) => {
    e.preventDefault();
    try {
      const data = await api.updateEvent(token, eventKey, {
        name: edit.name, title: edit.name, description: edit.description, date: edit.date, location: edit.location,
        image: edit.image, sourceUrl: edit.sourceUrl || undefined, ticketUrl: edit.ticketUrl || undefined,
        dateText: edit.dateText || undefined,
        venue: edit.venueName ? { name: edit.venueName } : undefined,
      });
      const next = data?.data || data;
      setEv(next?.id || next?._id ? next : { ...ev, ...edit, title: edit.name });
      setEditing(false);
      toast.success('Event updated');
    } catch (err) { toast.error(err.message || 'Update failed'); }
  };

  const doDelete = async () => {
    try { await api.deleteEvent(token, eventKey); toast.success('Event deleted'); navigate('/events'); }
    catch (e) { toast.error(e.message || 'Delete failed'); }
  };

  const openDiscussion = async () => {
    try {
      let tid = ev.threadId;
      if (!tid) {
        const ensured = await api.ensureEventThread(eventKey);
        tid = ensured?.threadId || ensured?.data?.threadId;
        if (tid) setEv(x => ({ ...x, threadId: tid }));
      }
      if (tid) navigate(`/forums?open=${tid}`);
      else toast.error('Could not open the discussion.');
    } catch (e) { toast.error(e.message || 'Could not open the discussion.'); }
  };

  if (loading) return <main className="v2-main"><p>Loading event…</p></main>;
  if (error || !ev) {
    return (
      <main className="v2-main">
        <span className="v2-eyebrow">Events</span>
        <h1>{error || 'Event not found.'}</h1>
        <Link className="v2-btn" to="/events" style={{ textDecoration: 'none' }}>Back to events　↗</Link>
      </main>
    );
  }

  return (
    <main className="v2-main">
      <span className="v2-eyebrow"><Link to="/events">← Events</Link>{discovered ? '　 /　 Discovered listing' : '　 /　 Member event'}</span>
      <div className="v2-two">
        <div>
          <h1 style={{ fontSize: 'clamp(30px,4.6vw,54px)' }}>{ev.title || ev.name}</h1>
          <p style={{ opacity: .8, marginTop: 6 }}>
            {when}{whereLines[0] ? ` · ${whereLines[0]}` : ''} · {(ev.rsvpCount || 0)} going
          </p>
        </div>
        <aside className="v2-aside">
          <div className="v2-pane v2-ev-rsvp">
            <span className="v2-eyebrow">{rsvped ? 'You are going' : isOwner ? 'Your event' : 'Attendance'}</span>
            <button className="v2-btn" style={{ width: '100%', justifyContent: 'center' }} onClick={toggleRsvp}
              disabled={rsvpBusy || isOwner || loadingAuth}>
              {rsvpBusy ? 'Updating…' : isOwner ? 'Organizer' : rsvped ? 'Going — tap to cancel' : 'RSVP　↗'}
            </button>
            <button className="v2-ghost v2-btn" style={{ width: '100%', justifyContent: 'center' }} onClick={share}>
              {shareNote || 'Share event　↗'}
            </button>
          </div>
        </aside>
      </div>

      {(ev.image || ev.thumbnail) && (
        <Reveal as="figure" className="v2-ev-hero" y={24}>
          <img src={ev.image || ev.thumbnail} alt={ev.title || 'Event photo'} loading="lazy" referrerPolicy="no-referrer"
            onError={e => { e.currentTarget.parentElement.style.display = 'none'; }} />
        </Reveal>
      )}

      <div className="v2-two">
        <div>
          <h2>At a glance</h2>
          <div className="v2-glance">
            <div className="v2-glance-row">
              <span className="v2-eyebrow"><Icon name="calendar" size={13} /> When</span>
              <div><strong>{when}</strong>{ev.date && <p>{parseEventDate(ev.date)?.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' })}</p>}</div>
            </div>
            <div className="v2-glance-row">
              <span className="v2-eyebrow"><Icon name="pin" size={13} /> Where</span>
              <div>
                {whereLines.length ? whereLines.map((l, i) => <p key={i}><strong>{i === 0 ? l : l}</strong></p>) : <p>TBA</p>}
                {(ev.location || ev.venue?.name) && (
                  <a className="v2-extlink" href={directionsUrl(ev.venue, ev.location)} target="_blank" rel="noreferrer">Directions　↗</a>
                )}
                {ev.venue?.link && /^https?:\/\//i.test(ev.venue.link) && (
                  <a className="v2-extlink" href={ev.venue.link} target="_blank" rel="noreferrer" style={{ marginLeft: 14 }}>Venue profile　↗</a>
                )}
              </div>
            </div>
            {(ev.ticketUrl || ev.sourceUrl) && (
              <div className="v2-glance-row">
                <span className="v2-eyebrow"><Icon name="tag" size={13} /> Admission</span>
                <div>
                  {ev.ticketUrl
                    ? <a className="v2-extlink" href={ev.ticketUrl} target="_blank" rel="noreferrer">Tickets & registration　↗</a>
                    : <p>See the original listing</p>}
                </div>
              </div>
            )}
            <div className="v2-glance-row">
              <span className="v2-eyebrow"><Icon name="link" size={13} /> Source</span>
              <div>
                {(() => {
                  const providers = (Array.isArray(ev.providers) ? ev.providers : []).filter((p) => p?.link && /^https?:\/\//i.test(p.link));
                  const seen = new Set();
                  const links = providers.filter((p) => !seen.has(p.link) && seen.add(p.link));
                  if (ev.sourceUrl && !seen.has(ev.sourceUrl)) links.unshift({ name: 'Original listing', link: ev.sourceUrl });
                  if (ev.ticketUrl && !seen.has(ev.ticketUrl)) links.push({ name: 'Tickets', link: ev.ticketUrl });
                  if (ev.mapLink && !seen.has(ev.mapLink)) links.push({ name: 'Venue on Google Maps', link: ev.mapLink });
                  if (links.length === 0) {
                    return discovered ? (
                      <ul className="v2-sourcelist">
                        <li><a className="v2-extlink" href={fbSearchUrl} target="_blank" rel="noreferrer">Search Facebook events　↗</a></li>
                        <li><a className="v2-extlink" href={searchUrl} target="_blank" rel="noreferrer">Search Google　↗</a></li>
                      </ul>
                    ) : <p>Posted by a member</p>;
                  }
                  return (
                    <ul className="v2-sourcelist">
                      {links.map((p) => (
                        <li key={p.link}><a className="v2-extlink" href={p.link} target="_blank" rel="noreferrer">{p.name || 'Listing'}　↗</a></li>
                      ))}
                    </ul>
                  );
                })()}
                {discovered && <p style={{ fontSize: 13, opacity: .7 }}>Pulled in by CarMatch discovery — verify details at the source before you go.</p>}
              </div>
            </div>
            <div className="v2-glance-row">
              <span className="v2-eyebrow"><Icon name="user" size={13} /> Organizer</span>
              <div>
                {ev.createdByUsername === 'CarMatch_Discovered'
                  ? <p>CarMatch discovery feed</p>
                  : <p><Link to={`/u/${ev.createdByUsername}`}>{ev.createdByUsername || 'member'}</Link></p>}
              </div>
            </div>
          </div>

          <h2>About</h2>
          {desc ? desc.split(/\n{2,}/).map((para, i) => <p key={i} className="v2-ev-desc">{para}</p>) : (
            <p className="v2-ev-desc">
              {discovered
                ? (ev.sourceUrl
                  ? 'The source listing has the full details — times, admission and any last-minute changes live there.'
                  : 'This listing was pulled in automatically and didn’t include a description or an outbound link. Search for the event name online to confirm times and admission before you go.')
                : 'Details coming soon.'}
            </p>
          )}

          {(ev.schedule || []).length > 0 && (
            <>
              <h2>Schedule</h2>
              {ev.schedule.map((s, i) => (
                <div key={i} className="v2-line" style={{ cursor: 'default' }}>
                  <span className="v2-eyebrow">{s.time}</span>
                  <span><strong>{s.activity}</strong></span>
                  <span />
                </div>
              ))}
            </>
          )}

          <h2>Discussion</h2>
          {threadPosts.length > 0 && threadPosts.map(p => (
            <div key={p.id || p._id} className="v2-line" style={{ cursor: 'default' }}>
              <span className="v2-eyebrow">{new Date(p.createdAt).toLocaleDateString()}</span>
              <span><strong>{p.authorUsername}</strong><p style={{ fontSize: 14, margin: '4px 0 0' }}>{String(p.body || '').slice(0, 160)}{(p.body || '').length > 160 ? '…' : ''}</p></span>
              <span />
            </div>
          ))}
          <button className="v2-btn" onClick={openDiscussion}>
            {ev.threadId ? 'Open the discussion　↗' : 'Start the discussion　↗'}
          </button>

          {canManage && (
            <>
              <h2>Manage</h2>
              {!editing ? (
                <div className="v2-modbar">
                  <button className="v2-ghost v2-btn" onClick={() => { setEditing(true); startEdit(); }}><Icon name="gear" size={13} /> Edit details</button>
                  {!confirmDelete ? (
                    <button className="v2-ghost v2-btn" onClick={() => setConfirmDelete(true)}><Icon name="trash" size={13} /> Delete event</button>
                  ) : (
                    <>
                      <button className="v2-btn" onClick={doDelete}>Confirm delete</button>
                      <button className="v2-ghost v2-btn" onClick={() => setConfirmDelete(false)}>Cancel</button>
                    </>
                  )}
                </div>
              ) : (
                <form onSubmit={saveEdit} className="v2-edit">
                  <label className="v2-label">Title<input className="v2-field" required value={edit.name} onChange={e => setEdit({ ...edit, name: e.target.value })} /></label>
                  <label className="v2-label">Date<input className="v2-field" type="date" required value={edit.date} onChange={e => setEdit({ ...edit, date: e.target.value })} /></label>
                  <label className="v2-label">Date & time text (as shown at the source)<input className="v2-field" value={edit.dateText} onChange={e => setEdit({ ...edit, dateText: e.target.value })} placeholder="Sat, Dec 20, 9 AM – 2 PM" /></label>
                  <label className="v2-label">Venue name<input className="v2-field" value={edit.venueName} onChange={e => setEdit({ ...edit, venueName: e.target.value })} placeholder="Venue or meetup spot" /></label>
                  <label className="v2-label">Location<input className="v2-field" required value={edit.location} onChange={e => setEdit({ ...edit, location: e.target.value })} placeholder="Venue, City, ST" /></label>
                  <label className="v2-label">Image URL<input className="v2-field" value={edit.image} onChange={e => setEdit({ ...edit, image: e.target.value })} /></label>
                  <label className="v2-label">Original listing / event link<input className="v2-field" type="url" value={edit.sourceUrl} onChange={e => setEdit({ ...edit, sourceUrl: e.target.value })} placeholder="https://…" /></label>
                  <label className="v2-label">Ticket / registration link<input className="v2-field" type="url" value={edit.ticketUrl} onChange={e => setEdit({ ...edit, ticketUrl: e.target.value })} placeholder="https://…" /></label>
                  <label className="v2-label">Description<textarea className="v2-field" rows={6} value={edit.description} onChange={e => setEdit({ ...edit, description: e.target.value })} /></label>
                  <div className="v2-modbar">
                    <button type="submit" className="v2-btn">Save changes　↗</button>
                    <button type="button" className="v2-ghost v2-btn" onClick={() => setEditing(false)}>Cancel</button>
                  </div>
                </form>
              )}
            </>
          )}
        </div>
        <aside className="v2-aside">
          {(ev.tags || []).length > 0 && (
            <div className="v2-pane">
              <h2>Filed under</h2>
              <p>{(ev.tags || []).map(t => <span key={t} className="v2-eyebrow" style={{ display: 'inline-block', marginRight: 14 }}>{t}</span>)}</p>
            </div>
          )}
          <div className="v2-pane">
            <h2>Going</h2>
            <p>{(ev.rsvpCount || 0)} {(ev.rsvpCount || 0) === 1 ? 'member is' : 'members are'} marked as attending.</p>
          </div>
        </aside>
      </div>
    </main>
  );
};

export default EventDetail;
