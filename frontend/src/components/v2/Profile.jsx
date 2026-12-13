import { useContext, useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams, useNavigate } from 'react-router-dom';
import api from '../../api/client';
import AuthContext from '../../context/AuthContext';
import { toast } from '../../utils/toast';
import { applySEO } from '../../utils/seo';
import { parseEventDate } from '../../utils/dates';
import { V2Header, V2Footer } from './Chrome';
import MessagesV2 from './Messages';

const TABS = [['profile', 'Profile'], ['garage', 'Garage'], ['events', 'My events'], ['settings', 'Settings'], ['messages', 'Messages']];
const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
const EMPTY_VEHICLE = { name: '', make: '', model: '', year: '', description: '' };

const ProfileV2 = () => {
  const { currentUser, token, updateCurrentUser, logout } = useContext(AuthContext);
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const tab = params.get('tab') || 'profile';

  const [userEvents, setUserEvents] = useState([]);
  const [rsvps, setRsvps] = useState([]);
  const [myReports, setMyReports] = useState([]);
  const [myBlocks, setMyBlocks] = useState([]);
  const [prefs, setPrefs] = useState(currentUser?.preferences || {});
  const [edit, setEdit] = useState(currentUser || {});
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [vehicleForm, setVehicleForm] = useState(null); // {data, id?}
  const [passwordForm, setPasswordForm] = useState({ current: '', new: '', confirm: '' });
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [deleteConfirmText, setDeleteConfirmText] = useState('');
  const [eventsTab, setEventsTab] = useState('going');

  useEffect(() => {
    applySEO({ title: 'My profile — CarMatch', description: 'Manage your CarMatch identity, garage, events and settings.' });
  }, []);

  useEffect(() => { setPrefs(currentUser?.preferences || {}); setEdit(currentUser || {}); }, [currentUser]);

  useEffect(() => {
    if (!currentUser?.id || !token) return;
    api.getUserEvents(currentUser.id).then(e => setUserEvents(e.data || e || [])).catch(() => {});
    api.getMyRsvps(token).then(r => setRsvps(r.data || r || [])).catch(() => {});
    api.getMyReports(token).then(r => setMyReports(r.data || [])).catch(() => {});
    api.getBlocks(token).then(r => setMyBlocks(r.data || [])).catch(() => {});
  }, [currentUser?.id, token]);

  const setTab = (t) => setParams(t === 'profile' ? {} : { tab: t });
  const cars = currentUser?.cars || [];
  const now = new Date(); now.setHours(0, 0, 0, 0);
  const withDates = (list) => (list || []).map(e => ({ ...e, dateObj: parseEventDate(e.date || e.event?.date) })).filter(e => e.dateObj);
  const going = useMemo(() => withDates(rsvps).filter(e => e.dateObj >= now).sort((a, b) => a.dateObj - b.dateObj), [rsvps]);
  const hosting = useMemo(() => withDates(userEvents).sort((a, b) => a.dateObj - b.dateObj), [userEvents]);
  const past = useMemo(() => [...withDates(rsvps), ...withDates(userEvents)].filter(e => e.dateObj < now).sort((a, b) => b.dateObj - a.dateObj), [rsvps, userEvents]);

  const persist = async (data) => {
    setSaving(true);
    try {
      const resp = await api.updateUser(token, currentUser.id, data);
      updateCurrentUser(resp.user || { ...currentUser, ...data });
      toast.success('Saved.');
      return true;
    } catch (err) {
      toast.error(err.message || 'Save failed.');
      return false;
    } finally {
      setSaving(false);
    }
  };

  const persistPrefs = async (nextPrefs) => {
    setPrefs(nextPrefs);
    try {
      await api.updateUser(token, currentUser.id, { preferences: nextPrefs });
      updateCurrentUser({ ...currentUser, preferences: nextPrefs });
      toast.success('Settings saved.');
    } catch (err) {
      toast.error('Failed to save setting.');
      setPrefs(prefs);
    }
  };

  const saveProfileFields = async () => {
    const data = { preferences: prefs };
    ['name', 'displayTag', 'gender', 'biography', 'email'].forEach(k => {
      if (typeof edit[k] === 'string') data[k] = edit[k];
    });
    if (edit.location && typeof edit.location === 'object') data.location = edit.location;
    if (await persist(data)) setEditing(false);
  };

  const saveVehicle = async () => {
    const v = vehicleForm;
    if (!v.data.name && !v.data.make) { toast.info('Give the vehicle a name or make.'); return; }
    const updatedCars = v.id
      ? cars.map(c => c.id === v.id ? { ...c, ...v.data } : c)
      : [...cars, { ...v.data, id: `car-${Date.now()}`, photos: [] }];
    if (await persist({ cars: updatedCars })) setVehicleForm(null);
  };

  const deleteVehicle = async (carId) => {
    if (await persist({ cars: cars.filter(c => c.id !== carId) })) toast.success('Vehicle removed.');
  };

  const changePassword = async (e) => {
    e.preventDefault();
    if (!passwordForm.current) return toast.error('Enter your current password.');
    if (passwordForm.new !== passwordForm.confirm) return toast.error('New passwords do not match.');
    if (passwordForm.new.length < 8) return toast.error('New password must be at least 8 characters.');
    try {
      await api.changePassword(token, currentUser.id, passwordForm.current, passwordForm.new);
      toast.success('Password updated.');
      setPasswordForm({ current: '', new: '', confirm: '' });
    } catch (err) {
      toast.error(err?.message || 'Password change failed.');
    }
  };

  const deleteAccount = async () => {
    if (deleteConfirmText !== 'DELETE') { toast.error('Type DELETE to confirm.'); return; }
    try {
      await api.deleteUser(token, currentUser.id);
      logout();
      navigate('/login');
    } catch (e) {
      toast.error(e.message || 'Failed to delete account');
    }
  };

  const resendVerification = async () => {
    try {
      await api.resendVerification(token);
      toast.info('Verification email sent.');
    } catch (e) {
      toast.error(e.message || 'Could not resend.');
    }
  };

  const cancelEmailChange = async () => {
    try {
      await api.updateUser(token, currentUser.id, { cancelEmailChange: true });
      updateCurrentUser({ ...currentUser, pendingEmail: null });
      toast.success('Pending email change cancelled.');
    } catch (err) {
      toast.error(err.message || 'Cancel failed.');
    }
  };

  const exportData = async () => {
    try {
      const blob = await api.exportMyData(token);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url; a.download = `carmatch-export-${currentUser.username || 'me'}.json`;
      a.click(); URL.revokeObjectURL(url);
      toast.success('Export downloaded.');
    } catch (e) {
      toast.error(e.message || 'Export failed');
    }
  };

  const eventRow = (e) => (
    <Link key={e.id || e._id} className="v2-line" to={`/events?event=${e.id || e._id}`}>
      <span className="v2-eyebrow">{String(e.dateObj.getDate()).padStart(2, '0')} {MONTHS[e.dateObj.getMonth()]}</span>
      <span><strong>{e.title || e.name}</strong><p>{(e.location || 'TBA').split(',')[0]}</p></span>
      <span aria-hidden="true">↗</span>
    </Link>
  );

  const field = (label, key, opts = {}) => (
    <label className="v2-label">{label}
      <input className="v2-field" type={opts.type || 'text'} value={edit[key] ?? ''} disabled={saving}
        onChange={e => setEdit(p => ({ ...p, [key]: e.target.value }))} placeholder={opts.placeholder} />
    </label>
  );

  const checkbox = (label, checked, onChange) => (
    <label className="v2-label" style={{ textTransform: 'none', letterSpacing: 0, color: 'var(--fg)', fontSize: 15, display: 'flex', gap: 10, alignItems: 'center', margin: '8px 0' }}>
      <input type="checkbox" checked={checked} onChange={onChange} /> {label}
    </label>
  );

  return (
    <div className="v2">
      <V2Header />
      <main className="v2-main">
        <div className="v2-tabs" role="tablist" aria-label="Profile sections">
          {TABS.map(([k, l]) => (
            <button key={k} className={`v2-tab${tab === k ? ' active' : ''}`} role="tab" aria-selected={tab === k} onClick={() => setTab(k)}>{l}</button>
          ))}
        </div>

        {tab === 'profile' && (
          <>
            <div className="v2-two">
              <div>
                {currentUser.profileImage ? (
                  <img src={currentUser.profileImage} alt="Your profile" style={{ width: '100%', aspectRatio: 1.5, objectFit: 'cover' }} />
                ) : (
                  <div className="v2-pic v2-p4" role="img" aria-label="Profile photo pending" />
                )}
              </div>
              <aside className="v2-aside">
                <span className="v2-eyebrow">Member profile　 /　 <Link to={`/u/${currentUser.username}`}>Preview public view</Link></span>
                <h1>{currentUser.name || currentUser.username}</h1>
                <p>{[currentUser.location?.city, currentUser.location?.state].filter(Boolean).join(', ') || 'Location unset'}　 /　 @{currentUser.displayTag || currentUser.username}</p>
                <button className="v2-btn" onClick={() => setTab('settings')}>Edit profile　↗</button>
                {!currentUser.premiumStatus && (
                  <button className="v2-ghost v2-btn" onClick={async () => {
                    try {
                      const r = await api.upgradeToPremium(token, currentUser.id);
                      updateCurrentUser(r.user || { ...currentUser, premiumStatus: true });
                      toast.success('Upgraded to premium.');
                    } catch (e) { toast.error(e.message || 'Upgrade failed'); }
                  }}>Upgrade　↗</button>
                )}
              </aside>
            </div>
            <div className="v2-two">
              <div>
                <h2>About me</h2>
                <p>{currentUser.biography || 'No bio yet — tell the community what you drive and build.'}</p>
                <button className="v2-ghost v2-btn" onClick={() => setTab('settings')}>Edit bio　↗</button>
              </div>
              <aside className="v2-aside">
                <div className="v2-pane">
                  <h2>My activity</h2>
                  <button className="v2-line" onClick={() => setTab('garage')}>
                    <span className="v2-eyebrow">{String(cars.length).padStart(2, '0')}</span>
                    <span><strong>{cars.length === 1 ? 'Vehicle in garage' : 'Vehicles in garage'}</strong></span>
                    <span aria-hidden="true">↗</span>
                  </button>
                  <button className="v2-line" onClick={() => setTab('events')}>
                    <span className="v2-eyebrow">{String(going.length + hosting.filter(e => e.dateObj >= now).length).padStart(2, '0')}</span>
                    <span><strong>Upcoming events</strong></span>
                    <span aria-hidden="true">↗</span>
                  </button>
                  <Link className="v2-line" to={`/u/${currentUser.username}`}>
                    <span className="v2-eyebrow">{String(currentUser.stats?.posts ?? currentUser.postCount ?? 0).padStart(2, '0')}</span>
                    <span><strong>Forum posts</strong></span>
                    <span aria-hidden="true">↗</span>
                  </Link>
                </div>
              </aside>
            </div>
            <h2>Featured build</h2>
            <div className="v2-two">
              <div>
                {cars[0]?.photos?.[0] || cars[0]?.image ? (
                  <img src={cars[0].photos?.[0] || cars[0].image} alt={cars[0].name || 'Build'} style={{ width: '100%', aspectRatio: 1.5, objectFit: 'cover' }} loading="lazy" />
                ) : (
                  <div className="v2-pic v2-p8" role="img" aria-label="Build photo pending" />
                )}
              </div>
              <aside className="v2-aside">
                {cars[0] ? (
                  <>
                    <h2>{cars[0].name || `${cars[0].year || ''} ${cars[0].make || ''} ${cars[0].model || ''}`.trim()}</h2>
                    <p>{cars[0].description?.slice(0, 160) || 'No description yet.'}</p>
                  </>
                ) : (
                  <>
                    <h2>No builds yet</h2>
                    <p>Add your first vehicle to start a build record.</p>
                  </>
                )}
                <button className="v2-btn" onClick={() => setTab('garage')}>View garage　↗</button>
              </aside>
            </div>
          </>
        )}

        {tab === 'garage' && (
          <>
            <span className="v2-eyebrow">Private collection　 /　 {String(cars.length).padStart(2, '0')}</span>
            <h1>My garage</h1>
            {cars.length === 0 && !vehicleForm && <p>No vehicles yet.</p>}
            {cars.map(car => (
              <div key={car.id} className="v2-two" style={{ marginBottom: 30 }}>
                <div>
                  {car.photos?.[0] || car.image ? (
                    <img src={car.photos?.[0] || car.image} alt={car.name || 'Vehicle'} style={{ width: '100%', aspectRatio: 1.5, objectFit: 'cover' }} loading="lazy" />
                  ) : (
                    <div className="v2-pic v2-p8" role="img" aria-label="Vehicle photo pending" />
                  )}
                </div>
                <aside className="v2-aside">
                  <span className="v2-eyebrow">{car.year || '—'}　 /　 {car.privacy === 'private' ? 'Private' : 'Garage record'}</span>
                  <h2>{car.name || `${car.make || ''} ${car.model || ''}`.trim() || 'Vehicle'}</h2>
                  <p>{car.description || 'No description yet.'}</p>
                  {car.make && <div className="v2-line" style={{ cursor: 'default' }}><span className="v2-eyebrow">Make</span><span><strong>{car.make}</strong></span><span aria-hidden="true">↗</span></div>}
                  {car.model && <div className="v2-line" style={{ cursor: 'default' }}><span className="v2-eyebrow">Model</span><span><strong>{car.model}</strong></span><span aria-hidden="true">↗</span></div>}
                  <button className="v2-btn" onClick={() => setVehicleForm({ id: car.id, data: { name: car.name || '', make: car.make || '', model: car.model || '', year: car.year || '', description: car.description || '' } })}>Edit　↗</button>
                  <button className="v2-ghost v2-btn" onClick={() => deleteVehicle(car.id)}>Remove</button>
                </aside>
              </div>
            ))}
            {vehicleForm && (
              <div className="v2-pane" style={{ maxWidth: 560 }}>
                <h2>{vehicleForm.id ? 'Edit vehicle' : 'Add a vehicle'}</h2>
                {[['Name', 'name', '1968 Fastback'], ['Make', 'make', 'Ford'], ['Model', 'model', 'Mustang'], ['Year', 'year', '1968']].map(([l, k, ph]) => (
                  <label key={k} className="v2-label">{l}
                    <input className="v2-field" value={vehicleForm.data[k]} placeholder={ph}
                      onChange={e => setVehicleForm(v => ({ ...v, data: { ...v.data, [k]: e.target.value } }))} />
                  </label>
                ))}
                <label className="v2-label">Description
                  <textarea className="v2-field" rows={3} value={vehicleForm.data.description}
                    onChange={e => setVehicleForm(v => ({ ...v, data: { ...v.data, description: e.target.value } }))} />
                </label>
                <button className="v2-btn" onClick={saveVehicle} disabled={saving}>{saving ? 'Saving…' : 'Save vehicle　↗'}</button>
                <button className="v2-ghost v2-btn" onClick={() => setVehicleForm(null)}>Cancel</button>
              </div>
            )}
            {!vehicleForm && <button className="v2-btn" onClick={() => setVehicleForm({ data: { ...EMPTY_VEHICLE } })}>{cars.length ? 'Add another vehicle' : 'Add your first vehicle'}　↗</button>}
          </>
        )}

        {tab === 'events' && (
          <>
            <span className="v2-eyebrow">Personal calendar</span>
            <h1>My events</h1>
            <div className="v2-tabs" role="tablist">
              {[['going', 'Going'], ['hosting', 'Hosting'], ['past', 'Past']].map(([k, l]) => (
                <button key={k} className={`v2-tab${eventsTab === k ? ' active' : ''}`} role="tab" aria-selected={eventsTab === k} onClick={() => setEventsTab(k)}>{l}</button>
              ))}
            </div>
            <div className="v2-two">
              <div>
                {eventsTab === 'going' && (going.length ? going.map(eventRow) : <p>No upcoming RSVPs — <Link to="/events" style={{ textDecoration: 'underline' }}>browse events</Link>.</p>)}
                {eventsTab === 'hosting' && (hosting.length ? hosting.map(eventRow) : <p>You’re not hosting any events.</p>)}
                {eventsTab === 'past' && (past.length ? past.map(eventRow) : <p>No past events.</p>)}
              </div>
              <aside className="v2-aside">
                <h2>Your schedule</h2>
                {going.slice(0, 3).map(eventRow)}
                {going.length === 0 && <p style={{ fontSize: 15 }}>Nothing on the calendar.</p>}
                <Link className="v2-btn" to="/events" style={{ textDecoration: 'none' }}>Browse events　↗</Link>
              </aside>
            </div>
            <div className="v2-pane">
              <h2>Hosting a meet?</h2>
              <p>Set the venue, local time and organizer contact before publishing.</p>
              <Link className="v2-btn" to="/events?manage=1" style={{ textDecoration: 'none' }}>Create an event　↗</Link>
            </div>
          </>
        )}

        {tab === 'settings' && (
          <>
            <span className="v2-eyebrow">Account controls</span>
            <h1>Settings</h1>
            <div className="v2-two">
              <div>
                <h2>Account</h2>
                <p style={{ fontSize: 15, margin: '4px 0 10px' }}>
                  {currentUser.email || 'No email'}　
                  {currentUser.emailVerified
                    ? <span style={{ color: '#2ecc71' }}>✓ verified</span>
                    : currentUser.email
                      ? <button className="v2-ghost v2-btn" style={{ margin: 0, padding: '6px 12px', fontSize: 12 }} onClick={resendVerification}>Resend verification</button>
                      : '— add an email to enable recovery'}
                </p>
                {currentUser.pendingEmail && (
                  <p style={{ fontSize: 15 }}>
                    Pending: {currentUser.pendingEmail} — awaiting verification.{' '}
                    <button style={{ background: 'none', border: 0, color: 'inherit', textDecoration: 'underline', cursor: 'pointer', font: 'inherit', padding: 0 }} onClick={resendVerification}>resend</button>{' '}
                    <button style={{ background: 'none', border: 0, color: 'inherit', textDecoration: 'underline', cursor: 'pointer', font: 'inherit', padding: 0 }} onClick={cancelEmailChange}>cancel</button>
                  </p>
                )}
                {!editing ? (
                  <button className="v2-btn" onClick={() => setEditing(true)}>Edit identity　↗</button>
                ) : (
                  <div className="v2-pane">
                    {field('Name', 'name')}
                    {field('Display tag', 'displayTag', { placeholder: '3-15 chars, letters numbers underscores' })}
                    {field('Email address', 'email', { type: 'email' })}
                    <label className="v2-label">Gender
                      <select className="v2-field" value={edit.gender || ''} onChange={e => setEdit(p => ({ ...p, gender: e.target.value }))}>
                        <option value="">Select…</option><option value="male">Male</option><option value="female">Female</option>
                        <option value="other">Other</option><option value="prefer_not_to_say">Prefer not to say</option>
                      </select>
                    </label>
                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 110px', gap: 14 }}>
                      <label className="v2-label">City
                        <input className="v2-field" value={edit.location?.city || ''} onChange={e => setEdit(p => ({ ...p, location: { ...(p.location || {}), city: e.target.value } }))} />
                      </label>
                      <label className="v2-label">State
                        <input className="v2-field" maxLength={2} value={edit.location?.state || ''} onChange={e => setEdit(p => ({ ...p, location: { ...(p.location || {}), state: e.target.value.toUpperCase() } }))} />
                      </label>
                    </div>
                    <label className="v2-label">Bio
                      <textarea className="v2-field" rows={3} maxLength={500} value={edit.biography || ''} onChange={e => setEdit(p => ({ ...p, biography: e.target.value }))} />
                    </label>
                    <label className="v2-label">Connections — Instagram
                      <input className="v2-field" value={prefs.connections?.instagram || ''} onChange={e => setPrefs(p => ({ ...p, connections: { ...(p.connections || {}), instagram: e.target.value } }))} />
                    </label>
                    <label className="v2-label">Connections — X / Twitter
                      <input className="v2-field" value={prefs.connections?.twitter || ''} onChange={e => setPrefs(p => ({ ...p, connections: { ...(p.connections || {}), twitter: e.target.value } }))} />
                    </label>
                    <label className="v2-label">Connections — Website
                      <input className="v2-field" value={prefs.connections?.website || ''} onChange={e => setPrefs(p => ({ ...p, connections: { ...(p.connections || {}), website: e.target.value } }))} />
                    </label>
                    <button className="v2-btn" onClick={saveProfileFields} disabled={saving}>{saving ? 'Saving…' : 'Save changes　↗'}</button>
                    <button className="v2-ghost v2-btn" onClick={() => { setEditing(false); setEdit(currentUser); }}>Cancel</button>
                  </div>
                )}
                <h2>Visibility</h2>
                {checkbox('Public profile — members and visitors can view your profile', prefs.privacy?.showProfile !== false, e => persistPrefs({ ...prefs, privacy: { ...(prefs.privacy || {}), showProfile: e.target.checked } }))}
                {checkbox('Visible to signed-out visitors', prefs.privacy?.searchable !== false, e => persistPrefs({ ...prefs, privacy: { ...(prefs.privacy || {}), searchable: e.target.checked } }))}
                {checkbox('Show email on public profile', prefs.privacy?.showEmail === true, e => persistPrefs({ ...prefs, privacy: { ...(prefs.privacy || {}), showEmail: e.target.checked } }))}
                <label className="v2-label" style={{ marginTop: 16 }}>Text size
                  <select className="v2-field" value={prefs.display?.textSize || 'normal'} onChange={e => persistPrefs({ ...prefs, display: { ...(prefs.display || {}), textSize: e.target.value } })}>
                    <option value="normal">Normal</option><option value="large">Large</option>
                  </select>
                </label>
              </div>
              <aside className="v2-aside">
                <div className="v2-pane">
                  <h2>Notifications</h2>
                  {checkbox('New direct messages — email', prefs.notifications?.messagesEmail !== false, e => persistPrefs({ ...prefs, notifications: { ...(prefs.notifications || {}), messagesEmail: e.target.checked } }))}
                  {checkbox('Replies to your threads — email', prefs.notifications?.forumRepliesEmail !== false, e => persistPrefs({ ...prefs, notifications: { ...(prefs.notifications || {}), forumRepliesEmail: e.target.checked } }))}
                  {checkbox('RSVPs to your events — email', prefs.notifications?.eventRemindersEmail !== false, e => persistPrefs({ ...prefs, notifications: { ...(prefs.notifications || {}), eventRemindersEmail: e.target.checked } }))}
                  {!currentUser?.email && <p style={{ fontSize: 13, opacity: .7 }}>Add an email address to receive these.</p>}
                </div>
                <div className="v2-pane" style={{ marginTop: 20 }}>
                  <h2>Safety</h2>
                  <p style={{ fontSize: 14, opacity: .7, margin: '4px 0 10px' }}>Blocked members cannot message or follow you.</p>
                  {myBlocks.length === 0 ? <p style={{ fontSize: 14 }}>No blocked members.</p> : myBlocks.map(b => (
                    <div key={b.userId} className="v2-line" style={{ cursor: 'default' }}>
                      <span className="v2-eyebrow">Blocked</span>
                      <span><strong>{b.username}</strong></span>
                      <button className="v2-ghost v2-btn" style={{ margin: 0, padding: '4px 10px', fontSize: 12 }} onClick={async () => {
                        try { await api.unblockUser(token, b.userId); setMyBlocks(l => l.filter(x => x.userId !== b.userId)); }
                        catch { toast.error('Unblock failed'); }
                      }}>Unblock</button>
                    </div>
                  ))}
                  {myReports.length > 0 && (
                    <>
                      <h2 style={{ marginTop: 18 }}>My reports</h2>
                      {myReports.map(r => (
                        <div key={r.caseId} className="v2-line" style={{ cursor: 'default' }}>
                          <span className="v2-eyebrow">{r.status}</span>
                          <span><strong>{r.caseId}</strong><p>{r.targetType} · {r.reason}</p></span>
                          <span aria-hidden="true">↗</span>
                        </div>
                      ))}
                    </>
                  )}
                </div>
                <h2 style={{ marginTop: 24 }}>Security</h2>
                <form onSubmit={changePassword} className="v2-pane">
                  <label className="v2-label">Current password
                    <input className="v2-field" type="password" value={passwordForm.current} onChange={e => setPasswordForm(p => ({ ...p, current: e.target.value }))} required autoComplete="current-password" />
                  </label>
                  <label className="v2-label">New password
                    <input className="v2-field" type="password" value={passwordForm.new} onChange={e => setPasswordForm(p => ({ ...p, new: e.target.value }))} required autoComplete="new-password" />
                  </label>
                  <label className="v2-label">Confirm new password
                    <input className="v2-field" type="password" value={passwordForm.confirm} onChange={e => setPasswordForm(p => ({ ...p, confirm: e.target.value }))} required autoComplete="new-password" />
                  </label>
                  <button type="submit" className="v2-btn">Change password　↗</button>
                </form>
                <button className="v2-line" onClick={exportData} style={{ marginTop: 10 }}>
                  <span className="v2-eyebrow">Data</span>
                  <span><strong>Download my data</strong><p>Profile, threads, messages, listings — JSON export</p></span>
                  <span aria-hidden="true">↗</span>
                </button>
              </aside>
            </div>
            <div className="v2-danger">
              <h2>Delete account</h2>
              <p>Review what will be removed before continuing. This cannot be undone.</p>
              {!showDeleteConfirm ? (
                <button className="v2-btn" onClick={() => { setShowDeleteConfirm(true); setDeleteConfirmText(''); }}>Review deletion　↗</button>
              ) : (
                <div>
                  <p>Type DELETE to confirm:</p>
                  <input className="v2-field" value={deleteConfirmText} onChange={e => setDeleteConfirmText(e.target.value)} placeholder="DELETE" autoFocus />
                  <button className="v2-btn" onClick={deleteAccount} disabled={deleteConfirmText !== 'DELETE'}>Delete account</button>
                  <button className="v2-ghost v2-btn" onClick={() => { setShowDeleteConfirm(false); setDeleteConfirmText(''); }}>Cancel</button>
                </div>
              )}
            </div>
          </>
        )}

        {tab === 'messages' && <MessagesV2 embedded />}
      </main>
      <V2Footer />
    </div>
  );
};

export default ProfileV2;
