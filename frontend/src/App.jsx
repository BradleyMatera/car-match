import React, { Suspense, lazy, useContext, useEffect, useState } from 'react';
import { BrowserRouter as Router, Route, Routes, Navigate, Link, useLocation } from 'react-router-dom';
import './App.css';
import Home from './components/Home';
import Login from './components/Login';
import Layout from './components/Layout';
import AuthContext, { AuthProvider } from './context/AuthContext';
import Icon from './components/Icons';
import { trackPageView } from './utils/analytics';

const Events = lazy(() => import('./components/Events'));
const Profile = lazy(() => import('./components/Profile'));
const Forums = lazy(() => import('./components/Forums'));
const SignUp = lazy(() => import('./components/SignUp'));
const VehicleLookup = lazy(() => import('./components/VehicleLookup'));
const BusinessDirectory = lazy(() => import('./components/BusinessDirectory'));
const Marketplace = lazy(() => import('./components/Marketplace'));
const MessagesPage = lazy(() => import('./components/MessagesPage'));
const PublicProfile = lazy(() => import('./components/PublicProfile'));
const NotificationBell = lazy(() => import('./components/NotificationBell'));
const Members = lazy(() => import('./components/Members'));
const ResetPassword = lazy(() => import('./components/ResetPassword'));
const VerifyEmail = lazy(() => import('./components/VerifyEmail'));
const Feed = lazy(() => import('./components/Feed'));
const Admin = lazy(() => import('./components/Admin'));
const Search = lazy(() => import('./components/Search'));

function AppContent() {
  const { currentUser, logout, loadingAuth } = useContext(AuthContext);
  const isLoggedIn = !!currentUser;
  const location = useLocation();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  useEffect(() => {
    trackPageView(`${location.pathname}${location.search}`);
  }, [location]);

  useEffect(() => {
    setMobileMenuOpen(false);
  }, [location]);

  useEffect(() => {
    document.documentElement.dataset.textSize =
      currentUser?.preferences?.display?.textSize === 'large' ? 'large' : '';
  }, [currentUser?.preferences?.display?.textSize]);

  if (loadingAuth) {
    return <div className="app-loading">Loading application...</div>;
  }

  const publicLinks = (
    <>
      <li><Link to="/">Discover</Link></li>
      <li><Link to="/events">Events</Link></li>
      <li><Link to="/forums">Forums</Link></li>
      <li><Link to="/marketplace">Marketplace</Link></li>
      <li><Link to="/businesses">Shops</Link></li>
      <li><Link to="/members">Members</Link></li>
      <li><Link to="/vehicle-lookup">Garage Tools</Link></li>
    </>
  );

  const navLinks = isLoggedIn ? (
    <>
      {publicLinks}
      <li><Link to="/feed">Feed</Link></li>
      <li><Link to="/messages">Messages</Link></li>
      {currentUser?.role === 'admin' && <li><Link to="/admin">Admin</Link></li>}
      <li><Link to="/profile">Profile</Link></li>
      <li><button onClick={logout} className="logout-button">Logout</button></li>
    </>
  ) : (
    <>
      {publicLinks}
      <li><Link to="/login">Sign In</Link></li>
      <li><Link to="/signup" className="nav-join-link">Join</Link></li>
    </>
  );

  return (
    <div className={`App ${mobileMenuOpen ? 'mobile-menu-open' : ''}`}>
      <header className="top-nav">
        <Link to="/" className="logo"><Icon name="flagCheckered" size={22} strokeWidth={1.9} /><span className="logo-text">CAR<em>MATCH</em></span></Link>
        <nav className="nav-desktop">
          <ul>
            {navLinks}
          </ul>
        </nav>
        <Link to="/search" className="nav-search-link" aria-label="Search"><Icon name="search" size={18} /></Link>
        {isLoggedIn && <Suspense fallback={null}><NotificationBell /></Suspense>}
        <button
          className="hamburger"
          onClick={() => setMobileMenuOpen(!mobileMenuOpen)}
          aria-label="Toggle menu"
          aria-expanded={mobileMenuOpen}
        >
          <span className={`hamburger-line ${mobileMenuOpen ? 'open' : ''}`}></span>
          <span className={`hamburger-line ${mobileMenuOpen ? 'open' : ''}`}></span>
          <span className={`hamburger-line ${mobileMenuOpen ? 'open' : ''}`}></span>
        </button>
      </header>
      {mobileMenuOpen && (
        <>
          <div className="mobile-nav-overlay" onClick={() => setMobileMenuOpen(false)} />
          <nav className="nav-mobile">
            <ul>
              {navLinks}
            </ul>
          </nav>
        </>
      )}
      <main>
        <Suspense fallback={<div className="app-loading">Loading...</div>}>
        <Routes>
          <Route path="/" element={<Layout><Home /></Layout>} />
          <Route path="/events" element={<Layout><Events /></Layout>} />
          <Route path="/forums" element={<Layout><Forums /></Layout>} />
          <Route path="/vehicle-lookup" element={<Layout><VehicleLookup /></Layout>} />
          <Route path="/businesses" element={<Layout><BusinessDirectory /></Layout>} />
          <Route path="/marketplace" element={<Layout><Marketplace /></Layout>} />
          <Route path="/u/:username" element={<Layout><PublicProfile /></Layout>} />
          <Route path="/members" element={<Layout><Members /></Layout>} />
          <Route path="/search" element={<Layout><Search /></Layout>} />
          <Route path="/login" element={isLoggedIn ? <Navigate to="/" /> : <Login />} />
          <Route path="/signup" element={isLoggedIn ? <Navigate to="/" /> : <SignUp />} />
          <Route path="/forgot-password" element={<Login />} />
          <Route path="/reset-password" element={<ResetPassword />} />
          <Route path="/verify-email" element={<VerifyEmail />} />
          <Route path="/feed" element={isLoggedIn ? <Layout><Feed /></Layout> : <Navigate to="/login" />} />
          <Route path="/messages" element={isLoggedIn ? <Layout><MessagesPage /></Layout> : <Navigate to="/login" />} />
          <Route path="/admin" element={isLoggedIn ? <Layout><Admin /></Layout> : <Navigate to="/login" />} />
          <Route path="/profile" element={isLoggedIn ? <Layout><Profile /></Layout> : <Navigate to="/login" />} />
          <Route path="*" element={<Navigate to="/" />} />
        </Routes>
        </Suspense>
      </main>
    </div>
  );
}

function App() {
  return (
    <Router basename={import.meta.env.BASE_URL.replace(/\/$/, '')}>
      <AuthProvider>
        <AppContent />
      </AuthProvider>
    </Router>
  );
}

export default App;
