import { useState, useEffect, useContext } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import api from '../../api/client';
import AuthContext from '../../context/AuthContext';
import { applySEO } from '../../utils/seo';
import { toast } from '../../utils/toast';
import AuthShell from './AuthShell';

const VerifyEmailV2 = () => {
  const [searchParams] = useSearchParams();
  const token = searchParams.get('token') || '';
  const [state, setState] = useState(token ? 'verifying' : 'invalid');
  const [resending, setResending] = useState(false);
  const { currentUser } = useContext(AuthContext);

  useEffect(() => {
    applySEO({ title: 'Verify Email — CarMatch', description: 'Verify your CarMatch email address.' });
  }, []);

  useEffect(() => {
    if (!token) return;
    api.verifyEmail(token)
      .then(() => setState('done'))
      .catch(() => setState('invalid'));
  }, [token]);

  const resend = async () => {
    setResending(true);
    try {
      await api.resendVerification();
      toast.info('Verification email sent — open the most recent link.');
    } catch (err) {
      toast.info(err.message || 'Could not resend right now. Try again shortly.');
    } finally {
      setResending(false);
    }
  };

  return (
    <AuthShell pic={6}>
      <h1>Confirm your<br />email</h1>
      {state === 'verifying' && <p>Verifying your email address…</p>}
      {state === 'done' && (
        <>
          <p>Your email is verified — you’re all set.</p>
          <Link to="/" className="v2-btn" style={{ textDecoration: 'none' }}>Continue　↗</Link>
        </>
      )}
      {state === 'invalid' && (
        <>
          <p>This verification link is no longer valid. Request a new message, then open the most recent link.</p>
          {currentUser ? (
            <button type="button" className="v2-btn" onClick={resend} disabled={resending}>
              {resending ? 'Sending…' : 'Resend instructions　↗'}
            </button>
          ) : (
            <Link to="/login" className="v2-btn" style={{ textDecoration: 'none' }}>Sign in to resend　↗</Link>
          )}
        </>
      )}
      <p><Link to="/login">← Return to sign in</Link></p>
    </AuthShell>
  );
};

export default VerifyEmailV2;
