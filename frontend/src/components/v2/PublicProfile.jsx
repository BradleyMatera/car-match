import { useState, useEffect, useContext } from 'react';
import { useParams, Link } from 'react-router-dom';
import api from '../../api/client';
import { applySEO } from '../../utils/seo';
import AuthContext from '../../context/AuthContext';
import { toast } from '../../utils/toast';
import { V2Header, V2Footer } from './Chrome';
import { ReportDialog, BlockButton } from '../Safety';

const JOURNAL_TYPE_LABELS = { maintenance: 'Maintenance', upgrade: 'Upgrade', event: 'Event' };

// Race layout for system accounts; human members get the same structure with
// bio, builds and connections. Machine provenance is always labeled.
const PublicProfileV2 = () => {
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
      .then(d => { if (alive) { setProfile(d.user || d); setStatus('ok'); } })
      .catch(() => { if (alive) setStatus('missing'); });
    return () => { alive = false; };
  }, [username]);

  useEffect(() => {
    if (!profile?.id) return;
    setSocial(null);
    api.getSocialStats(profile.id, token).then(setSocial).catch(() => {});
  }, [profile?.id, token]);

  useEffect(() => {
    applySEO({
      title: profile ? `${profile.name || profile.username} — CarMatch` : 'Member Profile — CarMatch',
      description: profile?.biography?.slice(0, 150) || `CarMatch member profile for ${username}`,
    });
  }, [profile, username]);

  const toggleFollow = async () => {
    if (!token || !profile?.id || followBusy) return;
    setFollowBusy(true);
    try {
      if (social?.viewerFollowing) await api.unfollowUser(token, profile.id);
      else await api.followUser(token, profile.id);
      setSocial(await api.getSocialStats(profile.id, token));
    } catch (err) {
      toast.error(err.message || 'Could not update follow');
    } finally {
      setFollowBusy(false);
    }
  };

  if (status === 'loading') {
    return <div className="v2 v2-race"><V2Header /><main className="v2-main"><p>Loading member…</p></main><V2Footer /></div>;
  }
  if (status === 'missing' || !profile) {
    return (
      <div className="v2 v2-race">
        <V2Header />
        <main className="v2-main">
          <span className="v2-eyebrow">Member directory</span>
          <h1>Not found<span>.</span></h1>
          <p>This profile is private or doesn’t exist.</p>
          <Link className="v2-btn" to="/members" style={{ textDecoration: 'none' }}>Browse members　↗</Link>
        </main>
        <V2Footer />
      </div>
    );
  }

  const isSystem = profile.accountType === 'system' || profile.accountType === 'demo';
  const stats = profile.stats || {};
  const cars = profile.cars || [];
  const connections = profile.connections || {};
  const isSelf = currentUser && profile.id && String(currentUser.id) === String(profile.id);
  const memberSince = profile.createdAt ? new Date(profile.createdAt).toLocaleDateString('en-US', { month: 'long', year: 'numeric' }) : null;

  return (
    <div className="v2 v2-race">
      <V2Header />
      <main className="v2-main">
        <span className="v2-eyebrow">{isSystem ? 'Publisher　 /　 System account' : 'Member　 /　 ' + (memberSince || 'Profile')}</span>
        <h1>{(profile.name || profile.username).toUpperCase()}<span>.</span></h1>
        <p>
          @{profile.displayTag || profile.username}
          {isSystem && ' — automated event discovery. This account imports listings and opens event discussions.'}
          {!isSystem && profile.biography ? ` — ${profile.biography}` : ''}
        </p>
        {isSystem && (
          <div className="v2-pane" style={{ margin: '20px 0' }}>
            <h2>About these listings</h2>
            <p>Imported via SerpAPI. Check dates with the original organizer before making plans.</p>
          </div>
        )}
        <div className="v2-tabs" role="tablist" aria-label="Profile statistics">
          <span className="v2-tab">{stats.events ?? 0} events</span>
          <span className="v2-tab">{stats.threads ?? 0} threads</span>
          <span className="v2-tab">{stats.posts ?? 0} posts</span>
          <span className="v2-tab">{social?.followers ?? 0} followers</span>
          <span className="v2-tab">{cars.length} {cars.length === 1 ? 'vehicle' : 'vehicles'}</span>
        </div>

        <div className="v2-two">
          <div>
            {cars[0] ? (
              <figure>
                {cars[0].image || cars[0].photo ? (
                  <img src={cars[0].image || cars[0].photo} alt={cars[0].name || 'Vehicle'} style={{ width: '100%', aspectRatio: 1.5, objectFit: 'cover' }} loading="lazy" />
                ) : (
                  <div className="v2-pic v2-p7" role="img" aria-label="Vehicle photo pending" />
                )}
                <span className="v2-eyebrow">Garage　 /　 {cars[0].year || 'Build'}</span>
                <h2>{cars[0].name || `${cars[0].make || ''} ${cars[0].model || ''}`.trim() || 'Vehicle'}</h2>
                <p>{cars[0].description?.slice(0, 140) || `${cars[0].make || ''} ${cars[0].model || ''}`.trim()}</p>
                {(cars[0].journal || []).length > 0 && (
                  <>
                    <span className="v2-eyebrow">Build journal</span>
                    {[...cars[0].journal]
                      .sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')))
                      .slice(0, 3)
                      .map(e => (
                        <div key={e.id} className="v2-line" style={{ cursor: 'default' }}>
                          <span className="v2-eyebrow">{JOURNAL_TYPE_LABELS[e.type] ? `${JOURNAL_TYPE_LABELS[e.type]}　 /　 ` : ''}{e.date || '—'}</span>
                          <span><strong>{e.title}</strong>{e.note && <p>{e.note.slice(0, 90)}</p>}</span>
                          <span aria-hidden="true">↗</span>
                        </div>
                      ))}
                  </>
                )}
              </figure>
            ) : (
              <figure>
                <div className="v2-pic v2-p7" role="img" aria-label="Workshop photography" />
                <span className="v2-eyebrow">Garage</span>
                <h2>No builds shown</h2>
                <p>{isSelf ? 'Add a vehicle from your profile garage.' : 'Nothing shared yet.'}</p>
              </figure>
            )}
            {!isSelf && currentUser && (
              <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'center' }}>
                <button className={`v2-btn${social?.viewerFollowing ? ' v2-ghost' : ''}`} onClick={toggleFollow} disabled={followBusy}>
                  {social?.viewerFollowing ? 'Following' : 'Follow'}
                </button>
                <button className="v2-ghost v2-btn" onClick={() => setReportOpen(true)}>Report</button>
                <BlockButton token={token} userId={String(profile.id)} username={profile.username} />
              </div>
            )}
            {isSelf && <Link className="v2-btn" to="/profile" style={{ textDecoration: 'none' }}>Edit profile　↗</Link>}
            {reportOpen && (
              <ReportDialog token={token} targetType="user" targetId={String(profile.id)}
                label={`member ${profile.username}`} onClose={() => setReportOpen(false)} />
            )}
          </div>
          <aside className="v2-aside">
            <h2>{isSystem ? 'Recent imports' : 'In the garage'}</h2>
            {cars.slice(1, 5).map((car, i) => (
              <div key={car.id || i} className="v2-line" style={{ cursor: 'default' }}>
                <span className="v2-eyebrow">{car.year || '—'}</span>
                <span><strong>{car.name || `${car.make || ''} ${car.model || ''}`.trim() || 'Vehicle'}</strong><p>{car.privacy === 'private' ? 'Private' : 'Garage record'}{(car.journal || []).length > 0 && ` · ${car.journal.length} journal ${car.journal.length === 1 ? 'entry' : 'entries'}`}</p></span>
                <span aria-hidden="true">↗</span>
              </div>
            ))}
            {cars.length <= 1 && <p style={{ fontSize: 15 }}>{cars.length === 0 ? 'No vehicles on record.' : 'One vehicle on record.'}</p>}
            {(profile.carInterests || []).length > 0 && (
              <>
                <h2 style={{ marginTop: 24 }}>Interests</h2>
                {profile.carInterests.slice(0, 5).map(i => (
                  <div key={i} className="v2-line" style={{ cursor: 'default' }}>
                    <span className="v2-eyebrow">Interest</span>
                    <span><strong>{i}</strong></span>
                    <span aria-hidden="true">↗</span>
                  </div>
                ))}
              </>
            )}
            {(connections.website || connections.instagram || connections.twitter || profile.email) && (
              <>
                <h2 style={{ marginTop: 24 }}>Connect</h2>
                {connections.website && <a className="v2-line" href={connections.website} target="_blank" rel="noopener noreferrer"><span className="v2-eyebrow">Link</span><span><strong>Website</strong></span><span aria-hidden="true">↗</span></a>}
                {connections.instagram && <a className="v2-line" href={`https://instagram.com/${connections.instagram.replace(/^@/, '')}`} target="_blank" rel="noopener noreferrer"><span className="v2-eyebrow">Social</span><span><strong>Instagram</strong></span><span aria-hidden="true">↗</span></a>}
                {connections.twitter && <a className="v2-line" href={`https://x.com/${connections.twitter.replace(/^@/, '')}`} target="_blank" rel="noopener noreferrer"><span className="v2-eyebrow">Social</span><span><strong>X</strong></span><span aria-hidden="true">↗</span></a>}
                {profile.email && <a className="v2-line" href={`mailto:${profile.email}`}><span className="v2-eyebrow">Mail</span><span><strong>Email</strong></span><span aria-hidden="true">↗</span></a>}
              </>
            )}
          </aside>
        </div>
      </main>
      <V2Footer />
    </div>
  );
};

export default PublicProfileV2;
