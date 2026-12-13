import { useContext, useEffect, useState, useCallback, useMemo } from 'react';
import { useLocation } from 'react-router-dom';
import api from '../../api/client';
import { ReportDialog, BlockButton } from '../Safety';
import AuthContext from '../../context/AuthContext';
import { toast } from '../../utils/toast';
import { applySEO } from '../../utils/seo';
import { V2Header, V2Footer } from './Chrome';

const MessagesV2 = ({ embedded = false }) => {
  const { currentUser, token } = useContext(AuthContext);
  const [reportMsg, setReportMsg] = useState(null);
  const [activeTab, setActiveTab] = useState('inbox');
  const [messages, setMessages] = useState([]);
  const [filters, setFilters] = useState({ gender: '', radius: '', sortBy: 'timestamp' });
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [convoSearch, setConvoSearch] = useState('');
  const [activeConvo, setActiveConvo] = useState(null); // counterpart username
  const [compose, setCompose] = useState(false);
  const [recipient, setRecipient] = useState('');
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);

  const isEffectivelyPremium = !!(currentUser?.premiumStatus || currentUser?.developerOverride);

  const loadMessages = useCallback(async () => {
    if (!token) return;
    setLoading(true); setError(null);
    try {
      const apiFilters = isEffectivelyPremium ? {
        filterGender: filters.gender,
        filterRadius: filters.radius,
        sortBy: filters.sortBy,
      } : {};
      const data = await api.fetchMessages(token, activeTab, apiFilters);
      setMessages(data || []);
    } catch (e) {
      setError(e.message || 'Failed to load messages');
    } finally { setLoading(false); }
  }, [token, activeTab, filters, isEffectivelyPremium]);

  const location = useLocation();
  useEffect(() => {
    applySEO({ title: 'Inbox — CarMatch', description: 'Your CarMatch conversations.' });
  }, []);
  useEffect(() => {
    const to = new URLSearchParams(location.search).get('to');
    if (to && token) { setRecipient(to); setCompose(true); setActiveConvo(null); }
  }, [location.search, token]);
  useEffect(() => { if (token) loadMessages(); }, [loadMessages, token]);

  // Group messages into conversations by counterpart username.
  const conversations = useMemo(() => {
    const map = new Map();
    const sorted = [...messages].sort((a, b) => new Date(a.timestamp) - new Date(b.timestamp));
    sorted.forEach(m => {
      const other = m.senderId === currentUser?.id || String(m.senderId) === String(currentUser?.id)
        ? m.recipientUsername : m.senderUsername;
      if (!other) return;
      if (!map.has(other)) map.set(other, []);
      map.get(other).push(m);
    });
    let list = [...map.entries()].map(([name, msgs]) => ({
      name,
      msgs,
      last: msgs[msgs.length - 1],
      locked: msgs[msgs.length - 1]?.isLocked,
    })).sort((a, b) => new Date(b.last.timestamp) - new Date(a.last.timestamp));
    if (convoSearch.trim()) list = list.filter(c => c.name.toLowerCase().includes(convoSearch.trim().toLowerCase()));
    return list;
  }, [messages, currentUser, convoSearch]);

  const convo = conversations.find(c => c.name === activeConvo);

  const send = async (e) => {
    e.preventDefault();
    const to = compose ? recipient.trim() : activeConvo;
    if (!to || !text.trim() || sending) return;
    setSending(true);
    try {
      await api.sendMessage(token, to, text.trim());
      setText('');
      if (compose) { setCompose(false); setRecipient(''); setActiveConvo(to); }
      loadMessages();
    } catch (e) {
      toast.error(e.message || 'Failed to send');
    } finally {
      setSending(false);
    }
  };

  const fmtTime = (ts) => {
    const d = new Date(ts);
    const today = new Date();
    if (d.toDateString() === today.toDateString()) return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    return d.toLocaleDateString([], { weekday: 'short' });
  };

  const tabs = ['inbox', 'unread', 'sent', 'system', ...(!isEffectivelyPremium ? ['locked'] : [])];

  const inner = (
    <>
        {!embedded && <><span className="v2-eyebrow">Private messages</span>
        <h1>Conversations</h1></>}
        {embedded && <><span className="v2-eyebrow">Messages　 /　 Inbox</span>
        <h1>Write a message</h1></>}
        <div className="v2-tabs" role="tablist">
          {tabs.map(t => (
            <button key={t} className={`v2-tab${activeTab === t ? ' active' : ''}`} role="tab" aria-selected={activeTab === t}
              onClick={() => { setActiveTab(t); setActiveConvo(null); }}>{t[0].toUpperCase() + t.slice(1)}</button>
          ))}
        </div>

        {isEffectivelyPremium && activeTab !== 'system' && (
          <div className="v2-bar">
            <label className="v2-label">Gender
              <select className="v2-field" value={filters.gender} onChange={e => setFilters(f => ({ ...f, gender: e.target.value }))}>
                <option value="">All</option><option value="male">Male</option>
                <option value="female">Female</option><option value="other">Other</option>
              </select>
            </label>
            <label className="v2-label">Radius (mi)
              <input className="v2-field" type="number" value={filters.radius} onChange={e => setFilters(f => ({ ...f, radius: e.target.value }))} />
            </label>
            <label className="v2-label">Sort
              <select className="v2-field" value={filters.sortBy} onChange={e => setFilters(f => ({ ...f, sortBy: e.target.value }))}>
                <option value="timestamp">Date</option><option value="proximity">Proximity</option>
              </select>
            </label>
            <button className="v2-btn" style={{ alignSelf: 'end' }} onClick={loadMessages}>Apply　↗</button>
          </div>
        )}

        <div className="v2-chat">
          <aside>
            <label className="v2-label" htmlFor="v2-convo-q">Search
              <input id="v2-convo-q" className="v2-field" value={convoSearch} onChange={e => setConvoSearch(e.target.value)} placeholder="⌕　 Search by keyword" />
            </label>
            {loading && <p>Loading…</p>}
            {error && <p role="alert" style={{ color: '#ff704b', opacity: 1 }}>{error}</p>}
            {!loading && !error && conversations.map(c => (
              <button key={c.name} className={`v2-line${activeConvo === c.name ? ' active' : ''}`}
                onClick={() => { setActiveConvo(c.name); setCompose(false); }}
                style={activeConvo === c.name ? { background: 'rgba(255,255,255,.05)' } : {}}>
                <span className="v2-eyebrow">{fmtTime(c.last.timestamp)}</span>
                <span><strong>{c.name}{c.locked ? ' 🔒' : ''}</strong><p>{(c.last.text || '').slice(0, 42)}</p></span>
                <span aria-hidden="true">↗</span>
              </button>
            ))}
            {!loading && !error && conversations.length === 0 && <p style={{ fontSize: 15 }}>No conversations in this view.</p>}
            <button className="v2-btn" onClick={() => { setCompose(true); setActiveConvo(null); }}>New message　↗</button>
          </aside>

          <div>
            {compose ? (
              <>
                <span className="v2-eyebrow">New conversation</span>
                <form onSubmit={send}>
                  <label className="v2-label" htmlFor="v2-msg-to">Recipient
                    <input id="v2-msg-to" className="v2-field" value={recipient} onChange={e => setRecipient(e.target.value)} placeholder="@username" autoFocus />
                  </label>
                  <label className="v2-label" htmlFor="v2-msg-body">Message
                    <textarea id="v2-msg-body" className="v2-field" rows={4} value={text} onChange={e => setText(e.target.value)} placeholder="Write a message…" />
                  </label>
                  <button type="submit" className="v2-btn" disabled={sending || !recipient.trim() || !text.trim()}>
                    {sending ? 'Sending…' : 'Send message　↗'}
                  </button>
                </form>
              </>
            ) : convo ? (
              <>
                <span className="v2-eyebrow" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  {convo.name}
                  <span style={{ display: 'inline-flex', gap: 10 }}>
                    <button className="v2-ghost v2-btn" style={{ margin: 0, padding: '6px 12px', fontSize: 12 }}
                      onClick={() => setReportMsg(convo.msgs.find(m => String(m.senderId) !== String(currentUser.id)) || convo.last)}>Report</button>
                    {convo.msgs.find(m => String(m.senderId) !== String(currentUser.id)) && (
                      <BlockButton token={token} userId={String(convo.msgs.find(m => String(m.senderId) !== String(currentUser.id)).senderId)} username={convo.name} />
                    )}
                  </span>
                </span>
                <div style={{ maxHeight: 420, overflowY: 'auto', margin: '16px 0' }}>
                  {convo.msgs.map(m => (
                    <p key={m.id || m._id} className={String(m.senderId) === String(currentUser.id) ? 'v2-bubble' : 'v2-bubble-in'}>
                      {m.isLocked ? '🔒 Locked message' : m.text}
                    </p>
                  ))}
                </div>
                <form onSubmit={send}>
                  <label className="v2-label" htmlFor="v2-msg-reply">Reply
                    <input id="v2-msg-reply" className="v2-field" value={text} onChange={e => setText(e.target.value)} placeholder="Write a message…" />
                  </label>
                  <button type="submit" className="v2-btn" disabled={sending || !text.trim()}>{sending ? 'Sending…' : 'Send　↗'}</button>
                </form>
              </>
            ) : (
              <>
                <span className="v2-eyebrow">Select a conversation</span>
                <p style={{ marginTop: 18 }}>Choose a thread on the left, or start a new message.</p>
              </>
            )}
          </div>
        </div>

        {reportMsg && (
          <ReportDialog token={token} targetType="message" targetId={String(reportMsg.id || reportMsg._id)}
            label="message" onClose={() => setReportMsg(null)} />
        )}
    </>
  );

  if (embedded) return inner;

  return (
    <div className="v2 v2-flat">
      <V2Header />
      <main className="v2-main">{inner}</main>
      <V2Footer />
    </div>
  );
};

export default MessagesV2;
