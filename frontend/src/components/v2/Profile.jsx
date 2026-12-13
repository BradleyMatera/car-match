import { useContext, useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams, useNavigate } from 'react-router-dom';
import api from '../../api/client';
import AuthContext from '../../context/AuthContext';
import { toast } from '../../utils/toast';
import { applySEO } from '../../utils/seo';
import { parseEventDate } from '../../utils/dates';
import { V2Header, V2Footer } from './Chrome';
import { useDesign } from '../../design/context';
import MessagesV2 from './Messages';

const TABS = [['profile', 'Profile'], ['garage', 'Garage'], ['events', 'My events'], ['settings', 'Settings'], ['messages', 'Messages']];
const SETTINGS_SECTIONS = [
  ['account', 'Account'], ['security', 'Security'], ['privacy', 'Privacy'],
  ['notifications', 'Notifications'], ['appearance', 'Appearance'], ['data', 'Data'],
];
const NOTIF_ROWS = [
  ['messages', 'Direct messages'], ['forumReplies', 'Forum replies'],
  ['follows', 'New followers'], ['eventRsvps', 'Event RSVPs'],
  ['eventReminders', 'Event reminders'], ['system', 'Product & system notices'],
];
const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
const EMPTY_VEHICLE = { name: '', make: '', model: '', year: '', description: '' };
const EMPTY_JOURNAL = () => ({ type: 'maintenance', title: '', date: new Date().toISOString().slice(0, 10), note: '', cost: '', odometer: '' });
const JOURNAL_TYPES = [['maintenance', 'Maintenance'], ['upgrade', 'Upgrade'], ['event', 'Event'], ['note', 'Note']];

