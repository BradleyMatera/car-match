import { useContext, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import api from '../../api/client';
import AuthContext from '../../context/AuthContext';
import { toast } from '../../utils/toast';
import { ReportDialog } from '../Safety';
import Icon from '../Icons';

const getThreadId = (t) => t?.id || t?._id || t?.threadId;

const initials = (name) => (name || '?').split(/\s+/).map(w => w[0]).join('').slice(0, 2).toUpperCase();

const ordinal = (i) => `#${i + 1}`;

const timeAgo = (ts) => {
  if (!ts) return '';
  const d = new Date(ts);
  const mins = Math.max(0, (Date.now() - d.getTime()) / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${Math.round(mins)} min ago`;
  if (mins < 1440) return `${Math.round(mins / 60)} hr ago`;
  return d.toLocaleDateString();
};

const escapeHTML = (s) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const safeUrl = (u) => (/^https?:\/\//i.test(u) ? u : null);

const formatPost = (raw) => {
  if (!raw) return '';
  const esc = escapeHTML(raw);
  let html = esc.split('\n').map(l => l.startsWith('&gt; ') ? `<blockquote>${l.slice(5)}</blockquote>` : l).join('\n');
  html = html.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>').replace(/_(.+?)_/g, '<em>$1</em>');
  html = html.replace(/\[img\]\((https?:[^\s)]+)\)/gi, (m, u) => safeUrl(u) ? `<img src="${u}" alt="post attachment" style="max-width:100%" />` : m);
  html = html.replace(/(https?:\/\/[^\s<]+)/g, (m) => `<a href="${m}" target="_blank" rel="noreferrer">${m}</a>`);
  html = html.replace(/\n/g, '<br/>');
  return html;
};

const extractAttachments = (text) => {
  if (!text) return [];
  const rgx = /(https?:\/\/\S+?\.(zip|rar|7z|pdf|png|jpg|jpeg|gif))(?!\S)/gi;
  const out = []; let m;
  while ((m = rgx.exec(text)) !== null) out.push({ url: m[1], name: m[1].split('/').pop() });
  return out;
};

const ForumThread = ({ threadId }) => {
  const { currentUser, token, loadingAuth } = useContext(AuthContext);
  const location = useLocation();
  const navigate = useNavigate();
  const [thread, setThread] = useState(null);
  const [posts, setPosts] = useState([]);
  const [event, setEvent] = useState(null);
  const [category, setCategory] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [reply, setReply] = useState('');
  const [sending, setSending] = useState(false);
  const [reportPost, setReportPost] = useState(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const replyRef = useRef(null);

  const isMod = Boolean(currentUser && (currentUser.developerOverride || currentUser.role === 'admin' || currentUser.role === 'moderator'));
  const isEventOwner = Boolean(currentUser && event?.createdByUserId && String(event.createdByUserId) === String(currentUser.id));
  const canModerate = isMod || isEventOwner;

  const load = async () => {
    setLoading(true); setError(null);
    try {
      const data = await api.getThreadById(threadId);
      if (!data?.thread) { setError('Thread not found.'); return; }
      setThread(data.thread);
      setPosts(data.posts || []);
      setEvent(data.event || null);
      if (data.thread.categoryId) {
        const cats = await api.getForumCategories().catch(() => []);
        setCategory((cats || []).find(c => c.id === data.thread.categoryId) || null);
      }
    } catch (e) {
      setError(e.message || 'Could not load this discussion.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { load(); }, [threadId]);

  const quoteInto = (body) => {
    setReply(prev => prev + `\n> ${body.replaceAll('\n', '\n> ')}\n\n`);
    replyRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    replyRef.current?.focus();
  };

  const send = async (e) => {
    e.preventDefault();
    if (!reply.trim() || sending) return;
    setSending(true);
    try {
      const data = await api.addPostToThread(token, { threadId: getThreadId(thread), body: reply.trim() });
      setPosts(data.posts || []);
      setReply('');
      toast.success('Reply posted');
    } catch (err) {
      toast.error(err.message || 'Could not post reply');
    } finally {
      setSending(false);
    }
  };

  const doPin = async () => {
    try {
      await api.pinThread(token, getThreadId(thread), !thread.pinned);
      setThread(t => ({ ...t, pinned: !t.pinned }));
      toast.success(thread.pinned ? 'Thread unpinned' : 'Thread pinned');
    } catch (e) { toast.error(e.message); }
  };

  const doLock = async () => {
    try {
      await api.lockThread(token, getThreadId(thread), !thread.locked);
      setThread(t => ({ ...t, locked: !t.locked }));
      toast.success(thread.locked ? 'Thread unlocked' : 'Thread locked');
    } catch (e) { toast.error(e.message); }
  };

  const doDelete = async () => {
    try {
      await api.deleteThread(token, getThreadId(thread));
      toast.success('Thread deleted');
      navigate('/forums');
    } catch (e) { toast.error(e.message); }
  };

  const postCountBy = useMemo(() => {
    const m = new Map();
    posts.forEach(p => {
      const a = p.authorUsername || p.author || 'user';
      m.set(a, (m.get(a) || 0) + 1);
    });
    return m;
  }, [posts]);

  if (loading) {
    return <main className="v2-main"><p>Loading discussion…</p></main>;
  }
  if (error || !thread) {
    return (
      <main className="v2-main">
        <span className="v2-eyebrow">Discussions</span>
        <h1>{error || 'Thread not found.'}</h1>
        <Link className="v2-btn" to="/forums" style={{ textDecoration: 'none' }}>Back to forums　↗</Link>
      </main>
    );
  }

  return (
    <main className="v2-main">
      <span className="v2-eyebrow">
        <Link to="/forums">← Forums</Link>
        {category ? `　 /　 ${category.name}` : ''}
      </span>
      <div className="v2-two">
        <div>
          <h1 style={{ fontSize: 'clamp(34px,5vw,56px)' }}>{thread.title}</h1>
          <p>
            Started by <Link to={`/u/${thread.authorUsername}`}>{thread.authorUsername || 'member'}</Link>
            {thread.createdAt ? ` · ${timeAgo(thread.createdAt)}` : ''}
            {thread.pinned && <> · <Icon name="pushpin" size={13} aria-label="pinned" /> pinned</>}
            {thread.locked && <> · <Icon name="lock" size={13} aria-label="locked" /> locked</>}
          </p>
          {event && (
            <p style={{ fontSize: 14 }}>
              Discussion for event: <Link to={`/events?event=${event.id || event._id}`}>{event.title || 'View event'}</Link>
            </p>
          )}
        </div>
        {canModerate && (
          <aside className="v2-aside">
            <div className="v2-pane">
              <h2>Moderation</h2>
              <button className="v2-line" onClick={doPin}><span className="v2-eyebrow">Pin</span><span><strong>{thread.pinned ? 'Unpin thread' : 'Pin to top'}</strong></span><span aria-hidden="true">↗</span></button>
              <button className="v2-line" onClick={doLock}><span className="v2-eyebrow">Lock</span><span><strong>{thread.locked ? 'Unlock replies' : 'Lock replies'}</strong></span><span aria-hidden="true">↗</span></button>
              {!confirmDelete ? (
                <button className="v2-line" onClick={() => setConfirmDelete(true)}><span className="v2-eyebrow">Delete</span><span><strong>Remove thread</strong></span><span aria-hidden="true">↗</span></button>
              ) : (
                <div style={{ padding: '10px 0' }}>
                  <p style={{ fontSize: 14 }}>Delete this thread and all posts?</p>
                  <button className="v2-btn" onClick={doDelete}>Confirm delete</button>
                  <button className="v2-ghost v2-btn" onClick={() => setConfirmDelete(false)}>Cancel</button>
                </div>
              )}
            </div>
          </aside>
        )}
      </div>

      {posts.map((p, idx) => {
        const author = p.authorUsername || p.author || 'user';
        const atts = extractAttachments(p.body);
        const edited = Boolean(p.editedAt || (p.updatedAt && p.updatedAt !== p.createdAt));
        const isOP = idx === 0 && author === thread.authorUsername;
        return (
          <div key={p.id || p._id || idx} className="v2-line" style={{ gridTemplateColumns: 'minmax(0,140px) minmax(0,1fr) auto', cursor: 'default', alignItems: 'start' }}>
            <span style={{ display: 'flex', flexDirection: 'column', gap: 4, paddingTop: 2, minWidth: 0 }}>
              <strong style={{ fontSize: 20, fontFamily: 'f2,serif' }}>{initials(author)}</strong>
              <Link to={`/u/${author}`} style={{ fontSize: 13, overflowWrap: 'anywhere', wordBreak: 'break-word' }}>{author}</Link>
              <span className="v2-eyebrow">{isOP ? 'Author' : `${postCountBy.get(author) || 1} in thread`}</span>
            </span>
            <span style={{ minWidth: 0 }}>
              <span className="v2-eyebrow">{ordinal(idx)}　 · 　{timeAgo(p.createdAt)}{edited ? ' (edited)' : ''}</span>
              <span className="v2-post-body" style={{ display: 'block', fontSize: 16, lineHeight: 1.6, margin: '10px 0' }}
                dangerouslySetInnerHTML={{ __html: formatPost(p.body) }} />
              {atts.length > 0 && (
                <span style={{ display: 'block', fontSize: 13 }}>
                  {atts.map(a => <a key={a.url} href={a.url} target="_blank" rel="noreferrer" style={{ display: 'block' }}><Icon name="link" size={13} /> {a.name}</a>)}
                </span>
              )}
            </span>
            <span style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              {currentUser && !thread.locked && (
                <>
                  <button className="v2-ghost v2-btn" style={{ margin: 0, padding: '6px 12px', fontSize: 12 }} onClick={() => quoteInto(p.body)}>Quote</button>
                  <button className="v2-ghost v2-btn" style={{ margin: 0, padding: '6px 12px', fontSize: 12 }} onClick={() => replyRef.current?.focus()}>Reply</button>
                </>
              )}
              {currentUser && String(p.authorId || p.author) !== String(currentUser.id) && (
                <button className="v2-ghost v2-btn" style={{ margin: 0, padding: '6px 12px', fontSize: 12 }} onClick={() => setReportPost(p)}>Report</button>
              )}
            </span>
          </div>
        );
      })}
      {posts.length === 0 && <p>No posts in this thread yet.</p>}

      {thread.locked ? (
        <p style={{ marginTop: 24 }}><Icon name="lock" size={14} /> This thread is locked — no new replies.</p>
      ) : !currentUser ? (
        loadingAuth ? null : (
          <p style={{ marginTop: 24 }}>
            <Link to="/login" state={{ from: `${location.pathname}${location.search}` }}>Sign in</Link> to reply to this thread.
          </p>
        )
      ) : (
        <form onSubmit={send} style={{ marginTop: 24 }}>
          <label className="v2-label" htmlFor="v2-reply">Reply
            <textarea id="v2-reply" ref={replyRef} className="v2-field" rows={5} maxLength={5000}
              value={reply} onChange={e => setReply(e.target.value)}
              placeholder="Write a reply…  (**bold**, _italic_, > quote, [img](url))" />
          </label>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span className="v2-eyebrow">{reply.length} / 5000</span>
            <button type="submit" className="v2-btn" disabled={sending || !reply.trim()}>{sending ? 'Posting…' : 'Post reply　↗'}</button>
          </div>
        </form>
      )}

      {reportPost && (
        <ReportDialog token={token} targetType="post" targetId={String(reportPost.id || reportPost._id)}
          label="forum post" onClose={() => setReportPost(null)} />
      )}
    </main>
  );
};

export default ForumThread;
