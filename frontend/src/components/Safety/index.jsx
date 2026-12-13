import { useState } from 'react';
import api from '../../api/client';
import { toast } from '../../utils/toast';
import './Safety.css';

const REASONS = [
  ['spam', 'Spam or ads'],
  ['harassment', 'Harassment'],
  ['scam', 'Scam or fraud'],
  ['impersonation', 'Impersonation'],
  ['inappropriate', 'Inappropriate content'],
  ['other', 'Other'],
];

// Typed report dialog — reason choices + optional context, private case receipt.
export function ReportDialog({ token, targetType, targetId, label, onClose }) {
  const [reason, setReason] = useState('spam');
  const [details, setDetails] = useState('');
  const [caseId, setCaseId] = useState(null);
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    setBusy(true);
    try {
      const res = await api.reportTarget(token, { targetType, targetId, reason, details });
      setCaseId(res.caseId);
    } catch (e) {
      toast.error(e.message || 'Could not file report');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="safety-backdrop" role="dialog" aria-modal="true" aria-label={`Report ${label}`} onClick={onClose}>
      <div className="safety-dialog" onClick={e => e.stopPropagation()}>
        {caseId ? (
          <>
            <h3>Report received</h3>
            <p>Case <strong>{caseId}</strong> is in the moderation queue. You can check its status from your profile.</p>
            <button className="btn btn-primary" onClick={onClose} autoFocus>Done</button>
          </>
        ) : (
          <>
            <h3>Report {label}</h3>
            <label className="safety-field">
              <span>Reason</span>
              <select value={reason} onChange={e => setReason(e.target.value)} autoFocus>
                {REASONS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
              </select>
            </label>
            <label className="safety-field">
              <span>Details (optional)</span>
              <textarea value={details} onChange={e => setDetails(e.target.value)} maxLength={1000} rows={3}
                placeholder="Anything moderators should know" />
            </label>
            <div className="safety-actions">
              <button className="btn" onClick={onClose}>Cancel</button>
              <button className="btn btn-primary" onClick={submit} disabled={busy}>{busy ? 'Sending…' : 'File report'}</button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

// One-tap block — symmetric contact cutoff (messages, follows, alerts).
export function BlockButton({ token, userId, username, onChange, className = 'btn btn-small' }) {
  const [busy, setBusy] = useState(false);
  const [blocked, setBlocked] = useState(false);
  const toggle = async () => {
    setBusy(true);
    try {
      if (blocked) await api.unblockUser(token, userId);
      else await api.blockUser(token, userId, username);
      setBlocked(!blocked);
      toast.success(blocked ? `${username} unblocked` : `${username} blocked`);
      onChange && onChange(!blocked);
    } catch (e) {
      toast.error(e.message || 'Block action failed');
    } finally {
      setBusy(false);
    }
  };
  return (
    <button className={className} onClick={toggle} disabled={busy} aria-pressed={blocked}>
      {blocked ? 'Unblock' : 'Block'} {username}
    </button>
  );
}
