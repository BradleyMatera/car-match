import { useState, useEffect, useContext } from 'react';
import { Link, useSearchParams, useNavigate } from 'react-router-dom';
import api from '../../api/client';
import AuthContext from '../../context/AuthContext';
import { applySEO } from '../../utils/seo';
import AuthShell from './AuthShell';

const ResetPasswordV2 = () => {
  const [searchParams] = useSearchParams();
  const token = searchParams.get('token') || '';
  const [newPassword, setNewPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(false);
  const [done, setDone] = useState(false);
  const navigate = useNavigate();
  const { currentUser } = useContext(AuthContext);

  useEffect(() => {
    applySEO({ title: 'Reset Password — CarMatch', description: 'Set a new password for your CarMatch account.' });
  }, []);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError(null);
    if (newPassword.length < 8) return setError('Password must be at least 8 characters.');
    if (newPassword !== confirm) return setError('Passwords do not match.');
    setLoading(true);
    try {
      await api.resetPassword(token, newPassword);
      setDone(true);
    } catch (err) {
      setError(err.message || 'Could not reset password. The link may have expired.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <AuthShell pic={5}>
      {!token ? (
        <>
          <h1>Request a<br />fresh link</h1>
          <p>This password link is missing or expired. Enter your account email on the login page to request a new one.</p>
          <button type="button" className="v2-btn" onClick={() => navigate('/forgot-password')}>Send reset link　↗</button>
          <p><Link to="/login">← Back to sign in</Link></p>
        </>
      ) : done ? (
        <>
          <h1>Password<br />updated</h1>
          <p>You can now sign in with your new password.</p>
          <Link to="/login" className="v2-btn" style={{ textDecoration: 'none' }}>Continue to sign in　↗</Link>
        </>
      ) : (
        <>
          <h1>Set new<br />password</h1>
          <form onSubmit={handleSubmit}>
            {error && <p role="alert" style={{ color: '#ff704b', opacity: 1 }}>{error}</p>}
            <label className="v2-label" htmlFor="v2-new-pw">New password
              <input className="v2-field" id="v2-new-pw" type="password" value={newPassword}
                onChange={e => setNewPassword(e.target.value)} placeholder="At least 8 characters"
                disabled={loading} autoFocus autoComplete="new-password" />
            </label>
            <label className="v2-label" htmlFor="v2-confirm-pw">Confirm password
              <input className="v2-field" id="v2-confirm-pw" type="password" value={confirm}
                onChange={e => setConfirm(e.target.value)} placeholder="Repeat new password"
                disabled={loading} autoComplete="new-password" />
            </label>
            <button type="submit" className="v2-btn" disabled={loading}>
              {loading ? 'Saving…' : 'Set password　↗'}
            </button>
          </form>
          <p><Link to="/login">← Back to sign in</Link></p>
        </>
      )}
    </AuthShell>
  );
};

export default ResetPasswordV2;
