import React, { useState, useEffect, useContext } from 'react';
import { useParams, Link } from 'react-router-dom';
import api from '../../api/client';
import { applySEO } from '../../utils/seo';
import AuthContext from '../../context/AuthContext';
import { toast } from '../../utils/toast';
import Icon from '../Icons';
import './PublicProfile.css';
import { ReportDialog, BlockButton } from '../Safety';

const PublicProfile = () => {
  const { username } = useParams();
  const { currentUser, token } = useContext(AuthContext);
  const [reportOpen, setReportOpen] = useState(false);
  const [profile, setProfile] = useState(null);
  const [status, setStatus] = useState('loading');
  const [social, setSocial] = useState(null);
  const [followBusy, setFollowBusy] = useState(false);

  useEffect(() => {
    let alive = true;
    setStatus('loading');
    api.getPublicProfile(username)
      .then((d) => { if (alive) { setProfile(d.user || d); setStatus('ok'); } })
      .catch(() => { if (alive) setStatus('missing'); });
    return () => { alive = false; };
  }, [username]);

  useEffect(() => {
    if (!profile?.id) return;
    api.getSocialStats(profile.id, token).then(setSocial).catch(() => {});
  }, [profile?.id, token]);

  const toggleFollow = async () => {
    if (!token || !profile?.id || followBusy) return;
    setFollowBusy(true);
    try {
      if (social?.viewerFollowing) {
        await api.unfollowUser(token, profile.id);
      } else {
        await api.followUser(token, profile.id);
      }
      setSocial(await api.getSocialStats(profile.id, token));
    } catch (err) {
      toast.error(err.message || 'Could not update follow');
    } finally {
      setFollowBusy(false);
    }
  };

  useEffect(() => {
    return applySEO({
      title: profile ? `${profile.name || profile.username} — @${profile.username}` : 'Member Profile',
      description: profile?.biography?.slice(0, 150) || `CarMatch member profile for ${username}`,
      canonical: `https://bradleymatera.github.io/car-match/u/${username}`,
    });
  }, [profile, username]);

  if (status === 'loading') {
    return <div className="public-profile"><div className="pp-loading">Loading member…</div></div>;
  }
  if (status === 'missing' || !profile) {
    return (
      <div className="public-profile">
        <div className="pp-missing">
          <h2>Member not found</h2>
          <p>This profile is private or doesn't exist.</p>
          <Link className="btn btn-primary" to="/">Back to Discover</Link>
        </div>
      </div>
    );
  }

  const stats = profile.stats || {};
  const memberSince = profile.createdAt ? new Date(profile.createdAt).toLocaleDateString('en-US', { month: 'long', year: 'numeric' }) : null;
  const initials = (profile.name || profile.username || '?').split(' ').map(w => w[0]).slice(0, 2).join('').toUpperCase();
  const connections = profile.connections || {};

  return (
    <div className="public-profile">
      <header className="pp-plate">
        <div className="pp-identity">
          <div className="pp-avatar">
            {profile.profileImage
              ? <img src={profile.profileImage} alt={`${profile.username}'s avatar`} />
              : <span className="pp-avatar-initials" aria-hidden="true">{initials}</span>}
          </div>
          <div className="pp-id-text">
            <h1>{profile.name || profile.username}</h1>
            <div className="pp-tagline">
              <span className="pp-tag">@{profile.displayTag || profile.username}</span>
              {profile.premiumStatus && <span className="pp-premium">Premium</span>}
              {profile.accountType && profile.accountType !== 'member' && (
                <span className="pp-account-type">{profile.accountType === 'admin' ? 'Staff' : profile.accountType === 'demo' ? 'Demo' : profile.accountType === 'system' ? 'System' : 'Seed'}</span>
              )}
            </div>
            <div className="pp-meta">
              {(profile.location?.city || profile.location?.state) && (
                <span><Icon name="pin" size={12} /> {[profile.location.city, profile.location.state].filter(Boolean).join(', ')}</span>
              )}
              {memberSince && <span>Member since {memberSince}</span>}
            </div>
          </div>
        </div>
        <div className="pp-stats">
          <div className="pp-stat"><strong>{social?.followers ?? 0}</strong><span>Followers</span></div>
          <div className="pp-stat"><strong>{social?.following ?? 0}</strong><span>Following</span></div>
          <div className="pp-stat"><strong>{stats.events ?? 0}</strong><span>Events</span></div>
          <div className="pp-stat"><strong>{stats.threads ?? 0}</strong><span>Threads</span></div>
          <div className="pp-stat"><strong>{stats.posts ?? 0}</strong><span>Posts</span></div>
          <div className="pp-stat"><strong>{(profile.cars || []).length}</strong><span>Garage</span></div>
          <div className="pp-stat"><strong>{stats.listings ?? 0}</strong><span>Listings</span></div>
        </div>
        {currentUser && profile.id && String(currentUser.id) !== String(profile.id) && (
          <div className="pp-actions">
            <button
              className={`btn ${social?.viewerFollowing ? 'btn-secondary' : 'btn-primary'}`}
              onClick={toggleFollow}
              disabled={followBusy}
            >
              {social?.viewerFollowing ? 'Following' : 'Follow'}
            </button>
            <Link className="btn" to={`/messages?to=${encodeURIComponent(profile.username)}`}>Message</Link>
            <button className="btn btn-small" onClick={() => setReportOpen(true)}>Report</button>
            <BlockButton token={token} userId={String(profile.id)} username={profile.username} />
          </div>
        )}
        {reportOpen && (
          <ReportDialog token={token} targetType="user" targetId={String(profile.id)}
            label={`member ${profile.username}`} onClose={() => setReportOpen(false)} />
        )}
      </header>

      {profile.biography && (
        <section className="pp-section">
          <h2 className="pp-heading">// About</h2>
          <p className="pp-bio">{profile.biography}</p>
        </section>
      )}

      {(profile.carInterests || []).length > 0 && (
        <section className="pp-section">
          <h2 className="pp-heading">// Interests</h2>
          <div className="pp-chips">
            {profile.carInterests.map((i) => <span key={i} className="pp-chip">{i}</span>)}
          </div>
        </section>
      )}

      {(profile.cars || []).length > 0 && (
        <section className="pp-section">
          <h2 className="pp-heading">// Garage</h2>
          <div className="pp-garage">
            {profile.cars.map((car, idx) => (
              <article key={car.id || idx} className="pp-car">
                <div className="pp-car-year">{car.year || '—'}</div>
                <div className="pp-car-body">
                  <h3>{car.name || `${car.make || ''} ${car.model || ''}`.trim() || 'Vehicle'}</h3>
                  {(car.make || car.model) && car.name && <p className="pp-car-mm">{car.make} {car.model}</p>}
                  {car.description && <p className="pp-car-desc">{car.description}</p>}
                </div>
              </article>
            ))}
          </div>
        </section>
      )}

      {(connections.instagram || connections.twitter || connections.website || profile.email) && (
        <section className="pp-section">
          <h2 className="pp-heading">// Connect</h2>
          <div className="pp-links">
            {connections.website && <a href={connections.website} target="_blank" rel="noopener noreferrer">Website</a>}
            {connections.instagram && <a href={`https://instagram.com/${connections.instagram.replace(/^@/, '')}`} target="_blank" rel="noopener noreferrer">Instagram</a>}
            {connections.twitter && <a href={`https://x.com/${connections.twitter.replace(/^@/, '')}`} target="_blank" rel="noopener noreferrer">X</a>}
            {profile.email && <a href={`mailto:${profile.email}`}>{profile.email}</a>}
          </div>
        </section>
      )}
    </div>
  );
};

export default PublicProfile;
