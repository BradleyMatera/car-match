import { useContext, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import api from '../../api/client';
import AuthContext from '../../context/AuthContext';
import { toast } from '../../utils/toast';
import { ReportDialog } from '../Safety';
import Icon from '../Icons';
import { Reveal } from '../../motion/primitives';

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
  html = html.replace(/(?<![="'])https?:\/\/[^\s<)"']+/g, (m) => `<a href="${m}" target="_blank" rel="noreferrer">${m}</a>`);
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
  const [preview, setPreview] = useState(false);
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

  // Deep links like ?open=<thread>&post=<postId> scroll to that reply once loaded.
  useEffect(() => {
    const want = new URLSearchParams(location.search).get('post');
    if (!want || !posts.length) return;
    const idx = posts.findIndex(p => String(p.id || p._id) === String(want));
    if (idx < 0) return;
    document.getElementById(`post-${idx + 1}`)?.scrollIntoView({ block: 'center' });
  }, [posts, location.search]);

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
      <Reveal as="header" className="v2-thread-head" y={18}>
        <h1 style={{ fontSize: 'clamp(34px,5vw,56px)' }}>{thread.title}</h1>
        <p>
          Started by <Link to={`/u/${thread.authorUsername}`}>{thread.authorUsername || 'member'}</Link>
          {thread.createdAt ? ` · ${timeAgo(thread.createdAt)}` : ''}
          {` · ${posts.length} ${posts.length === 1 ? 'post' : 'posts'}`}
          {thread.pinned && <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>· <Icon name="pushpin" size={13} aria-label="pinned" /> pinned</span>}
          {thread.locked && <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>· <Icon name="lock" size={13} aria-label="locked" /> locked</span>}
        </p>
        {event && (() => {
          const providers = (Array.isArray(event.providers) ? event.providers : []).filter((p) => p?.link && /^https?:\/\//i.test(p.link));
          const seen = new Set(providers.map((p) => p.link));
          if (event.sourceUrl && !seen.has(event.sourceUrl)) providers.unshift({ name: 'Original listing', link: event.sourceUrl });
          if (event.ticketUrl && !seen.has(event.ticketUrl)) providers.push({ name: 'Tickets', link: event.ticketUrl });
          if (event.mapLink && !seen.has(event.mapLink)) providers.push({ name: 'Venue on Google Maps', link: event.mapLink });
          const where = event.venue?.name || event.location;
          return (
            <div className="v2-thread-event">
              <Link className="v2-thread-event-title" to={`/events?event=${event.id || event._id}`}>{event.title || event.name || 'View event'}</Link>
              <p>
                {event.dateText || event.date || 'Date TBD'}
                {where ? ` · ${where}` : ''}
              </p>
              {providers.length > 0 && (
                <p className="v2-thread-event-links">
                  {providers.map((p, i) => (
                    <span key={p.link}>{i > 0 && ' · '}<a className="v2-extlink" href={p.link} target="_blank" rel="noreferrer">{p.name || 'Listing'}　↗</a></span>
                  ))}
                </p>
              )}
            </div>
          );
        })()}
        {canModerate && (
          <div className="v2-modbar">
            <button className="v2-ghost v2-btn" onClick={doPin}>
              <Icon name="pushpin" size={13} /> {thread.pinned ? 'Unpin' : 'Pin'}
            </button>
            <button className="v2-ghost v2-btn" onClick={doLock}>
              <Icon name="lock" size={13} /> {thread.locked ? 'Unlock' : 'Lock'}
            </button>
            {!confirmDelete ? (
              <button className="v2-ghost v2-btn" onClick={() => setConfirmDelete(true)}>
                <Icon name="trash" size={13} /> Delete thread
              </button>
            ) : (
              <>
                <button className="v2-btn" onClick={doDelete}>Confirm delete</button>
                <button className="v2-ghost v2-btn" onClick={() => setConfirmDelete(false)}>Cancel</button>
              </>
            )}
          </div>
        )}
      </Reveal>

      <section className="v2-posts">
        {posts.map((p, idx) => {
          const author = p.authorUsername || p.author || 'user';
          const atts = extractAttachments(p.body);
          const edited = Boolean(p.editedAt || (p.updatedAt && p.updatedAt !== p.createdAt));
          const isOP = idx === 0;
          const own = currentUser && String(p.authorId || p.author) === String(currentUser.id);
          return (
            <article key={p.id || p._id || idx} className="v2-post" id={`post-${idx + 1}`}>
              <aside className="v2-post-side">
                <strong className="v2-post-ava" aria-hidden="true">{initials(author)}</strong>
                <div className="v2-post-id">
                  <Link className="v2-post-name" to={`/u/${author}`}>{author}</Link>
                  <span className="v2-eyebrow">{isOP ? 'Original poster' : `${postCountBy.get(author) || 1} in thread`}</span>
                </div>
              </aside>
              <div className="v2-post-main">
                <div className="v2-post-meta">
                  <a className="v2-eyebrow" href={`#post-${idx + 1}`}>{ordinal(idx)}</a>
                  <span className="v2-eyebrow">{timeAgo(p.createdAt)}{edited ? ' · edited' : ''}</span>
                  <span className="v2-post-actions">
                    {currentUser && !thread.locked && (
                      <>
                        <button type="button" onClick={() => quoteInto(p.body)}>Quote</button>
                        <button type="button" onClick={() => { replyRef.current?.focus(); replyRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' }); }}>Reply</button>
                      </>
                    )}
                    {currentUser && !own && (
                      <button type="button" onClick={() => setReportPost(p)}>Report</button>
                    )}
                  </span>
                </div>
                <div className="v2-post-body" dangerouslySetInnerHTML={{ __html: formatPost(p.body) }} />
                {atts.length > 0 && (
                  <div className="v2-post-atts">
                    {atts.map(a => <a key={a.url} href={a.url} target="_blank" rel="noreferrer"><Icon name="link" size={13} /> {a.name}</a>)}
                  </div>
                )}
              </div>
            </article>
          );
        })}
        {posts.length === 0 && <p>No posts in this thread yet.</p>}
      </section>

      {thread.locked ? (
        <p className="v2-locked"><Icon name="lock" size={14} /> This thread is locked — no new replies.</p>
      ) : !currentUser ? (
        loadingAuth ? null : (
          <p className="v2-locked">
            <Link to="/login" state={{ from: `${location.pathname}${location.search}` }}>Sign in</Link> to reply to this thread.
          </p>
        )
      ) : (
        <form className="v2-composer" onSubmit={send}>
          <label className="v2-label" htmlFor="v2-reply">Reply
            <textarea id="v2-reply" ref={replyRef} className="v2-field" rows={6} maxLength={5000}
              value={reply} onChange={e => setReply(e.target.value)}
              placeholder="Write a reply…  (**bold**, _italic_, > quote, [img](url))" />
          </label>
          {preview && reply.trim() && (
            <div className="v2-preview">
              <span className="v2-eyebrow">Preview</span>
              <div className="v2-post-body" dangerouslySetInnerHTML={{ __html: formatPost(reply) }} />
            </div>
          )}
          <div className="v2-composer-foot">
            <span className="v2-eyebrow">{reply.length} / 5000</span>
            <button type="button" className="v2-ghost v2-btn" onClick={() => setPreview(v => !v)}>{preview ? 'Hide preview' : 'Preview'}</button>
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
