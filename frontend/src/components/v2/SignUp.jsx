import { useState, useContext, useEffect, useMemo } from 'react';
import { Link, useNavigate, useLocation } from 'react-router-dom';
import api from '../../api/client';
import AuthContext from '../../context/AuthContext';
import { applySEO } from '../../utils/seo';
import { toast } from '../../utils/toast';
import Icon from '../Icons';
import AuthShell from './AuthShell';

const CAR_INTERESTS = [
  'Muscle Cars', 'JDM Imports', 'Classic Cars', 'European', 'Trucks & SUVs',
  'Motorcycles', 'EV & Hybrid', 'Track Racing', 'Drag Racing', 'Drifting',
  'Off-Road', 'Restoration', 'Custom Builds', 'Hot Wheels', 'Lowriders',
];

const passwordStrength = (pw) => {
  if (!pw) return { score: 0, label: '', color: '#ccc' };
  let score = 0;
  if (pw.length >= 8) score++;
  if (pw.length >= 12) score++;
  if (/[A-Z]/.test(pw) && /[a-z]/.test(pw)) score++;
  if (/\d/.test(pw)) score++;
  if (/[^A-Za-z0-9]/.test(pw)) score++;
  const levels = [
    { label: 'Too short', color: '#dc2626' },
    { label: 'Weak', color: '#dc2626' },
    { label: 'Fair', color: '#f59e0b' },
    { label: 'Good', color: '#3b82f6' },
    { label: 'Strong', color: '#16a34a' },
    { label: 'Very Strong', color: '#16a34a' },
  ];
  // eslint-disable-next-line security/detect-object-injection
  const level = levels[score] || levels[0];
  return { score, ...level };
};

