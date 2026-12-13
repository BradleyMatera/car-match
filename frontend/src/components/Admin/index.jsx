import React, { useState, useEffect, useContext } from 'react';
import { Link } from 'react-router-dom';
import api from '../../api/client';
import { applySEO } from '../../utils/seo';
import { toast } from '../../utils/toast';
import AuthContext from '../../context/AuthContext';
import './Admin.css';

const Admin = () => {
  const { currentUser, token } = useContext(AuthContext);
  const [overview, setOverview] = useState(null);
  const [reports, setReports] = useState(null);
  const [users, setUsers] = useState(null);
  const [tab, setTab] = useState('overview');
  const [userSearch, setUserSearch] = useState('');
  const [err, setErr] = useState(null);

  useEffect(() => {
    return applySEO({
      title: 'Administration — CarMatch',
      description: 'CarMatch platform administration.',
      canonical: 'https://bradleymatera.github.io/car-match/admin',
    });
  }, []);

  useEffect(() => {
    if (!token || currentUser?.role !== 'admin') return;
    api.getAdminOverview(token).then(setOverview).catch(e => setErr(e.message));
  }, [token, currentUser]);

  useEffect(() => {
    if (!token || currentUser?.role !== 'admin') return;
    if (tab === 'reports') api.getAdminReports(token).then(d => setReports(d.data || [])).catch(e => toast.error(e.message));
    if (tab === 'users') api.getAdminUsers(token, userSearch).then(d => setUsers(d.data || [])).catch(e => toast.error(e.message));
  }, [tab, token, currentUser, userSearch]);

  if (currentUser?.role !== 'admin') {
    return (
      <div className="admin-page">
        <div className="admin-denied">
          <h2>Admin access required</h2>
          <Link to="/" className="btn btn-primary">Back to Discover</Link>
        </div>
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
    <div className="admin-page">
      <header className="admin-head">
        <h1>Administration</h1>
        <div className="admin-tabs">
          {['overview', 'reports', 'users'].map(t => (
            <button key={t} className={`admin-tab ${tab === t ? 'active' : ''}`} onClick={() => setTab(t)}>
              {t === 'reports' && overview?.moderation?.pendingReports > 0
                ? `Reports (${overview.moderation.pendingReports})`
                : t[0].toUpperCase() + t.slice(1)}
            </button>
          ))}
        </div>
      </header>

      {err && <div className="admin-error">{err}</div>}

      {tab === 'overview' && overview && (
        <div className="admin-grid">
          <section className="admin-card">
            <h3>Accounts</h3>
            <div className="admin-stat-row"><span>Genuine members</span><strong>{u.member ?? 0}</strong></div>
            <div className="admin-stat-row"><span>Seed accounts</span><strong>{u.seed ?? 0}</strong></div>
            <div className="admin-stat-row"><span>Demo</span><strong>{u.demo ?? 0}</strong></div>
            <div className="admin-stat-row"><span>System</span><strong>{u.system ?? 0}</strong></div>
            <div className="admin-stat-row"><span>Admin</span><strong>{u.admin ?? 0}</strong></div>
            <div className="admin-stat-row total"><span>Total records</span><strong>{u.total ?? 0}</strong></div>
          </section>
          <section className="admin-card">
            <h3>Content</h3>
            <div className="admin-stat-row"><span>Organic threads</span><strong>{c.organicThreads ?? 0}</strong></div>
            <div className="admin-stat-row"><span>Auto event threads</span><strong>{(c.threads ?? 0) - (c.organicThreads ?? 0)}</strong></div>
            <div className="admin-stat-row"><span>Posts</span><strong>{c.posts ?? 0}</strong></div>
            <div className="admin-stat-row"><span>Events</span><strong>{c.events ?? 0}</strong></div>
            <div className="admin-stat-row"><span>Messages</span><strong>{c.messages ?? 0}</strong></div>
            <div className="admin-stat-row"><span>Active listings</span><strong>{c.activeListings ?? 0}</strong></div>
            <div className="admin-stat-row"><span>Businesses</span><strong>{c.businesses ?? 0}</strong></div>
          </section>
          <section className="admin-card">
            <h3>Email Pipeline</h3>
            <div className="admin-stat-row"><span>Sent</span><strong>{e.sent ?? 0}</strong></div>
            <div className="admin-stat-row"><span>Queued</span><strong>{e.pending ?? 0}</strong></div>
            <div className="admin-stat-row"><span>Failed</span><strong>{e.failed ?? 0}</strong></div>
            <div className="admin-stat-row"><span>Suppressed addresses</span><strong>{e.suppressed ?? 0}</strong></div>
          </section>
        </div>
      )}

      {tab === 'reports' && (
        <div className="admin-list">
          {!reports ? <p>Loading…</p> : reports.length === 0 ? (
            <p className="admin-empty">No pending reports.</p>
          ) : reports.map(r => (
            <div key={r.id} className="admin-report">
              <div className="admin-report-head">
                <span className="admin-report-reason">{r.reason || 'No reason given'}</span>
                <span className="admin-report-by">reported by {r.reportedBy || 'unknown'} · {r.createdAt ? new Date(r.createdAt).toLocaleDateString() : ''}</span>
              </div>
              {r.post ? (
                <div className="admin-report-post">
                  <Link to={`/forums?thread=${r.post.threadId}`}>@{r.post.author}</Link>: {r.post.body}
                </div>
              ) : <div className="admin-report-post admin-report-missing">Post no longer exists</div>}
              <div className="admin-report-actions">
                <button className="btn btn-secondary" onClick={() => resolveReport(r.id, 'dismissed')}>Dismiss</button>
                {r.post && <button className="btn btn-primary" onClick={() => resolveReport(r.id, 'resolved', true)}>Remove post</button>}
                <button className="btn btn-primary" onClick={() => resolveReport(r.id, 'resolved')}>Resolve</button>
              </div>
            </div>
          ))}
        </div>
      )}

      {tab === 'users' && (
        <div className="admin-list">
          <input className="admin-search" placeholder="Search username…" value={userSearch} onChange={e => setUserSearch(e.target.value)} />
          {!users ? <p>Loading…</p> : (
            <table className="admin-table">
              <thead><tr><th>User</th><th>Type</th><th>Role</th><th>Email</th><th>Joined</th><th></th></tr></thead>
              <tbody>
                {users.map(x => (
                  <tr key={x.id} className={x.suspended ? 'admin-row-suspended' : ''}>
                    <td><Link to={`/u/${x.username}`}>{x.username}</Link><div className="admin-user-sub">{x.name}</div></td>
                    <td>{x.accountType || 'member'}</td>
                    <td>{x.role}</td>
                    <td>{x.email ? (x.emailVerified ? '✓ ' + x.email : x.email) : '—'}</td>
                    <td>{x.createdAt ? new Date(x.createdAt).toLocaleDateString() : '—'}</td>
                    <td>
                      {x.accountType !== 'system' && String(x.id) !== String(currentUser.id) && (
                        <button className="admin-suspend-btn" onClick={() => toggleSuspend(x)}>
                          {x.suspended ? 'Restore' : 'Suspend'}
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}
    </div>
  );
};

export default Admin;
