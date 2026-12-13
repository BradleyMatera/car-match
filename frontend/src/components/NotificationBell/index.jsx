import React, { useState, useEffect, useContext, useRef, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import api from '../../api/client';
import AuthContext from '../../context/AuthContext';
import Icon from '../Icons';
import './NotificationBell.css';

const NotificationBell = () => {
  const { token } = useContext(AuthContext);
  const [items, setItems] = useState([]);
  const [open, setOpen] = useState(false);
  const wrapRef = useRef(null);
  const navigate = useNavigate();

  const [unreadCount, setUnreadCount] = useState(0);
  const load = useCallback(async () => {
    if (!token) return;
    try {
      const r = await api.getNotifications(token);
      setItems(r.data || []);
      // Authoritative total from the API (covers items beyond the 50-item window).
      setUnreadCount(typeof r.unreadCount === 'number' ? r.unreadCount : (r.data || []).filter(n => !n.read).length);
    } catch { /* session issues handled elsewhere */ }
  }, [token]);

  useEffect(() => {
    load();
    const t = setInterval(load, 60000);
    return () => clearInterval(t);
  }, [load]);

  useEffect(() => {
    if (!open) return;
    const onDocClick = (e) => { if (wrapRef.current && !wrapRef.current.contains(e.target)) setOpen(false); };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, [open]);

  const unread = unreadCount;

  const openItem = async (n) => {
    setOpen(false);
    if (!n.read) {
      setItems(prev => prev.map(x => x.id === n.id ? { ...x, read: true } : x));
      setUnreadCount(c => Math.max(0, c - 1));
      api.markNotificationRead(token, n.id).catch(() => load());
    }
    if (n.link) navigate(n.link);
  };

  const markAll = async () => {
    setItems(prev => prev.map(x => ({ ...x, read: true })));
    setUnreadCount(0);
    try { await api.markAllNotificationsRead(token); } catch { load(); }
  };

  const rel = (ts) => {
    const s = Math.max(0, (Date.now() - new Date(ts).getTime()) / 1000);
    if (s < 60) return 'just now';
    if (s < 3600) return `${Math.floor(s / 60)}m ago`;
    if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
    return `${Math.floor(s / 86400)}d ago`;
  };

  return (
    <div className="notif-wrap" ref={wrapRef}>
      <button className="notif-bell" aria-label={`Notifications${unread ? `, ${unread} unread` : ''}`} aria-expanded={open} onClick={() => setOpen(v => !v)}>
        <Icon name="bell" size={19} />
        {unread > 0 && <span className="notif-badge">{unread > 9 ? '9+' : unread}</span>}
      </button>
      {open && (
        <div className="notif-panel" role="menu">
          <div className="notif-head">
            <span>Notifications</span>
            {unread > 0 && <button className="notif-clear" onClick={markAll}>Mark all read</button>}
          </div>
          {items.length === 0 ? (
            <p className="notif-empty">Nothing yet — replies, messages and RSVPs land here.</p>
          ) : (
            <ul className="notif-list">
              {items.map(n => (
                <li key={n.id}>
                  <button className={`notif-item${n.read ? '' : ' unread'}`} onClick={() => openItem(n)}>
                    <span className="notif-dot" aria-hidden="true" />
                    <span className="notif-text">{n.text}</span>
                    <span className="notif-time">{rel(n.createdAt)}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
};

export default NotificationBell;
