import { useContext, useEffect, useMemo, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import api from '../../api/client';
import AuthContext from '../../context/AuthContext';
import { applySEO } from '../../utils/seo';
import { V2Header, V2Footer } from './Chrome';
import { Reveal } from '../../motion/primitives';
import Marketplace from '../Marketplace';

const CATS = [['', 'All listings'], ['parts', 'Parts'], ['vehicles', 'Vehicles'], ['tools', 'Tools'], ['services', 'Services'], ['saved', 'Saved']];
const CONDITIONS = [['', 'Any condition'], ['new', 'New'], ['used', 'Used'], ['refurbished', 'Refurbished'], ['for-parts', 'For parts']];
const PICS = [0, 1, 2, 3, 4, 6];

const loc = (l) => [l?.location?.city, l?.location?.state].filter(Boolean).join(', ') || l?.location || 'Location TBA';
const money = (p) => (p == null ? 'Price on request' : `$${Number(p).toLocaleString()}`);
const PIC_FALLBACK = (i) => `v2-pic v2-p${PICS[i % PICS.length]}`;

const MarketplaceV2 = () => {
  const { currentUser, token } = useContext(AuthContext);
  const location = useLocation();
  const params = new URLSearchParams(location.search);
  const delegated = params.get('listing') || params.get('new');

  const [listings, setListings] = useState([]);
  const [savedIds, setSavedIds] = useState([]);
  const [cat, setCat] = useState('');
  const [q, setQ] = useState('');
  const [cond, setCond] = useState('');
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    applySEO({ title: 'Marketplace — CarMatch', description: 'Parts, cars, tools and services from members.' });
    if (delegated) return;
    (async () => {
      setLoading(true);
      try {
        const r = await api.getListings({ pageSize: 60 });
        setListings(Array.isArray(r) ? r : r?.items || r?.listings || []);
        setError(null);
      } catch {
        setListings([]);
        setError('Listings are unavailable right now.');
      } finally {
        setLoading(false);
      }
      if (token) {
        try {
          const s = await api.getSavedListings(token);
          setSavedIds((s || []).map(l => String(l._id || l.id)));
        } catch { setSavedIds([]); }
      }
    })();
  }, [delegated, token]);

  const active = useMemo(() => listings.filter(l => l.status === 'active' || !l.status), [listings]);
  const visible = useMemo(() => {
    let list = cat === 'saved'
      ? active.filter(l => savedIds.includes(String(l._id || l.id)))
      : cat ? active.filter(l => l.category === cat) : active;
    if (cond) list = list.filter(l => l.condition === cond);
    if (q.trim()) list = list.filter(l => `${l.title} ${l.description || ''}`.toLowerCase().includes(q.trim().toLowerCase()));
    return list;
  }, [active, cat, cond, q, savedIds]);

  const spotlight = useMemo(() => visible.find(l => l.category === 'vehicles') || visible[0], [visible]);
  const cards = visible.filter(l => l !== spotlight).slice(0, 6);

  if (delegated) {
    return (
      <div className="v2">
        <V2Header />
        <main className="v2-main"><Marketplace /></main>
        <V2Footer />
      </div>
    );
  }

  const card = (l, i) => (
    <Reveal as="figure" key={l._id || l.id} delay={i * 0.05} y={16}>
      <Link to={`/marketplace?listing=${l._id || l.id}`} aria-label={`View ${l.title}`}>
        {l.photos?.[0] ? (
          <img src={l.photos[0]} alt={l.title} style={{ width: '100%', aspectRatio: 1.5, objectFit: 'cover' }} loading="lazy" />
        ) : (
          <div className={PIC_FALLBACK(i)} role="img" aria-label="Listing photo pending" />
        )}
      </Link>
      <span className="v2-eyebrow">{loc(l)} · {l.condition || 'Listed'}</span>
      <h2><Link to={`/marketplace?listing=${l._id || l.id}`} style={{ color: 'inherit' }}>{l.title}</Link></h2>
      <p>{money(l.price)}　 /　 {l.category}{l.fitment ? `　 /　 ${l.fitment}` : '　 /　 Fitment not specified'}</p>
    </Reveal>
  );

  return (
    <div className="v2 v2-flat">
      <V2Header />
      <main className="v2-main">
        <span className="v2-eyebrow">Classifieds{currentUser?.location?.state ? `　 /　 ${currentUser.location.state}` : ''}</span>
        <h1>Parts &amp; cars</h1>
        <div className="v2-tabs" role="tablist">
          {CATS.map(([k, l]) => (
            <button key={k || 'all'} className={`v2-tab${cat === k ? ' active' : ''}`} role="tab" aria-selected={cat === k} onClick={() => setCat(k)}>{l}</button>
          ))}
        </div>
        <div className="v2-bar">
          <label className="v2-label" style={{ flex: 2 }} htmlFor="v2-m-q">Search
            <input id="v2-m-q" className="v2-field" value={q} onChange={e => setQ(e.target.value)} placeholder="⌕　 Search by keyword" />
          </label>
          <label className="v2-label" htmlFor="v2-m-cond">Condition
            <select id="v2-m-cond" className="v2-field" value={cond} onChange={e => setCond(e.target.value)}>
              {CONDITIONS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
            </select>
          </label>
          {currentUser && <Link className="v2-btn" to="/marketplace?new=1" style={{ textDecoration: 'none', alignSelf: 'end' }}>List an item　↗</Link>}
        </div>

        {error && <p role="alert" style={{ color: '#ff704b', opacity: 1 }}>{error}</p>}
        {cat === 'saved' && !currentUser ? (
          <p>Sign in to see your saved listings.</p>
        ) : (
          <>
            <div className="v2-cards">{cards.map(card)}</div>
            {visible.length === 0 && !loading && <p>No listings match these filters.</p>}
            {spotlight && (
              <div className="v2-two" style={{ alignItems: 'center' }}>
                <div>
                  {spotlight.photos?.[0] ? (
                    <img src={spotlight.photos[0]} alt={spotlight.title} style={{ width: '100%', aspectRatio: 1.5, objectFit: 'cover' }} loading="lazy" />
                  ) : (
                    <div className="v2-pic v2-p6" role="img" aria-label="Listing photo pending" />
                  )}
                </div>
                <aside className="v2-aside">
                  <span className="v2-eyebrow">{spotlight.category === 'vehicles' ? 'Vehicle spotlight' : 'Spotlight'}</span>
                  <h2>{spotlight.title}</h2>
                  <p>{spotlight.description?.slice(0, 160)}{spotlight.description?.length > 160 ? '…' : ''}<br />{loc(spotlight)} · {money(spotlight.price)}</p>
                  <Link className="v2-btn" to={`/marketplace?listing=${spotlight._id || spotlight.id}`} style={{ textDecoration: 'none' }}>View listing　↗</Link>
                </aside>
              </div>
            )}
          </>
        )}
      </main>
      <V2Footer />
    </div>
  );
};

export default MarketplaceV2;
