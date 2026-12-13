import React, { useState, useEffect } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import api from '../../api/client';
import { applySEO } from '../../utils/seo';
import Icon from '../Icons';
import '../Login/Login.css';

const VerifyEmail = () => {
  const [searchParams] = useSearchParams();
  const token = searchParams.get('token') || '';
  const [state, setState] = useState(token ? 'verifying' : 'invalid');

  useEffect(() => {
    return applySEO({
      title: 'Verify Email — CarMatch',
      description: 'Verify your CarMatch email address.',
      canonical: 'https://bradleymatera.github.io/car-match/verify-email'
    });
  }, []);

  useEffect(() => {
    if (!token) return;
    api.verifyEmail(token)
      .then(() => setState('done'))
      .catch(() => setState('invalid'));
  }, [token]);

  return (
    <div className="auth-container">
      <div className="auth-bg" />
      <div className="auth-card">
        <div className="auth-logo"><Icon name="flagCheckered" size={22} strokeWidth={1.9} /><span>CAR<em>MATCH</em></span></div>
        <h2>Email Verification</h2>
        {state === 'verifying' && <p className="auth-subtitle">Verifying your email address…</p>}
        {state === 'done' && (
          <div className="auth-success-banner">
            <span className="auth-success-icon">✓</span>
            <p>Your email is verified.</p>
            <Link to="/login" className="auth-link-btn">Continue to Login →</Link>
          </div>
        )}
        {state === 'invalid' && (
          <div>
            <div className="auth-error">This verification link is invalid or has expired.</div>
            <Link to="/login" className="auth-link-btn">← Back to Login</Link>
          </div>
        )}
      </div>
    </div>
  );
};

export default VerifyEmail;