const SignUpV2 = () => {
  const [step, setStep] = useState(1);
  const [formData, setFormData] = useState({
    username: '', password: '', confirmPassword: '', name: '', displayTag: '',
    gender: '', city: '', state: '', bio: '', carInterests: [], profileImage: '',
  });
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const navigate = useNavigate();
  const location = useLocation();
  const auth = useContext(AuthContext);

  useEffect(() => {
    applySEO({
      title: 'Create Account — CarMatch',
      description: 'Join CarMatch to bookmark events, participate in forums, and connect with other car enthusiasts.',
    });
  }, []);

  const pwStrength = useMemo(() => passwordStrength(formData.password), [formData.password]);
  const handleChange = (e) => {
    const { name, value } = e.target;
    setFormData(prev => ({ ...prev, [name]: value }));
  };
  const toggleInterest = (interest) => {
    setFormData(prev => ({
      ...prev,
      carInterests: prev.carInterests.includes(interest)
        ? prev.carInterests.filter(i => i !== interest)
        : [...prev.carInterests, interest],
    }));
  };
  const handlePhotoUpload = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 2 * 1024 * 1024) { toast.info('Image must be under 2MB.'); return; }
    const reader = new FileReader();
    reader.onload = () => setFormData(prev => ({ ...prev, profileImage: reader.result }));
    reader.readAsDataURL(file);
  };

  const validateStep1 = () => {
    const { username, password, confirmPassword, name } = formData;
    if (!name.trim()) return 'Please enter your name.';
    if (!username.trim()) return 'Please enter your email.';
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(username)) return 'Please enter a valid email address.';
    // eslint-disable-next-line security/detect-possible-timing-attacks
    if (password.length < 8) return 'Password must be at least 8 characters long.';
    // eslint-disable-next-line security/detect-possible-timing-attacks
    if (password !== confirmPassword) return 'Passwords do not match.';
    return null;
  };
  const validateStep2 = () => {
    const { displayTag, gender, city, state } = formData;
    if (!displayTag.trim()) return 'Display tag is required.';
    if (!/^[a-zA-Z0-9_]{3,15}$/.test(displayTag)) return 'Display Tag must be 3-15 characters: letters, numbers, and underscores only.';
    if (!gender) return 'Please select a gender option.';
    if (!city.trim()) return 'City is required.';
    if (!state.trim()) return 'State is required.';
    if (!/^[A-Z]{2}$/.test(state.toUpperCase())) return 'Please enter a valid 2-letter state abbreviation.';
    return null;
  };

  const nextStep = () => {
    setError(null);
    const err = step === 1 ? validateStep1() : validateStep2();
    if (err) { setError(err); return; }
    setStep(s => s + 1);
  };
  const prevStep = () => { setError(null); setStep(s => s - 1); };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setLoading(true);
    setError(null);
    try {
      await api.registerUser({
        username: formData.username,
        password: formData.password,
        name: formData.name,
        displayTag: formData.displayTag,
        gender: formData.gender,
        city: formData.city,
        state: formData.state.toUpperCase(),
        bio: formData.bio || undefined,
        carInterests: formData.carInterests,
        profileImage: formData.profileImage || undefined,
      });
      toast.success('Account created! Logging you in...');
      try {
        await auth.login(formData.username, formData.password);
        const from = location.state?.from;
        navigate(from && from.startsWith('/') && !from.startsWith('//') ? from : '/');
      } catch {
        navigate('/login');
      }
    } catch (err) {
      setError(err.message || 'Failed to register. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <AuthShell pic={7}>
      <h1>Join CarMatch</h1>
      <div className="v2-tabs" role="tablist" aria-label="Signup progress">
        {['1 Identity', '2 Details', '3 Interests'].map((label, i) => (
          <span key={label} className={`v2-tab${step === i + 1 ? ' active' : ''}`} aria-current={step === i + 1 ? 'step' : undefined}>{label}</span>
        ))}
      </div>
      {error && <p role="alert" style={{ color: '#ff704b', opacity: 1 }}>{error}</p>}

      {step === 1 && (
        <div>
          <label className="v2-label">Full name
            <input className="v2-field" type="text" name="name" value={formData.name} onChange={handleChange} placeholder="Your name" disabled={loading} autoFocus autoComplete="name" />
          </label>
          <label className="v2-label">Email address
            <input className="v2-field" type="email" name="username" value={formData.username} onChange={handleChange} placeholder="you@example.com" disabled={loading} autoComplete="email" />
          </label>
          <label className="v2-label">Password
            <span style={{ position: 'relative', display: 'block' }}>
              <input className="v2-field" type={showPassword ? 'text' : 'password'} name="password" value={formData.password} onChange={handleChange} placeholder="••••••••" disabled={loading} autoComplete="new-password" style={{ paddingRight: 76 }} />
              <button type="button" onClick={() => setShowPassword(s => !s)} aria-label={showPassword ? 'Hide password' : 'Show password'}
                style={{ position: 'absolute', right: 12, top: 14, background: 'none', border: 0, color: 'inherit', font: '700 12px Consolas', letterSpacing: '1.5px', cursor: 'pointer' }}>
                {showPassword ? 'HIDE' : 'SHOW'}
              </button>
            </span>
            {formData.password && (
              <span style={{ display: 'block', marginTop: -10, marginBottom: 16 }}>
                <span style={{ display: 'block', height: 3, background: 'rgba(255,255,255,.15)' }}>
                  <span style={{ display: 'block', height: '100%', width: `${(pwStrength.score / 5) * 100}%`, background: pwStrength.color }} />
                </span>
                <span style={{ font: '700 11px Consolas', letterSpacing: '1.5px', color: pwStrength.color, textTransform: 'uppercase' }}>{pwStrength.label}</span>
              </span>
            )}
          </label>
          <label className="v2-label">Confirm password
            <input className="v2-field" type={showPassword ? 'text' : 'password'} name="confirmPassword" value={formData.confirmPassword} onChange={handleChange} placeholder="Repeat password" disabled={loading} autoComplete="new-password" />
            {formData.confirmPassword && formData.password === formData.confirmPassword && (
              <span style={{ font: '700 11px Consolas', letterSpacing: '1.5px', color: '#16a34a', display: 'block', marginTop: -14, marginBottom: 16 }}>✓ PASSWORDS MATCH</span>
            )}
          </label>
          <button type="button" className="v2-btn" onClick={nextStep}>Continue　↗</button>
        </div>
      )}

      {step === 2 && (
        <div>
          <label className="v2-label">Public handle
            <input className="v2-field" type="text" name="displayTag" value={formData.displayTag} onChange={handleChange} placeholder="Choose a name" disabled={loading} autoFocus />
            <span style={{ fontSize: 13, opacity: .6, display: 'block', marginTop: -12, marginBottom: 14 }}>3–15 characters: letters, numbers, underscores</span>
          </label>
          <label className="v2-label">Gender
            <select className="v2-field" name="gender" value={formData.gender} onChange={handleChange} disabled={loading}>
              <option value="">Select…</option>
              <option value="male">Male</option>
              <option value="female">Female</option>
              <option value="other">Other</option>
              <option value="prefer_not_to_say">Prefer not to say</option>
            </select>
          </label>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 110px', gap: 14 }}>
            <label className="v2-label">City
              <input className="v2-field" type="text" name="city" value={formData.city} onChange={handleChange} placeholder="Rockford" disabled={loading} autoComplete="address-level2" />
            </label>
            <label className="v2-label">State
              <input className="v2-field" type="text" name="state" value={formData.state}
                onChange={e => setFormData(p => ({ ...p, state: e.target.value.toUpperCase() }))} placeholder="IL" maxLength={2} disabled={loading} autoComplete="address-level1" />
            </label>
          </div>
          <label className="v2-label">Bio (optional)
            <textarea className="v2-field" name="bio" value={formData.bio} onChange={handleChange} placeholder="Tell the community about yourself…" rows={2} maxLength={500} disabled={loading} />
          </label>
          <button type="button" className="v2-ghost v2-btn" onClick={prevStep}>← Back</button>
          <button type="button" className="v2-btn" onClick={nextStep}>Continue　↗</button>
        </div>
      )}

      {step === 3 && (
        <form onSubmit={handleSubmit}>
          <span className="v2-label">Profile photo (optional)</span>
          <div style={{ display: 'flex', alignItems: 'center', gap: 16, margin: '10px 0 20px' }}>
            {formData.profileImage ? (
              <img src={formData.profileImage} alt="Profile preview" style={{ width: 64, height: 64, objectFit: 'cover', borderRadius: '50%' }} />
            ) : (
              <span style={{ width: 64, height: 64, borderRadius: '50%', border: '1px solid var(--rule)', display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}><Icon name="camera" size={24} /></span>
            )}
            <label style={{ font: '700 13px Consolas', letterSpacing: '1.5px', textTransform: 'uppercase', cursor: 'pointer', textDecoration: 'underline' }}>
              {formData.profileImage ? 'Change photo' : 'Upload photo'}
              <input type="file" accept="image/*" onChange={handlePhotoUpload} style={{ display: 'none' }} />
            </label>
          </div>
          <span className="v2-label">Car interests (select all that apply)</span>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, margin: '12px 0 24px' }}>
            {CAR_INTERESTS.map(interest => (
              <button type="button" key={interest}
                className="v2-ghost v2-btn"
                style={{ margin: 0, padding: '8px 14px', fontSize: 13, ...(formData.carInterests.includes(interest) ? { background: 'var(--accent)', color: '#101418', borderColor: 'var(--accent)' } : {}) }}
                onClick={() => toggleInterest(interest)}
                aria-pressed={formData.carInterests.includes(interest)}>
                {interest}
              </button>
            ))}
          </div>
          <button type="button" className="v2-ghost v2-btn" onClick={prevStep}>← Back</button>
          <button type="submit" className="v2-btn" disabled={loading}>
            {loading ? 'Creating…' : 'Create account　↗'}
          </button>
        </form>
      )}

      <p style={{ fontSize: 15 }}>Already a member?　<Link to="/login" style={{ textDecoration: 'underline' }}>Sign in</Link></p>
    </AuthShell>
  );
};

export default SignUpV2;
