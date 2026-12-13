import { useState, useEffect, useContext } from 'react';
import { Link } from 'react-router-dom';
import api from '../../api/client';
import { applySEO } from '../../utils/seo';
import { toast } from '../../utils/toast';
import AuthContext from '../../context/AuthContext';
import { V2Header, V2Footer } from './Chrome';

// Staff console — the mockup's extra tabs (event imports, delivery, audit log)
// map to the real capabilities: overview covers delivery stats; reports and
// member management are the two operational surfaces. Server authorization,
// suspension and report resolution are unchanged.
const AdminV2 = () => {
  const { currentUser, token } = useContext(AuthContext);
  const [overview, setOverview] = useState(null);
  const [reports, setReports] = useState(null);
  const [users, setUsers] = useState(null);
  const [tab, setTab] = useState('reports');
  const [userSearch, setUserSearch] = useState('');
  const [err, setErr] = useState(null);

  useEffect(() => {
    applySEO({ title: 'Administration — CarMatch', description: 'CarMatch platform administration.' });
  }, []);

  useEffect(() => {
    if (!token || currentUser?.role !== 'admin') return;
    api.getAdminOverview(token).then(setOverview).catch(e => setErr(e.message));
  }, [token, currentUser]);

  useEffect(() => {
    if (!token || currentUser?.role !== 'admin') return;
    if (tab === 'reports') api.getAdminReports(token).then(d => setReports(d.data || [])).catch(e => { setReports('error'); toast.error(e.message); });
    if (tab === 'members') api.getAdminUsers(token, userSearch).then(d => setUsers(d.data || [])).catch(e => { setUsers('error'); toast.error(e.message); });
  }, [tab, token, currentUser, userSearch]);

  if (currentUser?.role !== 'admin') {
    return (
      <div className="v2 v2-flat">
        <V2Header />
        <main className="v2-main">
          <span className="v2-eyebrow">Community operations　 /　 Staff only</span>
          <h1>Staff only</h1>
          <p>This area requires administrator access.</p>
          <Link className="v2-btn" to="/" style={{ textDecoration: 'none' }}>Back to Discover　↗</Link>
        </main>
        <V2Footer />
      </div>
    );
  }

  const resolveReport = async (id, status, removePost = false) => {
    try {
      await api.resolveAdminReport(token, id, status, removePost);
      setReports(r => r.filter(x => x.id !== id));
      toast.success(`Report ${status}`);
    } catch (e) { toast.error(e.message); }
  };

  const toggleSuspend = async (u) => {
    try {
      const r = await api.suspendUser(token, u.id, !u.suspended);
      setUsers(list => list.map(x => x.id === u.id ? { ...x, suspended: r.suspended } : x));
      toast.success(r.suspended ? `${u.username} suspended` : `${u.username} restored`);
    } catch (e) { toast.error(e.message); }
  };

  const u = overview?.users || {};
  const c = overview?.content || {};
  const e = overview?.email || {};

  return (
    <div className="v2 v2-flat">
      <V2Header />
      <main className="v2-main">
        <span className="v2-eyebrow">Community operations　 /　 Staff only</span>
        <h1>Review queue</h1>
        <div className="v2-tabs" role="tablist">
          {[['reports', `Reports${overview?.moderation?.pendingReports > 0 ? ` (${overview.moderation.pendingReports})` : ''}`], ['members', 'Members'], ['overview', 'Overview']].map(([k, l]) => (
            <button key={k} className={`v2-tab${tab === k ? ' active' : ''}`} role="tab" aria-selected={tab === k} onClick={() => setTab(k)}>{l}</button>
          ))}
        </div>

        {err && <p role="alert" style={{ color: '#ff704b', opacity: 1 }}>{err}</p>}

        {tab === 'reports' && (
          <>
            <h2>Needs attention</h2>
            {!reports ? <p>Loading…</p> : reports === 'error' ? (
              <p>Report queue unavailable right now — check that the database is connected.</p>
            ) : reports.length === 0 ? (
              <p>No pending reports.</p>
            ) : reports.map(r => (
              <div key={r.id} className="v2-line" style={{ gridTemplateColumns: '22% 1fr auto' }}>
                <span className="v2-eyebrow">{r.status === 'open' ? 'Open' : 'High'}</span>
                <span>
                  <strong>{r.reason || 'No reason given'}</strong>
                  <p>
                    {r.targetType || 'Forum post'} · reported by {r.reportedBy || 'unknown'}{r.createdAt ? ` · ${new Date(r.createdAt).toLocaleDateString()}` : ''}
                    {r.caseId ? ` · ${r.caseId}` : ''}
                    {r.post ? ` — @${r.post.author}: ${(r.post.body || '').slice(0, 90)}` : r.targetType ? ` — ${r.evidence?.summary || 'see evidence snapshot'}` : ' — Post no longer exists'}
                  </p>
                </span>
                <span style={{ display: 'flex', gap: 8 }}>
                  {r.post?.threadId && <Link className="v2-ghost v2-btn" style={{ margin: 0, padding: '6px 12px', fontSize: 12 }} to={`/forums?thread=${r.post.threadId}`}>Open</Link>}
                  <button className="v2-ghost v2-btn" style={{ margin: 0, padding: '6px 12px', fontSize: 12 }} onClick={() => resolveReport(r.id, 'dismissed')}>Dismiss</button>
                  {r.post && <button className="v2-ghost v2-btn" style={{ margin: 0, padding: '6px 12px', fontSize: 12 }} onClick={() => resolveReport(r.id, 'resolved', true)}>Remove post</button>}
                  <button className="v2-btn" style={{ margin: 0, padding: '6px 12px', fontSize: 12 }} onClick={() => resolveReport(r.id, 'resolved')}>Resolve</button>
                </span>
              </div>
            ))}
          </>
        )}

        {tab === 'members' && (
          <>
            <label className="v2-label" htmlFor="v2-admin-q">Search members
              <input id="v2-admin-q" className="v2-field" placeholder="⌕　 Username…" value={userSearch} onChange={e => setUserSearch(e.target.value)} />
            </label>
            {!users ? <p>Loading…</p> : users === 'error' ? (
              <p>Member list unavailable right now — check that the database is connected.</p>
            ) : users.length === 0 ? (
              <p>No members match.</p>
            ) : users.map(x => (
              <div key={x.id} className="v2-line" style={{ gridTemplateColumns: '22% 1fr auto' }}>
                <span className="v2-eyebrow">{x.accountType || 'member'}{x.suspended ? ' · suspended' : ''}</span>
                <span>
                  <strong><Link to={`/u/${x.username}`}>{x.username}</Link></strong>
                  <p>{x.name || ''} · {x.role}{x.email ? ` · ${x.emailVerified ? '✓ ' : ''}${x.email}` : ''}{x.createdAt ? ` · joined ${new Date(x.createdAt).toLocaleDateString()}` : ''}</p>
                </span>
                <span>
                  {x.accountType !== 'system' && String(x.id) !== String(currentUser.id) && (
                    <button className="v2-ghost v2-btn" style={{ margin: 0, padding: '6px 12px', fontSize: 12 }} onClick={() => toggleSuspend(x)}>
                      {x.suspended ? 'Restore' : 'Suspend'}
                    </button>
                  )}
                </span>
              </div>
            ))}
          </>
        )}

        {tab === 'overview' && (
          <div className="v2-cards">
            <div className="v2-pane">
              <h2>Accounts</h2>
              {[['Genuine members', u.member], ['Seed accounts', u.seed], ['Demo', u.demo], ['System', u.system], ['Admin', u.admin], ['Total records', u.total]].map(([l, v]) => (
                <div key={l} className="v2-line" style={{ cursor: 'default', gridTemplateColumns: '1fr auto' }}>
                  <span><strong style={{ fontSize: 15 }}>{l}</strong></span>
                  <span className="v2-eyebrow">{v ?? 0}</span>
                </div>
              ))}
            </div>
            <div className="v2-pane">
              <h2>Content</h2>
              {[['Organic threads', c.organicThreads], ['Auto event threads', (c.threads ?? 0) - (c.organicThreads ?? 0)], ['Posts', c.posts], ['Events', c.events], ['Messages', c.messages], ['Active listings', c.activeListings], ['Businesses', c.businesses]].map(([l, v]) => (
                <div key={l} className="v2-line" style={{ cursor: 'default', gridTemplateColumns: '1fr auto' }}>
                  <span><strong style={{ fontSize: 15 }}>{l}</strong></span>
                  <span className="v2-eyebrow">{v ?? 0}</span>
                </div>
              ))}
            </div>
            <div className="v2-pane">
              <h2>Delivery</h2>
              {[['Sent', e.sent], ['Queued', e.pending], ['Failed', e.failed], ['Suppressed addresses', e.suppressed]].map(([l, v]) => (
                <div key={l} className="v2-line" style={{ cursor: 'default', gridTemplateColumns: '1fr auto' }}>
                  <span><strong style={{ fontSize: 15 }}>{l}</strong></span>
                  <span className="v2-eyebrow">{v ?? 0}</span>
                </div>
              ))}
            </div>
          </div>
        )}
      </main>
      <V2Footer />
    </div>
  );
};

export default AdminV2;
