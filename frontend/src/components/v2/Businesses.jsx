import { useContext, useEffect, useMemo, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import api from '../../api/client';
import AuthContext from '../../context/AuthContext';
import { applySEO } from '../../utils/seo';
import { V2Header, V2Footer } from './Chrome';
import { Reveal } from '../../motion/primitives';
import BusinessDirectory from '../BusinessDirectory';

const CATEGORIES = [
  ['', 'All services'], ['repair-shop', 'Repair shop'], ['parts-store', 'Parts store'],
  ['performance-shop', 'Performance'], ['fabrication', 'Fabrication'], ['detailing', 'Detailing'],
  ['towing', 'Towing'], ['roadside-service', 'Roadside'], ['general-automotive', 'General'],
];

const provenance = (b) => {
  if (b.claimedBy || b.ownerId && b.ownerId !== 'import') return 'Owner claimed';
  if (b.discovered || b.sourceKey) return 'Imported listing';
  return 'Member listed';
};

const BusinessesV2 = () => {
  const { currentUser } = useContext(AuthContext);
  const location = useLocation();
  const params = new URLSearchParams(location.search);
  const delegated = params.get('biz') || params.get('new');

  const [businesses, setBusinesses] = useState([]);
  const [town, setTown] = useState('');
  const [service, setService] = useState('');
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(true);

  const load = async (q = town, category = service) => {
    setLoading(true);
    try {
      const p = {};
      if (q.trim()) p.q = q.trim();
      if (category) p.category = category;
      const r = await api.getBusinesses(p);
      setBusinesses(r.data || r.businesses || r || []);
      setError(null);
    } catch {
      setBusinesses([]);
      setError('The directory is unavailable right now.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    applySEO({ title: 'Shops — CarMatch', description: 'Find automotive businesses near you.' });
    if (!delegated) load('', '');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [delegated]);

  const featured = businesses[0];
  const nearby = businesses.slice(1, 6);

  if (delegated) {
    return (
      <div className="v2">
        <V2Header />
        <main className="v2-main"><BusinessDirectory /></main>
        <V2Footer />
      </div>
    );
  }

  const row = (b, meta) => (
    <Link key={b.id || b._id} className="v2-line" to={`/businesses?biz=${b.id || b._id}`}>
      <span className="v2-eyebrow">{meta}</span>
      <span><strong>{b.businessName}</strong><p>{(b.services?.[0] || b.category || 'Automotive').replace(/-/g, ' ')} · {provenance(b)}</p></span>
      <span aria-hidden="true">↗</span>
    </Link>
  );

  return (
    <div className="v2 v2-paper">
      <V2Header />
      <main className="v2-main">
        <span className="v2-eyebrow">Local directory{currentUser?.location?.city ? `　 /　 ${currentUser.location.city}` : ''}</span>
        <h1>Find a <em>specialist</em></h1>
        <div className="v2-bar">
          <label className="v2-label" style={{ flex: 2 }} htmlFor="v2-b-town">Town or ZIP
            <input id="v2-b-town" className="v2-field" value={town} onChange={e => setTown(e.target.value)} placeholder="Chicago, IL"
              onKeyDown={e => e.key === 'Enter' && load()} />
          </label>
          <label className="v2-label" htmlFor="v2-b-svc">Service
            <select id="v2-b-svc" className="v2-field" value={service} onChange={e => setService(e.target.value)}>
              {CATEGORIES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
            </select>
          </label>
          <button className="v2-btn" style={{ alignSelf: 'end' }} onClick={() => load()}>Search shops　↗</button>
        </div>

        {error && <p role="alert" style={{ color: '#ff704b', opacity: 1 }}>{error}</p>}
        {businesses.length === 0 && !loading && !error && <p>No shops found — try a wider search.</p>}

        <div className="v2-two">
          <div>
            {featured && (
              <figure>
                {featured.photos?.[0] ? (
                  <img src={featured.photos[0]} alt={featured.businessName} style={{ width: '100%', aspectRatio: 1.5, objectFit: 'cover' }} loading="lazy" />
                ) : (
                  <div className="v2-pic v2-p3" role="img" aria-label="Workshop photography" />
                )}
                <span className="v2-eyebrow">{featured.category?.replace(/-/g, ' ') || 'Workshop'}　 /　 {provenance(featured)}</span>
                <h2>{featured.businessName}</h2>
                <p>{featured.description?.slice(0, 160) || `${[featured.city, featured.state].filter(Boolean).join(', ')}`}</p>
                {featured.rating > 0 && <p style={{ fontSize: 14 }}>Provider rating {featured.rating.toFixed(1)} · {featured.reviewCount || 0} listed {featured.reviewCount === 1 ? 'review' : 'reviews'}</p>}
                <Link className="v2-btn" to={`/businesses?biz=${featured.id || featured._id}`} style={{ textDecoration: 'none' }}>View workshop　↗</Link>
              </figure>
            )}
          </div>
          <aside className="v2-aside">
            <h2>Nearby shops</h2>
            {nearby.map((b, i) => (
              <Reveal key={b.id || b._id} delay={i * 0.04} y={12}>
                {row(b, [b.city, b.state].filter(Boolean).join(', ') || '—')}
              </Reveal>
            ))}
            {nearby.length === 0 && featured && <p style={{ fontSize: 15 }}>Only one result matched.</p>}
            {nearby.length === 0 && !featured && !loading && <p style={{ fontSize: 15 }}>{error || 'No shops listed yet.'}</p>}
          </aside>
        </div>

        <div className="v2-pane">
          <h2>Run a workshop?</h2>
          <p>Claim an existing listing or add your services to the directory.</p>
          {currentUser ? (
            <Link className="v2-btn" to="/businesses?new=1" style={{ textDecoration: 'none' }}>Manage a shop　↗</Link>
          ) : (
            <Link className="v2-btn" to="/login" style={{ textDecoration: 'none' }}>Sign in to manage　↗</Link>
          )}
        </div>
      </main>
      <V2Footer />
    </div>
  );
};

export default BusinessesV2;
