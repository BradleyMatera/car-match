import React, { useState, useEffect } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import api from '../../api/client';
import { applySEO } from '../../utils/seo';
import Icon from '../Icons';
import '../Login/Login.css';

const ResetPassword = () => {
  const [searchParams] = useSearchParams();
  const token = searchParams.get('token') || '';
  const [newPassword, setNewPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(false);
  const [done, setDone] = useState(false);

  useEffect(() => {
    return applySEO({
      title: 'Reset Password — CarMatch',
      description: 'Set a new password for your CarMatch account.',
      canonical: 'https://bradleymatera.github.io/car-match/reset-password'
    });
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
    <div className="auth-container">
      <div className="auth-bg" />
      <div className="auth-card">
        <div className="auth-logo"><Icon name="flagCheckered" size={22} strokeWidth={1.9} /><span>CAR<em>MATCH</em></span></div>
        <h2>Set New Password</h2>
        {!token ? (
          <div className="auth-error">This reset link is missing its token. Request a new link from the login page.</div>
        ) : done ? (
          <div className="auth-success-banner">
            <span className="auth-success-icon">✓</span>
            <p>Password updated. You can now sign in.</p>
            <Link to="/login" className="auth-link-btn">← Back to Login</Link>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="auth-form">
            {error && <div className="auth-error">{error}</div>}
            <div className="auth-field">
              <label htmlFor="new-password">New Password</label>
              <input type="password" id="new-password" value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)} placeholder="At least 8 characters" disabled={loading} autoFocus />
            </div>
            <div className="auth-field">
              <label htmlFor="confirm-password">Confirm Password</label>
              <input type="password" id="confirm-password" value={confirm}
                onChange={(e) => setConfirm(e.target.value)} placeholder="Repeat new password" disabled={loading} />
            </div>
            <button type="submit" className="auth-submit-btn" disabled={loading}>
              {loading ? <span className="auth-spinner" /> : 'Set Password'}
            </button>
          </form>
        )}
      </div>
    </div>
  );
};

export default ResetPassword;
