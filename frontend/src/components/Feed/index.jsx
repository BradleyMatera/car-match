import React, { useState, useEffect, useContext } from 'react';
import { Link } from 'react-router-dom';
import api from '../../api/client';
import { applySEO } from '../../utils/seo';
import AuthContext from '../../context/AuthContext';
import Icon from '../Icons';
import './Feed.css';

const KIND_LABEL = {
  thread: { icon: 'message', label: 'started a thread' },
  post: { icon: 'message', label: 'replied' },
  event: { icon: 'calendar', label: 'created an event' },
  listing: { icon: 'tag', label: 'listed for sale' },
};

const Feed = () => {
  const { token } = useContext(AuthContext);
  const [items, setItems] = useState([]);
  const [status, setStatus] = useState('loading');

  useEffect(() => {
    return applySEO({
      title: 'Activity Feed',
      description: 'Recent activity from members you follow on CarMatch.',
      canonical: 'https://bradleymatera.github.io/car-match/feed',
    });
  }, []);

  useEffect(() => {
    if (!token) return;
    let alive = true;
    api.getFeed(token)
      .then((d) => { if (alive) { setItems(d.data || []); setStatus('ok'); } })
      .catch(() => { if (alive) setStatus('error'); });
    return () => { alive = false; };
  }, [token]);

  const rel = (ts) => {
    const d = new Date(ts);
    const mins = Math.floor((Date.now() - d.getTime()) / 60000);
    if (mins < 60) return `${Math.max(1, mins)}m ago`;
    if (mins < 1440) return `${Math.floor(mins / 60)}h ago`;
    return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  };

  return (
    <div className="feed-page">
      <header className="feed-head">
        <h1>Your Feed</h1>
        <p className="feed-sub">Latest activity from members you follow.</p>
      </header>
      {status === 'loading' && <div className="feed-loading">Loading activity…</div>}
      {status === 'error' && <div className="feed-empty">Could not load your feed right now.</div>}
      {status === 'ok' && items.length === 0 && (
        <div className="feed-empty">
          <p>Nothing yet — follow members to see their activity here.</p>
          <Link to="/members" className="btn btn-primary">Browse members</Link>
        </div>
      )}
      {status === 'ok' && items.length > 0 && (
        <ul className="feed-list">
          {items.map((it) => {
            const k = KIND_LABEL[it.kind] || KIND_LABEL.post;
            return (
              <li key={`${it.kind}-${it.id}`} className="feed-item">
                <span className="feed-kind"><Icon name={k.icon} size={16} /></span>
                <div className="feed-body">
                  <p>
                    <Link to={`/u/${it.by}`} className="feed-author">{it.by}</Link>{' '}
                    {k.label}:{' '}
                    <Link to={it.link} className="feed-title">{it.title}</Link>
                  </p>
                  <span className="feed-when">{rel(it.at)}</span>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
};

export default Feed;
