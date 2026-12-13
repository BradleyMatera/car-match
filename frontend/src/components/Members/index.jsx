import React, { useState, useEffect, useContext, useRef } from 'react';
import { Link } from 'react-router-dom';
import api from '../../api/client';
import { applySEO } from '../../utils/seo';
import AuthContext from '../../context/AuthContext';
import Icon from '../Icons';
import './Members.css';

const Members = () => {
  const { token } = useContext(AuthContext);
  const [members, setMembers] = useState([]);
  const [status, setStatus] = useState('loading');
  const [q, setQ] = useState('');
  const debounceRef = useRef(null);

  useEffect(() => {
    return applySEO({
      title: 'Members',
      description: 'Browse the CarMatch member roster — builders, collectors and event organizers.',
      canonical: 'https://bradleymatera.github.io/car-match/members',
    });
  }, []);

  useEffect(() => {
    let alive = true;
    clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => {
      setStatus('loading');
      api.getMemberDirectory(q, token)
        .then((d) => { if (alive) { setMembers(d.data || []); setStatus('ok'); } })
        .catch(() => { if (alive) setStatus('error'); });
    }, 250);
    return () => { alive = false; clearTimeout(debounceRef.current); };
  }, [q, token]);

  return (
    <div className="members-page">
      <header className="members-head">
        <h1>Member Roster</h1>
        <p className="members-sub">Builders, collectors and organizers in the community.</p>
        <div className="members-search">
          <Icon name="search" size={15} />
          <input
            type="search"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search members…"
            aria-label="Search members"
          />
        </div>
      </header>

      {status === 'loading' && <div className="members-loading">Loading members…</div>}
      {status === 'error' && <div className="members-loading">Couldn’t load members right now.</div>}
      {status === 'ok' && members.length === 0 && (
        <div className="members-loading">No members match that search.</div>
      )}

      {status === 'ok' && members.length > 0 && (
        <ul className="members-grid">
          {members.map((m) => {
            const initials = (m.name || m.username || '?').split(' ').map(w => w[0]).slice(0, 2).join('').toUpperCase();
            const loc = [m.location?.city, m.location?.state].filter(Boolean).join(', ');
            const since = m.memberSince ? new Date(m.memberSince).toLocaleDateString('en-US', { month: 'short', year: 'numeric' }) : null;
            return (
              <li key={m.id || m.username}>
                <Link to={`/u/${m.username}`} className="member-card">
                  <div className="member-avatar">
                    {m.profileImage
                      ? <img src={m.profileImage} alt="" loading="lazy" />
                      : <span aria-hidden="true">{initials}</span>}
                  </div>
                  <div className="member-info">
                    <span className="member-name">{m.name || m.username}</span>
                    <span className="member-tag">@{m.displayTag || m.username}</span>
                    {(loc || since) && (
                      <span className="member-meta">
                        {loc && <><Icon name="pin" size={11} /> {loc}</>}
                        {loc && since && ' · '}
                        {since && `since ${since}`}
                      </span>
                    )}
                  </div>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
};

export default Members;
