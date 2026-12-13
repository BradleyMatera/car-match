import React, { Suspense, lazy, useContext, useEffect, useState } from 'react';
import { BrowserRouter as Router, Route, Routes, Navigate, Link, useLocation } from 'react-router-dom';
import './App.css';
import Home from './components/Home';
import Login from './components/Login';
import Layout from './components/Layout';
import AuthContext, { AuthProvider } from './context/AuthContext';
import Icon from './components/Icons';
import { trackPageView } from './utils/analytics';
import { DesignProvider, useDesign, useDesignV2 } from './design/context';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';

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

// Design system v2 — ported components behind the reversible switch (?design=v2).
const HomeV2 = lazy(() => import('./components/v2/Home'));
const LoginV2 = lazy(() => import('./components/v2/Login'));
const SignUpV2 = lazy(() => import('./components/v2/SignUp'));
const ResetPasswordV2 = lazy(() => import('./components/v2/ResetPassword'));
const VerifyEmailV2 = lazy(() => import('./components/v2/VerifyEmail'));
const EventsV2 = lazy(() => import('./components/v2/Events'));
const ForumsV2 = lazy(() => import('./components/v2/Forums'));
const MarketplaceV2 = lazy(() => import('./components/v2/Marketplace'));
const BusinessesV2 = lazy(() => import('./components/v2/Businesses'));
const MembersV2 = lazy(() => import('./components/v2/Members'));
const PublicProfileV2 = lazy(() => import('./components/v2/PublicProfile'));
const SearchV2 = lazy(() => import('./components/v2/Search'));
const FeedV2 = lazy(() => import('./components/v2/Feed'));
const MessagesV2 = lazy(() => import('./components/v2/Messages'));
const VehicleLookupV2 = lazy(() => import('./components/v2/VehicleLookup'));
const ProfileV2 = lazy(() => import('./components/v2/Profile'));
const AdminV2 = lazy(() => import('./components/v2/Admin'));
const ClubsV2 = lazy(() => import('./components/v2/Clubs'));

const RequireAuth = ({ isLoggedIn, children }) => {
  const location = useLocation();
  if (!isLoggedIn) {
    return <Navigate to="/login" replace state={{ from: `${location.pathname}${location.search}` }} />;
  }
  return children;
};

const V2Routes = ({ isLoggedIn }) => {
  const location = useLocation();
  const reduce = useReducedMotion();
  return (
    <AnimatePresence mode="wait">
      <motion.div key={location.pathname}
        initial={reduce ? { opacity: 0 } : { opacity: 0, y: 14 }}
        animate={{ opacity: 1, y: 0 }}
        exit={{ opacity: 0 }}
        transition={{ type: 'spring', stiffness: 300, damping: 34 }}>
        <Routes location={location}>
    <Route path="/" element={<HomeV2 />} />
    <Route path="/events" element={<EventsV2 />} />
    <Route path="/forums" element={<ForumsV2 />} />
    <Route path="/vehicle-lookup" element={<VehicleLookupV2 />} />
    <Route path="/businesses" element={<BusinessesV2 />} />
    <Route path="/marketplace" element={<MarketplaceV2 />} />
    <Route path="/u/:username" element={<PublicProfileV2 />} />
    <Route path="/members" element={<MembersV2 />} />
    <Route path="/clubs" element={<ClubsV2 />} />
    <Route path="/search" element={<SearchV2 />} />
    <Route path="/login" element={isLoggedIn ? <Navigate to="/" /> : <LoginV2 />} />
    <Route path="/signup" element={isLoggedIn ? <Navigate to="/" /> : <SignUpV2 />} />
    <Route path="/forgot-password" element={<LoginV2 />} />
    <Route path="/reset-password" element={<ResetPasswordV2 />} />
    <Route path="/verify-email" element={<VerifyEmailV2 />} />
    <Route path="/feed" element={<RequireAuth isLoggedIn={isLoggedIn}><FeedV2 /></RequireAuth>} />
    <Route path="/messages" element={<RequireAuth isLoggedIn={isLoggedIn}><MessagesV2 /></RequireAuth>} />
    <Route path="/admin" element={<RequireAuth isLoggedIn={isLoggedIn}><AdminV2 /></RequireAuth>} />
    <Route path="/profile" element={<RequireAuth isLoggedIn={isLoggedIn}><ProfileV2 /></RequireAuth>} />
    <Route path="*" element={<Navigate to="/" />} />
        </Routes>
      </motion.div>
    </AnimatePresence>
  );
};

function AppContent() {
  const { currentUser, logout, loadingAuth } = useContext(AuthContext);
  const isLoggedIn = !!currentUser;
  const v2 = useDesignV2();
  const { skin } = useDesign();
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

  // display.theme → data-theme on <html>. 'system' resolves to the OS value;
  // CSS only recolors neutral .v2 surfaces — paper/race editorial sections
  // keep their art direction.
  useEffect(() => {
    const t = currentUser?.preferences?.display?.theme || 'system';
    document.documentElement.dataset.theme = t === 'light' || t === 'dark' ? t : 'system';
  }, [currentUser?.preferences?.display?.theme]);

  // design skin → data-v2skin on <html>. 'midnight' recolors the paper
  // surfaces to the dark ink palette while keeping editorial typography.
  useEffect(() => {
    document.documentElement.dataset.v2skin = v2 ? skin : '';
  }, [v2, skin]);

  if (loadingAuth) {
    return <div className="app-loading">Loading application...</div>;
  }

  if (v2) {
    return (
      <Suspense fallback={<div className="app-loading">Loading...</div>}>
        <V2Routes isLoggedIn={isLoggedIn} />
      </Suspense>
    );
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
        <Link to="/" className="logo"><Icon name="clubMark" size={26} strokeWidth={1.8} /><span className="logo-text">CAR<em>MATCH</em></span></Link>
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
          <Route path="/feed" element={<RequireAuth isLoggedIn={isLoggedIn}><Layout><Feed /></Layout></RequireAuth>} />
          <Route path="/messages" element={<RequireAuth isLoggedIn={isLoggedIn}><Layout><MessagesPage /></Layout></RequireAuth>} />
          <Route path="/admin" element={<RequireAuth isLoggedIn={isLoggedIn}><Layout><Admin /></Layout></RequireAuth>} />
          <Route path="/profile" element={<RequireAuth isLoggedIn={isLoggedIn}><Layout><Profile /></Layout></RequireAuth>} />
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
        <DesignProvider>
          <AppContent />
        </DesignProvider>
      </AuthProvider>
    </Router>
  );
}

export default App;