const ProfileV2 = () => {
  const { currentUser, token, updateCurrentUser, logout } = useContext(AuthContext);
  const { setDesign } = useDesign();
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
  const [journalForm, setJournalForm] = useState(null); // {carId, data:{title,date,note,cost}}
  const [passwordForm, setPasswordForm] = useState({ current: '', new: '', confirm: '' });
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [deleteConfirmText, setDeleteConfirmText] = useState('');
  const [eventsTab, setEventsTab] = useState('going');
  const [sessions, setSessions] = useState(null);
  const settingsSection = params.get('section') || 'account';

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
    // Canonical preferences — server merges stored partials onto defaults.
    api.getPreferences(token).then(r => { if (r.preferences) setPrefs(r.preferences); }).catch(() => {});
  }, [currentUser?.id, token]);

  // Sessions are only fetched when the Security section is opened.
  useEffect(() => {
    if (tab === 'settings' && settingsSection === 'security' && token && !sessions) {
      api.getSessions(token).then(r => setSessions(r.data || [])).catch(() => setSessions([]));
    }
  }, [tab, settingsSection, token, sessions]);

  const setTab = (t) => setParams(t === 'profile' ? {} : { tab: t });
  const setSection = (s) => setParams(s === 'account' ? { tab: 'settings' } : { tab: 'settings', section: s });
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

  // Partial patch — the server validates, merges onto canonical defaults and
  // returns the full object, which we trust as the source of truth.
  const persistPrefs = async (patch) => {
    try {
      const resp = await api.updatePreferences(token, patch);
      if (resp.preferences) {
        setPrefs(resp.preferences);
        updateCurrentUser({ ...currentUser, preferences: resp.preferences });
      }
      toast.success('Settings saved.');
    } catch (err) {
      toast.error('Failed to save setting.');
    }
  };

  const revokeSession = async (sid) => {
    try {
      await api.revokeSession(token, sid);
      setSessions(l => (l || []).map(s => s.id === sid ? { ...s, revokedAt: new Date().toISOString(), revokedReason: 'user' } : s));
      toast.success('Session signed out.');
    } catch (e) { toast.error(e.message || 'Could not sign out session.'); }
  };

  const revokeOtherSessions = async () => {
    try {
      await api.revokeOtherSessions(token);
      setSessions(l => (l || []).map(s => s.current ? s : { ...s, revokedAt: new Date().toISOString(), revokedReason: 'revoke-others' }));
      toast.success('All other sessions signed out.');
    } catch (e) { toast.error(e.message || 'Could not sign out other sessions.'); }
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

  const saveJournalEntry = async () => {
    const { carId, data } = journalForm;
    if (!data.title.trim()) { toast.info('Give the entry a title.'); return; }
    const entry = {
      id: `j-${Date.now()}`,
      type: JOURNAL_TYPES.some(([k]) => k === data.type) ? data.type : 'note',
      title: data.title.trim(),
      date: data.date || new Date().toISOString().slice(0, 10),
      note: data.note.trim(),
    };
    if (data.cost !== '' && !Number.isNaN(Number(data.cost))) entry.cost = Number(data.cost);
    if (data.odometer !== '' && !Number.isNaN(Number(data.odometer))) entry.odometer = Number(data.odometer);
    const updatedCars = cars.map(c =>
      c.id === carId ? { ...c, journal: [...(c.journal || []), entry] } : c);
    if (await persist({ cars: updatedCars })) setJournalForm(null);
  };

  const deleteJournalEntry = async (carId, entryId) => {
    const updatedCars = cars.map(c =>
      c.id === carId ? { ...c, journal: (c.journal || []).filter(e => e.id !== entryId) } : c);
    await persist({ cars: updatedCars });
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
    <div className="v2 v2-flat">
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
            {cars.map(car => {
              const journal = [...(car.journal || [])].sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));
              return (
                <div key={car.id} style={{ marginBottom: 30 }}>
                  <div className="v2-two">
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
                  <div className="v2-pane" style={{ marginTop: 14 }}>
                    <span className="v2-eyebrow">Build journal　 /　 {String(journal.length).padStart(2, '0')}</span>
                    <h2>Work log</h2>
                    {journal.length === 0 && journalForm?.carId !== car.id && <p>No entries yet — log the first bit of work.</p>}
                    {journal.map(e => (
                      <div key={e.id} className="v2-line" style={{ cursor: 'default', alignItems: 'flex-start' }}>
                        <span className="v2-eyebrow">{JOURNAL_TYPES.find(([k]) => k === e.type)?.[1] || 'Note'}　 /　 {e.date || '—'}</span>
                        <span>
                          <strong>{e.title}</strong>
                          {e.note && <p>{e.note}</p>}
                          {(e.cost != null || e.odometer != null) && (
                            <p>
                              {e.cost != null && `Cost: $${Number(e.cost).toLocaleString()}`}
                              {e.cost != null && e.odometer != null && ' · '}
                              {e.odometer != null && `${Number(e.odometer).toLocaleString()} mi`}
                            </p>
                          )}
                        </span>
                        <button className="v2-ghost v2-btn" style={{ padding: '4px 10px' }} onClick={() => deleteJournalEntry(car.id, e.id)} aria-label={`Delete entry ${e.title}`}>×</button>
                      </div>
                    ))}
                    {journalForm?.carId === car.id ? (
                      <div style={{ marginTop: 10 }}>
                        <label className="v2-label">Type
                          <select className="v2-field" value={journalForm.data.type}
                            onChange={e => setJournalForm(f => ({ ...f, data: { ...f.data, type: e.target.value } }))}>
                            {JOURNAL_TYPES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
                          </select>
                        </label>
                        <label className="v2-label">Title
                          <input className="v2-field" value={journalForm.data.title} placeholder="New coilovers fitted"
                            onChange={e => setJournalForm(f => ({ ...f, data: { ...f.data, title: e.target.value } }))} />
                        </label>
                        <label className="v2-label">Date
                          <input className="v2-field" type="date" value={journalForm.data.date}
                            onChange={e => setJournalForm(f => ({ ...f, data: { ...f.data, date: e.target.value } }))} />
                        </label>
                        <label className="v2-label">Cost (optional)
                          <input className="v2-field" type="number" min="0" step="0.01" value={journalForm.data.cost} placeholder="250"
                            onChange={e => setJournalForm(f => ({ ...f, data: { ...f.data, cost: e.target.value } }))} />
                        </label>
                        <label className="v2-label">Odometer (optional)
                          <input className="v2-field" type="number" min="0" value={journalForm.data.odometer} placeholder="45200"
                            onChange={e => setJournalForm(f => ({ ...f, data: { ...f.data, odometer: e.target.value } }))} />
                        </label>
                        <label className="v2-label">Notes
                          <textarea className="v2-field" rows={3} value={journalForm.data.note} placeholder="What was done, parts used, who did the work…"
                            onChange={e => setJournalForm(f => ({ ...f, data: { ...f.data, note: e.target.value } }))} />
                        </label>
                        <button className="v2-btn" onClick={saveJournalEntry} disabled={saving}>{saving ? 'Saving…' : 'Save entry　↗'}</button>
                        <button className="v2-ghost v2-btn" onClick={() => setJournalForm(null)}>Cancel</button>
                      </div>
                    ) : (
                      <button className="v2-btn" style={{ marginTop: 10 }} onClick={() => setJournalForm({ carId: car.id, data: EMPTY_JOURNAL() })}>Log entry　↗</button>
                    )}
                  </div>
                </div>
              );
            })}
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
            <span className="v2-eyebrow">Account controls　 /　 {SETTINGS_SECTIONS.find(([k]) => k === settingsSection)?.[1]}</span>
            <h1>Settings</h1>
            <div className="v2-tabs" role="tablist" aria-label="Settings sections">
              {SETTINGS_SECTIONS.map(([k, l]) => (
                <button key={k} className={`v2-tab${settingsSection === k ? ' active' : ''}`} role="tab" aria-selected={settingsSection === k} onClick={() => setSection(k)}>{l}</button>
              ))}
            </div>

            {settingsSection === 'account' && (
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
                </div>
                <aside className="v2-aside">
                  <p>Identity, location and social connections are shown on your public member profile.</p>
                  <Link className="v2-line" to={`/u/${currentUser.username}`}>
                    <span className="v2-eyebrow">Preview</span>
                    <span><strong>Public profile</strong><p>How other members see you</p></span>
                    <span aria-hidden="true">↗</span>
                  </Link>
                </aside>
              </div>
            )}

            {settingsSection === 'security' && (
              <div className="v2-two">
                <div>
                  <h2>Sign-in sessions</h2>
                  <p style={{ fontSize: 15, margin: '4px 0 14px' }}>Every device signed in to your account. Signing a session out takes effect immediately.</p>
                  {sessions === null ? <p style={{ fontSize: 15 }}>Loading sessions…</p> : sessions.length === 0 ? <p style={{ fontSize: 15 }}>No sessions on record.</p> : sessions.map(s => (
                    <div key={s.id} className="v2-line" style={{ cursor: 'default' }}>
                      <span className="v2-eyebrow">{s.current ? 'This device' : s.revokedAt ? 'Signed out' : 'Active'}</span>
                      <span><strong>{s.label || 'Unknown device'}</strong>
                        <p>{new Date(s.createdAt).toLocaleDateString()} {new Date(s.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                          {s.lastSeenAt && s.lastSeenAt !== s.createdAt ? ` · last active ${new Date(s.lastSeenAt).toLocaleDateString()}` : ''}</p>
                      </span>
                      {!s.revokedAt && !s.current
                        ? <button className="v2-ghost v2-btn" style={{ margin: 0, padding: '4px 10px', fontSize: 12 }} onClick={() => revokeSession(s.id)}>Sign out</button>
                        : <span aria-hidden="true" />}
                    </div>
                  ))}
                  {sessions && sessions.some(s => !s.revokedAt && !s.current) && (
                    <button className="v2-ghost v2-btn" onClick={revokeOtherSessions}>Sign out all other sessions</button>
                  )}
                  <h2 style={{ marginTop: 26 }}>Sign-in alerts</h2>
                  {checkbox('Email me about every new sign-in', prefs.security?.loginAlerts !== false, e => persistPrefs({ security: { loginAlerts: e.target.checked } }))}
                </div>
                <aside className="v2-aside">
                  <form onSubmit={changePassword} className="v2-pane">
                    <h2>Change password</h2>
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
                    <p style={{ fontSize: 13, opacity: .7 }}>Changing your password signs out every session, including this one.</p>
                  </form>
                  {myReports.length > 0 && (
                    <div className="v2-pane" style={{ marginTop: 20 }}>
                      <h2>My reports</h2>
                      {myReports.map(r => (
                        <div key={r.caseId} className="v2-line" style={{ cursor: 'default' }}>
                          <span className="v2-eyebrow">{r.status}</span>
                          <span><strong>{r.caseId}</strong><p>{r.targetType} · {r.reason}</p></span>
                          <span aria-hidden="true">↗</span>
                        </div>
                      ))}
                    </div>
                  )}
                </aside>
              </div>
            )}

            {settingsSection === 'privacy' && (
              <div className="v2-two">
                <div>
                  <h2>Visibility</h2>
                  {checkbox('Public profile — members and visitors can view your profile', prefs.privacy?.showProfile !== false, e => persistPrefs({ privacy: { showProfile: e.target.checked } }))}
                  {checkbox('Visible to signed-out visitors', prefs.privacy?.searchable !== false, e => persistPrefs({ privacy: { searchable: e.target.checked } }))}
                  {checkbox('Show email on public profile', prefs.privacy?.showEmail === true, e => persistPrefs({ privacy: { showEmail: e.target.checked } }))}
                  {checkbox('Show my garage on my public profile', prefs.privacy?.showGarage !== false, e => persistPrefs({ privacy: { showGarage: e.target.checked } }))}
                  <h2 style={{ marginTop: 26 }}>Who can message me</h2>
                  <label className="v2-label" style={{ marginTop: 6 }}>Direct messages
                    <select className="v2-field" value={prefs.privacy?.allowMessages || 'everyone'} onChange={e => persistPrefs({ privacy: { allowMessages: e.target.value } })}>
                      <option value="everyone">Any member</option>
                      <option value="followed">Only members I follow</option>
                      <option value="none">No one</option>
                    </select>
                  </label>
                </div>
                <aside className="v2-aside">
                  <div className="v2-pane">
                    <h2>Blocked members</h2>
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
                  </div>
                </aside>
              </div>
            )}

            {settingsSection === 'notifications' && (
              <div className="v2-two">
                <div>
                  <h2>Notifications</h2>
                  <p style={{ fontSize: 15, margin: '4px 0 14px' }}>Choose what reaches you and where. Security emails (password and sign-in alerts) are controlled under Security.</p>
                  <table className="v2-notif-matrix">
                    <thead>
                      <tr><th></th><th>In-app</th><th>Email</th></tr>
                    </thead>
                    <tbody>
                      {NOTIF_ROWS.map(([k, l]) => (
                        <tr key={k}>
                          <td>{l}</td>
                          <td><input type="checkbox" aria-label={`${l} — in-app`} checked={prefs.notifications?.inapp?.[k] !== false}
                            onChange={e => persistPrefs({ notifications: { inapp: { [k]: e.target.checked } } })} /></td>
                          <td><input type="checkbox" aria-label={`${l} — email`} checked={prefs.notifications?.email?.[k] === true}
                            onChange={e => persistPrefs({ notifications: { email: { [k]: e.target.checked } } })} /></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  {!currentUser?.email && <p style={{ fontSize: 13, opacity: .7, marginTop: 10 }}>Add an email address under Account to receive email notifications.</p>}
                </div>
                <aside className="v2-aside">
                  <p>In-app notifications appear in the bell menu. Emails are sent to your verified address — turning a category off stops that channel entirely.</p>
                </aside>
              </div>
            )}

            {settingsSection === 'appearance' && (
              <div className="v2-two">
                <div>
                  <h2>Appearance</h2>
                  <label className="v2-label">Theme
                    <select className="v2-field" value={prefs.display?.theme || 'system'} onChange={e => persistPrefs({ display: { theme: e.target.value } })}>
                      <option value="system">Match system</option>
                      <option value="light">Light</option>
                      <option value="dark">Dark</option>
                    </select>
                  </label>
                  <p style={{ fontSize: 13, opacity: .7, margin: '4px 0 18px' }}>Applies to neutral pages. Events and editorial sections keep their art direction.</p>
                  <label className="v2-label">Site design
                    <select className="v2-field" value={prefs.display?.design || 'editorial'} onChange={e => {
                      const d = e.target.value;
                      persistPrefs({ display: { design: d } });
                      setDesign(d);
                    }}>
                      <option value="editorial">Editorial (paper)</option>
                      <option value="midnight">Midnight (dark editorial)</option>
                      <option value="classic">Classic (original)</option>
                    </select>
                  </label>
                  <p style={{ fontSize: 13, opacity: .7, margin: '4px 0 18px' }}>Editorial is the cream paper look; Midnight is the same design on a dark palette; Classic is the original CarMatch. Saved to your account.</p>
                  <label className="v2-label">Text size
                    <select className="v2-field" value={prefs.display?.textSize || 'normal'} onChange={e => persistPrefs({ display: { textSize: e.target.value } })}>
                      <option value="normal">Normal</option><option value="large">Large</option>
                    </select>
                  </label>
                </div>
                <aside className="v2-aside">
                  <p>Appearance settings follow your account across devices.</p>
                </aside>
              </div>
            )}

            {settingsSection === 'data' && (
              <div className="v2-two">
                <div>
                  <h2>Your data</h2>
                  <button className="v2-line" onClick={exportData}>
                    <span className="v2-eyebrow">Export</span>
                    <span><strong>Download my data</strong><p>Profile, threads, messages, listings — JSON export</p></span>
                    <span aria-hidden="true">↗</span>
                  </button>
                </div>
                <aside className="v2-aside" />
              </div>
            )}
            {settingsSection === 'data' && (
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
            )}
          </>
        )}

        {tab === 'messages' && <MessagesV2 embedded />}
      </main>
      <V2Footer />
    </div>
  );
};

export default ProfileV2;
