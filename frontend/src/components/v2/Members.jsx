import { useContext, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import api from '../../api/client';
import AuthContext from '../../context/AuthContext';
import { applySEO } from '../../utils/seo';
import { V2Header, V2Footer } from './Chrome';
import { Reveal } from '../../motion/primitives';

const PICS = [4, 6, 8, 0, 1, 2];

const MembersV2 = () => {
  const { token, currentUser } = useContext(AuthContext);
  const [members, setMembers] = useState([]);
  const [status, setStatus] = useState('loading');
  const [q, setQ] = useState('');
  const debounceRef = useRef(null);

  useEffect(() => {
    applySEO({ title: 'Members — CarMatch', description: 'Builders, collectors and event organizers in the community.' });
  }, []);

  useEffect(() => {
    let alive = true;
    clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => {
      setStatus('loading');
      api.getMemberDirectory(q, token)
        .then(d => { if (alive) { setMembers((d.data || []).filter(m => m.username !== currentUser?.username)); setStatus('ok'); } })
        .catch(() => { if (alive) setStatus('error'); });
    }, 250);
    return () => { alive = false; clearTimeout(debounceRef.current); };
  }, [q, token, currentUser]);

  const intro = members.slice(0, 3);
  const rest = members.slice(3);

  const card = (m, i) => {
    const loc = [m.location?.city, m.location?.state].filter(Boolean).join(', ');
    const interest = m.carInterests?.[0] || 'Member';
    return (
      <Reveal as="figure" key={m.id || m.username} delay={i * 0.05} y={16}>
        <Link to={`/u/${m.username}`} aria-label={`View ${m.name || m.username}`}>
          {m.profileImage ? (
            <img src={m.profileImage} alt="" loading="lazy" style={{ width: '100%', aspectRatio: 1.5, objectFit: 'cover' }} />
          ) : (
            <div className={`v2-pic v2-p${PICS[i % PICS.length]}`} role="img" aria-label="Member portrait pending" />
          )}
        </Link>
        <span className="v2-eyebrow">{interest}</span>
        <h2><Link to={`/u/${m.username}`} style={{ color: 'inherit' }}>{m.name || m.username}</Link></h2>
        <p>@{m.displayTag || m.username}　{loc ? `·　${loc}` : ''}</p>
      </Reveal>
    );
  };

  return (
    <div className="v2 v2-paper">
      <V2Header />
      <main className="v2-main">
        <span className="v2-eyebrow">Community　 /　 Member directory</span>
        <h1>Meet the <em>builders</em></h1>
        <div className="v2-two">
          <div>
            <div className="v2-pic v2-p7" role="img" aria-label="Workshop photography" />
          </div>
          <aside className="v2-aside">
            <h2>Find your local circle</h2>
            <label className="v2-label" htmlFor="v2-mem-q">Name or interest
              <input id="v2-mem-q" className="v2-field" value={q} onChange={e => setQ(e.target.value)} placeholder="Restoration" type="search" />
            </label>
          </aside>
        </div>

        <h2>People to follow</h2>
        {status === 'loading' && <p>Loading members…</p>}
        {status === 'error' && <p>Couldn’t load members right now.</p>}
        {status === 'ok' && members.length === 0 && <p>No members match that search.</p>}
        {status === 'ok' && (
          <>
            <div className="v2-cards">{intro.map(card)}</div>
            {rest.map((m, i) => {
              const loc = [m.location?.city, m.location?.state].filter(Boolean).join(', ');
              return (
                <Reveal key={m.id || m.username} delay={i * 0.04} y={12}>
                  <Link className="v2-line" to={`/u/${m.username}`}>
                    <span className="v2-eyebrow">{m.carInterests?.[0] || 'Member'}</span>
                    <span><strong>{m.name || m.username}</strong><p>@{m.displayTag || m.username}{loc ? ` · ${loc}` : ''}</p></span>
                    <span aria-hidden="true">↗</span>
                  </Link>
                </Reveal>
              );
            })}
          </>
        )}
      </main>
      <V2Footer />
    </div>
  );
};

export default MembersV2;
