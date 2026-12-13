import { useState, useContext, useEffect } from 'react';
import { Link, useNavigate, useLocation } from 'react-router-dom';
import AuthContext from '../../context/AuthContext';
import api from '../../api/client';
import { applySEO } from '../../utils/seo';
import { toast } from '../../utils/toast';
import AuthShell from './AuthShell';

const LoginV2 = () => {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [rememberMe, setRememberMe] = useState(true);
  const location = useLocation();
  const [forgotMode, setForgotMode] = useState(location.pathname === '/forgot-password');
  const [forgotEmail, setForgotEmail] = useState('');
  const [forgotSent, setForgotSent] = useState(false);

  const auth = useContext(AuthContext);
  const navigate = useNavigate();

  useEffect(() => {
    applySEO({
      title: 'Log In — CarMatch',
      description: 'Access your CarMatch dashboard to manage events, RSVP to drives, and engage with the community.',
    });
  }, []);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setLoading(true);
    setError(null);
    const trimmedUsername = username.trim();
    const trimmedPassword = password.trim();
    if (!trimmedUsername || !trimmedPassword) {
      setError('Username and password are required.');
      setLoading(false);
      return;
    }
    if (trimmedUsername.length < 3) {
      setError('Username must be at least 3 characters long.');
      setLoading(false);
      return;
    }
    if (trimmedPassword.length < 6) {
      setError('Password must be at least 6 characters long.');
      setLoading(false);
      return;
    }
    try {
      await auth.login(trimmedUsername, trimmedPassword, { remember: rememberMe });
      toast.success('Welcome back!');
      const from = location.state?.from;
      navigate(from && from.startsWith('/') && !from.startsWith('//') ? from : '/');
    } catch (err) {
      setError(err.message || 'Failed to login. Please check your credentials.');
    } finally {
      setLoading(false);
    }
  };

  const handleForgotPassword = async (e) => {
    e.preventDefault();
    if (!forgotEmail.trim()) {
      setError('Please enter your username or email address.');
      return;
    }
    setLoading(true);
    setError(null);
    try {
      await api.forgotPassword(forgotEmail.trim());
      setForgotSent(true);
      toast.info('If that account has a deliverable email, a reset link is on its way.');
    } catch (err) {
      setError(err.message || 'Something went wrong. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  const backToLogin = () => {
    setForgotMode(false);
    setForgotSent(false);
    setError(null);
    if (location.pathname === '/forgot-password') navigate('/login');
  };

  if (forgotMode) {
    return (
      <AuthShell pic={5}>
        <h1>Request a<br />fresh link</h1>
        {forgotSent ? (
          <>
            <p>Check your inbox — if that account has a deliverable address, reset instructions are on their way.</p>
            <button type="button" className="v2-btn" onClick={backToLogin}>← Back to sign in</button>
          </>
        ) : (
          <form onSubmit={handleForgotPassword}>
            <p>Enter your account email to request a new reset link.</p>
            {error && <p role="alert" style={{ color: '#ff704b', opacity: 1 }}>{error}</p>}
            <label className="v2-label" htmlFor="v2-forgot">Email or username
              <input className="v2-field" id="v2-forgot" type="text" value={forgotEmail}
                onChange={e => setForgotEmail(e.target.value)} placeholder="you@example.com"
                disabled={loading} autoFocus autoComplete="username" />
            </label>
            <button type="submit" className="v2-btn" disabled={loading}>
              {loading ? 'Sending…' : 'Send reset link　↗'}
            </button>
            <p><button type="button" className="v2-ghost v2-btn" onClick={backToLogin}>← Back to sign in</button></p>
          </form>
        )}
      </AuthShell>
    );
  }

  return (
    <AuthShell pic={9}>
      <h1>Welcome back</h1>
      <form onSubmit={handleSubmit}>
        {error && <p role="alert" style={{ color: '#ff704b', opacity: 1 }}>{error}</p>}
        <label className="v2-label" htmlFor="v2-login-id">Email or username
          <input className="v2-field" id="v2-login-id" type="text" value={username}
            onChange={e => setUsername(e.target.value)} placeholder="Your account"
            disabled={loading} autoFocus autoComplete="username" />
        </label>
        <label className="v2-label" htmlFor="v2-login-pw">Password
          <span style={{ position: 'relative', display: 'block' }}>
            <input className="v2-field" id="v2-login-pw" type={showPassword ? 'text' : 'password'} value={password}
              onChange={e => setPassword(e.target.value)} placeholder="••••••••"
              disabled={loading} autoComplete="current-password" style={{ paddingRight: 76 }} />
            <button type="button" onClick={() => setShowPassword(s => !s)} aria-label={showPassword ? 'Hide password' : 'Show password'}
              style={{ position: 'absolute', right: 12, top: 14, background: 'none', border: 0, color: 'inherit', font: '700 12px Consolas', letterSpacing: '1.5px', cursor: 'pointer' }}>
              {showPassword ? 'HIDE' : 'SHOW'}
            </button>
          </span>
        </label>
        <p style={{ display: 'flex', alignItems: 'center', gap: 10, fontSize: 15 }}>
          <input type="checkbox" id="v2-remember" checked={rememberMe} onChange={e => setRememberMe(e.target.checked)} />
          <label htmlFor="v2-remember" style={{ cursor: 'pointer' }}>Stay signed in on this device</label>
        </p>
        <button type="submit" className="v2-btn" disabled={loading}>
          {loading ? 'Signing in…' : 'Sign in　↗'}
        </button>
      </form>
      <p style={{ fontSize: 15 }}>
        <button type="button" style={{ background: 'none', border: 0, color: 'inherit', font: 'inherit', padding: 0, cursor: 'pointer', textDecoration: 'underline' }}
          onClick={() => { setForgotMode(true); setError(null); }}>Forgot password?</button>
        　 /　 <Link to="/signup">Create account</Link>
      </p>
    </AuthShell>
  );
};

export default LoginV2;
