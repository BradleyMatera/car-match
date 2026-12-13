import { useContext, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import api from '../../api/client';
import AuthContext from '../../context/AuthContext';
import { toast } from '../../utils/toast';
import { applySEO } from '../../utils/seo';
import { V2Header, V2Footer } from './Chrome';
import { Reveal } from '../../motion/primitives';

const EMPTY_CLUB = { name: '', tag: '', description: '', city: '', state: '' };

const ClubsV2 = () => {
  const { token, currentUser } = useContext(AuthContext);
  const [params, setParams] = useSearchParams();
  const clubId = params.get('club');
  const [clubs, setClubs] = useState(null);
  const [club, setClub] = useState(null);
  const [status, setStatus] = useState('loading');
  const [q, setQ] = useState('');
  const [form, setForm] = useState(null); // {id?, data}
  const [busy, setBusy] = useState(false);
  const debounceRef = useRef(null);

  useEffect(() => {
    applySEO({ title: 'Clubs — CarMatch', description: 'Member-run car clubs — find your crew or start your own.' });
  }, []);

  const loadList = (query = q) => {
    setStatus('loading');
    api.getClubs(query)
      .then(r => { setClubs(r.data || []); setStatus('ok'); })
      .catch(() => setStatus('error'));
  };

  useEffect(() => {
    clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => loadList(q), 250);
    return () => clearTimeout(debounceRef.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q]);

  useEffect(() => {
    if (!clubId) { setClub(null); return; }
    api.getClub(clubId).then(r => setClub(r.data || null)).catch(() => setClub(null));
  }, [clubId]);

  const myId = String(currentUser?.id || '');
  const isMember = useMemo(
    () => !!club && (club.members || []).some(m => String(m.userId) === myId),
    [club, myId],
  );
  const isOwner = !!club && String(club.ownerId) === myId;

  const openClub = (id) => setParams({ club: id });
  const closeClub = () => setParams({});

  const submitForm = async () => {
    if (!form.data.name.trim()) { toast.info('Give the club a name.'); return; }
    setBusy(true);
    try {
      const r = form.id
        ? await api.updateClub(token, form.id, form.data)
        : await api.createClub(token, form.data);
      toast.success(form.id ? 'Club updated.' : 'Club created.');
      setForm(null);
      if (r.data?.id) setClub(r.data);
      loadList();
    } catch (e) {
      toast.error(e.message || 'Could not save club.');
    } finally {
      setBusy(false);
    }
  };

  const join = async () => {
    setBusy(true);
    try {
      const r = await api.joinClub(token, club.id);
      setClub(r.data);
      toast.success(`Welcome to ${club.name}.`);
    } catch (e) { toast.error(e.message || 'Could not join club.'); }
    finally { setBusy(false); }
  };

  const leave = async () => {
    setBusy(true);
    try {
      const r = await api.leaveClub(token, club.id);
      setClub(r.data);
      toast.success('Left the club.');
    } catch (e) { toast.error(e.message || 'Could not leave club.'); }
    finally { setBusy(false); }
  };

  const removeClub = async () => {
    setBusy(true);
    try {
      await api.deleteClub(token, club.id);
      toast.success('Club deleted.');
      closeClub();
      loadList();
    } catch (e) { toast.error(e.message || 'Could not delete club.'); }
    finally { setBusy(false); }
  };

  return (
    <div className="v2 v2-paper">
      <V2Header />
      <main className="v2-main">
        <span className="v2-eyebrow">Community　 /　 Car clubs</span>
        <h1>Find your <em>crew</em></h1>

        {clubId ? (
          club ? (
            <>
              <button className="v2-ghost v2-btn" onClick={closeClub}>← All clubs</button>
              <div className="v2-two" style={{ marginTop: 18 }}>
                <div>
                  <span className="v2-eyebrow">{club.tag || 'Club'}　 /　 {[club.city, club.state].filter(Boolean).join(', ') || 'Anywhere'}</span>
                  <h2>{club.name}</h2>
                  <p>{club.description || 'No description yet.'}</p>
                  <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginTop: 10 }}>
                    {currentUser ? (
                      isMember ? (
                        isOwner ? (
                          <button className="v2-btn" onClick={() => setForm({ id: club.id, data: { name: club.name || '', tag: club.tag || '', description: club.description || '', city: club.city || '', state: club.state || '' } })}>Edit club　↗</button>
                        ) : (
                          <button className="v2-ghost v2-btn" onClick={leave} disabled={busy}>Leave club</button>
                        )
                      ) : (
                        <button className="v2-btn" onClick={join} disabled={busy}>{busy ? 'Joining…' : 'Join club　↗'}</button>
                      )
                    ) : (
                      <Link className="v2-btn" to="/login" style={{ textDecoration: 'none' }}>Sign in to join　↗</Link>
                    )}
                    {isOwner && <button className="v2-ghost v2-btn" onClick={removeClub} disabled={busy}>Delete club</button>}
                  </div>
                </div>
                <aside className="v2-aside">
                  <h2>Members　 ({club.memberCount})</h2>
                  {(club.members || []).map((m, i) => (
                    <Reveal key={m.userId} delay={i * 0.04} y={12}>
                      <Link className="v2-line" to={`/u/${m.username}`}>
                        <span className="v2-eyebrow">{String(m.userId) === String(club.ownerId) ? 'Owner' : 'Member'}</span>
                        <span><strong>{m.username}</strong></span>
                        <span aria-hidden="true">↗</span>
                      </Link>
                    </Reveal>
                  ))}
                </aside>
              </div>
            </>
          ) : (
            <p>Loading club…</p>
          )
        ) : (
          <>
            <div className="v2-two">
              <div>
                <div className="v2-pic v2-p5" role="img" aria-label="Club photography" />
              </div>
              <aside className="v2-aside">
                <h2>Clubs near you</h2>
                <label className="v2-label" htmlFor="v2-club-q">Search clubs
                  <input id="v2-club-q" className="v2-field" value={q} onChange={e => setQ(e.target.value)} placeholder="JDM, classics, off-road…" type="search" />
                </label>
                {currentUser
                  ? <button className="v2-btn" onClick={() => setForm({ data: { ...EMPTY_CLUB } })}>Start a club　↗</button>
                  : <Link className="v2-btn" to="/signup" style={{ textDecoration: 'none' }}>Join CarMatch to start a club　↗</Link>}
              </aside>
            </div>

            <h2>All clubs</h2>
            {status === 'loading' && <p>Loading clubs…</p>}
            {status === 'error' && <p>Couldn’t load clubs right now.</p>}
            {status === 'ok' && (clubs || []).length === 0 && <p>No clubs yet — start the first one.</p>}
            {status === 'ok' && (clubs || []).map((c, i) => (
              <Reveal key={c.id} delay={i * 0.04} y={12}>
                <button className="v2-line" style={{ width: '100%', textAlign: 'left', background: 'none', border: 0, borderBottom: '1px solid var(--line, #2a2f36)', cursor: 'pointer', font: 'inherit', color: 'inherit' }} onClick={() => openClub(c.id)}>
                  <span className="v2-eyebrow">{c.tag || [c.city, c.state].filter(Boolean).join(', ') || 'Club'}</span>
                  <span><strong>{c.name}</strong><p>{c.memberCount} {c.memberCount === 1 ? 'member' : 'members'} · led by {c.ownerUsername}</p></span>
                  <span aria-hidden="true">↗</span>
                </button>
              </Reveal>
            ))}
          </>
        )}

        {form && (
          <div className="v2-pane" style={{ maxWidth: 560 }}>
            <h2>{form.id ? 'Edit club' : 'Start a club'}</h2>
            {[['Name', 'name', 'Rockford Classics'], ['Tag (short badge)', 'tag', 'RCIL'], ['City', 'city', 'Rockford'], ['State', 'state', 'IL']].map(([l, k, ph]) => (
              <label key={k} className="v2-label">{l}
                <input className="v2-field" value={form.data[k]} placeholder={ph}
                  onChange={e => setForm(f => ({ ...f, data: { ...f.data, [k]: e.target.value } }))} />
              </label>
            ))}
            <label className="v2-label">Description
              <textarea className="v2-field" rows={3} value={form.data.description} placeholder="What the club is about, where you meet…"
                onChange={e => setForm(f => ({ ...f, data: { ...f.data, description: e.target.value } }))} />
            </label>
            <button className="v2-btn" onClick={submitForm} disabled={busy}>{busy ? 'Saving…' : 'Save club　↗'}</button>
            <button className="v2-ghost v2-btn" onClick={() => setForm(null)}>Cancel</button>
          </div>
        )}
      </main>
      <V2Footer />
    </div>
  );
};

export default ClubsV2;
