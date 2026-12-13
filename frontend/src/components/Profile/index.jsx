import React, { useState, useEffect, useCallback, useContext } from 'react';
import { useSearchParams } from 'react-router-dom';
import './Profile.css';
import './profile.cards.css';
import api from '../../api/client';
import AuthContext from '../../context/AuthContext';
import { useDesign } from '../../design/context';
import Section from '../Section';
import Grid from '../Grid';
import Spacing from '../Spacing';
import { applySEO } from '../../utils/seo';
import { formatEventDate } from '../../utils/dates';
import { toast } from '../../utils/toast';
import Icon from '../Icons';

const UpgradeModal = ({ show, onClose, onUpgrade }) => {
  if (!show) return null;
  useEffect(() => {
    if (activeTab !== 'settings' || !token) return;
    api.getMyReports(token).then(r => setMyReports(r.data || [])).catch(() => setMyReports([]));
    api.getBlocks(token).then(r => setMyBlocks(r.data || [])).catch(() => setMyBlocks([]));
  }, [activeTab, token]);

  return (
    <div className="modal-backdrop">
      <div className="modal-content">
        <h3>Upgrade Required</h3>
        <p>This feature or action requires a premium account.</p>
        <button onClick={onUpgrade} className="btn btn-success">Upgrade to Premium</button>
        <button onClick={onClose} className="btn">Close</button>
      </div>
    </div>
  );
};

const Profile = () => {
  const { currentUser, token, updateCurrentUser } = useContext(AuthContext);
  const { setDesign } = useDesign();
  const [searchParams] = useSearchParams();

  const [userEvents, setUserEvents] = useState([]);
  const [myRsvpMap, setMyRsvpMap] = useState(() => new Map());
  const [loadingProfileData, setLoadingProfileData] = useState(true);
  const [profileError, setProfileError] = useState(null);
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [updatedUser, setUpdatedUser] = useState(currentUser || {});
  const [prefs, setPrefs] = useState(currentUser?.preferences || { notifications:{}, privacy:{}, display:{}, connections:{} });

  const [messages, setMessages] = useState([]);
  const [messageCounts, setMessageCounts] = useState({ inbox: 0, unread: 0, sent: 0, system: 0, locked: 0 });
  const [activeMessageTab, setActiveMessageTab] = useState('inbox');
  const [messageFilters, setMessageFilters] = useState({ gender: '', radius: '', sortBy: 'timestamp' });
  const [loadingMessages, setLoadingMessages] = useState(false);
  const [messageError, setMessageError] = useState(null);
  const [myReports, setMyReports] = useState([]);
  const [myBlocks, setMyBlocks] = useState([]);
  const [newMessageText, setNewMessageText] = useState('');
  const [recipientUsername, setRecipientUsername] = useState('');
  // const [replyingTo, setReplyingTo] = useState(null); // replyingTo was unused
  const [showUpgradeModal, setShowUpgradeModal] = useState(false);
  const [showAddVehicle, setShowAddVehicle] = useState(false);
  const [newVehicle, setNewVehicle] = useState({ name: '', make: '', model: '', year: '', description: '' });
  const [editingVehicleId, setEditingVehicleId] = useState(null);
  const [editVehicleData, setEditVehicleData] = useState({ name: '', make: '', model: '', year: '', description: '' });
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [deleteConfirmText, setDeleteConfirmText] = useState('');
  const [photoFailed, setPhotoFailed] = useState(false);
  const [passwordForm, setPasswordForm] = useState({ current: '', new: '', confirm: '' });

  useEffect(() => {
    return applySEO({
      title: 'Profile',
      description: 'Manage your CarMatch profile, garage, events, and messaging preferences. Update your bio and stay connected with fellow drivers.',
      canonical: 'https://bradleymatera.github.io/car-match/profile'
    });
  }, []);

  const isEffectivelyPremium = currentUser?.premiumStatus || currentUser?.developerOverride;
  const [activeTab, setActiveTab] = useState(() => { // profile|garage|events|settings|messages
    const t = searchParams.get('tab');
    return ['profile','garage','events','settings','messages'].includes(t) ? t : 'profile';
  });

  useEffect(() => {
    if (currentUser) {
      setUpdatedUser(currentUser);
      setPrefs(currentUser.preferences || { notifications:{}, privacy:{}, display:{}, connections:{} });
    } else {
      setLoadingProfileData(false);
    }
  }, [currentUser]);

  // Reset photo fallback when the profile image URL changes
  useEffect(() => {
    setPhotoFailed(false);
  }, [currentUser?.profileImage]);

  // Escape key closes any open modal/dialog
  useEffect(() => {
    const handleKeyDown = (e) => {
      if (e.key === 'Escape') {
        setShowUpgradeModal(false);
        setShowDeleteConfirm(false);
        setShowAddVehicle(false);
        setEditingVehicleId(null);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  const fetchMessagesForTab = useCallback(async (tab, currentFilters) => {
    if (!currentUser || !token) return;
    setLoadingMessages(true);
    setMessageError(null);
    let categoryToFetch = tab;
    let clientSideMessages = [];

    try {
      if (tab === 'system') {
        // Client-side filter for system messages from mock or a dedicated endpoint if available
        const allInboxMessages = await api.fetchMessages(token, 'inbox', {}); // Fetch all to find system
        clientSideMessages = allInboxMessages.filter(msg => msg.systemMessage === true && msg.recipientId === currentUser.id);
        setMessages(clientSideMessages);
      } else if (tab === 'unread') {
        const allInboxMessages = await api.fetchMessages(token, 'inbox', {});
        clientSideMessages = allInboxMessages.filter(msg => !msg.read && msg.recipientId === currentUser.id && !msg.systemMessage);
        setMessages(clientSideMessages);
      } else if (tab === 'locked') {
        const allInboxMessages = await api.fetchMessages(token, 'inbox', {});
        clientSideMessages = allInboxMessages.filter(msg => msg.isLocked);
        setMessages(clientSideMessages);
      } else {
        const apiFilters = isEffectivelyPremium ? currentFilters : {};
        const fetchedMessages = await api.fetchMessages(token, categoryToFetch, apiFilters);
        setMessages(fetchedMessages);
      }
    } catch (err) {
      setMessageError(err.message || 'Failed to load messages.');
      setMessages([]);
    } finally {
      setLoadingMessages(false);
    }
  }, [currentUser, token, isEffectivelyPremium]); // Added isEffectivelyPremium

  const fetchMessageCounts = useCallback(async () => {
    if (!currentUser || !token) return;
    try {
      const [inbox, sent] = await Promise.all([
        api.fetchMessages(token, 'inbox', {}),
        api.fetchMessages(token, 'sent', {}),
      ]);
      const system = inbox.filter(msg => msg.systemMessage === true && msg.recipientId === currentUser.id);
      const unread = inbox.filter(msg => !msg.read && msg.recipientId === currentUser.id && !msg.systemMessage);
      const locked = inbox.filter(msg => msg.isLocked);
      setMessageCounts({
        inbox: inbox.length,
        unread: unread.length,
        sent: sent.length,
        system: system.length,
        locked: locked.length,
      });
    } catch (err) {
      // silent — counts are non-critical
    }
  }, [currentUser, token]);

  useEffect(() => {
    const fetchInitialData = async () => {
      if (!currentUser) {
        setLoadingProfileData(false);
        return;
      }
      setLoadingProfileData(true);
      setProfileError(null);
      try {
        if (token) {
          const events = await api.getUserEvents(currentUser.id);
          setUserEvents(events);
          try {
            const mine = await api.getMyRsvps(token);
            const map = new Map();
            (mine || []).forEach(r => map.set(String(r.eventId), true));
            setMyRsvpMap(new Map(map));
          } catch {}
        }
        // Initial fetch for the default tab
        fetchMessagesForTab(activeMessageTab, messageFilters);
        fetchMessageCounts();
      } catch (err) {
        setProfileError('Failed to load initial profile page data.');
        console.error(err);
      } finally {
        setLoadingProfileData(false);
      }
    };
    if (currentUser && token) { // Ensure currentUser and token are available
        fetchInitialData();
    } else {
        setLoadingProfileData(false); // Not logged in or no token
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps 
  }, [currentUser, token]); // Only re-run if user or token changes for initial load

   useEffect(() => {
    if (currentUser && token) {
        fetchMessagesForTab(activeMessageTab, messageFilters);
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeMessageTab, messageFilters]); // Re-fetch when tab or filters change


  const handleSendMessage = async (e) => {
    e.preventDefault();
    if (!currentUser || !token || !recipientUsername || !newMessageText) {
      toast.info("Recipient and message text are required.");
      return;
    }
    setLoadingMessages(true);
    try {
      const response = await api.sendMessage(token, recipientUsername, newMessageText);
      if (response.action === "upgradeRequired") {
        setShowUpgradeModal(true);
        setMessageError(response.message);
      } else {
        setNewMessageText('');
        setRecipientUsername('');
        // setReplyingTo(null); // replyingTo was unused
        toast.success('Message sent!');
        fetchMessagesForTab(activeMessageTab, messageFilters);
        fetchMessageCounts();
      }
    } catch (err) {
      toast.error(`Failed to send message: ${err.message}`);
    } finally {
      setLoadingMessages(false);
    }
  };

  const handleInputChange = (e) => {
    const { name, value } = e.target;
    setUpdatedUser((prev) => {
      const next = { ...prev };
      switch (name) {
        case 'name':
          next.name = value;
          break;
        case 'displayTag':
          next.displayTag = value;
          break;
        case 'gender':
          next.gender = value;
          break;
        case 'bio':
          next.bio = value.slice(0, 500);
          next.biography = value.slice(0, 500);
          break;
        case 'email':
          next.email = value;
          break;
        case 'age':
          next.age = value;
          break;
        case 'biography':
          next.biography = value.slice(0, 500);
          break;
        case 'profileImage':
          next.profileImage = value;
          break;
        default:
          return prev;
      }
      return next;
    });
  };

  const handleResendVerification = async () => {
    try {
      await api.resendVerification(token);
      toast.success('Verification email sent — check your inbox.');
    } catch (err) {
      toast.error(err.message || 'Could not send verification email.');
    }
  };

  const handleCancelEmailChange = async () => {
    try {
      await api.updateUser(token, currentUser.id, { cancelEmailChange: true });
      updateCurrentUser({ ...currentUser, pendingEmail: null });
      toast.success('Pending email change cancelled.');
    } catch (err) {
      toast.error(err.message || 'Cancel failed.');
    }
  };

  const handleSave = async () => {
    if (!currentUser || !token) return;
    setSaving(true);
    try {
      const dataToSave = { preferences: prefs };
      if (typeof updatedUser.name === 'string') dataToSave.name = updatedUser.name;
      if (typeof updatedUser.displayTag === 'string') dataToSave.displayTag = updatedUser.displayTag;
      if (typeof updatedUser.gender === 'string') dataToSave.gender = updatedUser.gender;
      if (typeof updatedUser.biography === 'string') dataToSave.biography = updatedUser.biography;
      if (typeof updatedUser.profileImage === 'string') dataToSave.profileImage = updatedUser.profileImage;
      if (typeof updatedUser.email === 'string') dataToSave.email = updatedUser.email;
      if (updatedUser.location && typeof updatedUser.location === 'object') dataToSave.location = updatedUser.location;
      const resp = await api.updateUser(token, currentUser.id, dataToSave);
      updateCurrentUser(resp.user || dataToSave);
      setEditing(false);
      toast.success('Profile updated.');
    } catch (err) {
      toast.error(`Failed to save changes: ${err.message}`);
    } finally {
      setSaving(false);
    }
  };

  const handleUpgradePremium = async () => {
    if (!currentUser || !token) return;
    try {
      const updatedUserData = await api.upgradeToPremium(token, currentUser.id);
      updateCurrentUser(updatedUserData.user);
      setShowUpgradeModal(false);
      toast.success('Successfully upgraded to premium!');
    } catch (error) {
      toast.error(`Failed to upgrade: ${error.message}`);
    }
  };

  const toggleRsvp = async (eventId) => {
    if (!token) { toast.info('Please log in.'); return; }
    try {
      const eid = String(eventId);
      const currentlyGoing = myRsvpMap instanceof Map && myRsvpMap.get(eid) === true;
      if (currentlyGoing) {
        await api.cancelRsvp(token, eid);
        setMyRsvpMap(prev => {
          const next = new Map(prev);
          next.set(eid, false);
          return next;
        });
      } else {
        await api.rsvpToEvent(token, eid);
        setMyRsvpMap(prev => {
          const next = new Map(prev);
          next.set(eid, true);
          return next;
        });
      }
      // Refresh user events after RSVP change
      try { const events = await api.getUserEvents(currentUser.id); setUserEvents(events); } catch {}
    } catch (e) {
      toast.error(e.message || 'Failed to toggle RSVP');
    }
  };

  // Dev override removed from UI; no handler needed.

  const handleAddVehicle = async () => {
    if (!currentUser || !token) return;
    if (!newVehicle.name || !newVehicle.make) {
      toast.info('Vehicle name and make are required.');
      return;
    }
    try {
      const carId = Date.now();
      const updatedCars = [...(currentUser.cars || []), { ...newVehicle, id: carId, photos: [] }];
      const resp = await api.updateUser(token, currentUser.id, { cars: updatedCars });
      updateCurrentUser(resp.user || { ...currentUser, cars: updatedCars });
      setNewVehicle({ name: '', make: '', model: '', year: '', description: '' });
      setShowAddVehicle(false);
      toast.success('Vehicle added to your garage.');
    } catch (err) {
      toast.error('Failed to add vehicle: ' + (err.message || 'Unknown error'));
    }
  };

  const handleEditVehicle = (car) => {
    setEditingVehicleId(car.id);
    setEditVehicleData({ name: car.name || '', make: car.make || '', model: car.model || '', year: car.year || '', description: car.description || '' });
  };

  const handleSaveEditedVehicle = async () => {
    if (!currentUser || !token || editingVehicleId == null) return;
    if (!editVehicleData.name || !editVehicleData.make) {
      toast.info('Vehicle name and make are required.');
      return;
    }
    try {
      const updatedCars = (currentUser.cars || []).map(car =>
        car.id === editingVehicleId ? { ...car, ...editVehicleData } : car
      );
      const resp = await api.updateUser(token, currentUser.id, { cars: updatedCars });
      updateCurrentUser(resp.user || { ...currentUser, cars: updatedCars });
      setEditingVehicleId(null);
      setEditVehicleData({ name: '', make: '', model: '', year: '', description: '' });
      toast.success('Vehicle updated.');
    } catch (err) {
      toast.error('Failed to update vehicle: ' + (err.message || 'Unknown error'));
    }
  };

  const handleDeleteVehicle = async (carId) => {
    if (!currentUser || !token) return;
    try {
      const updatedCars = (currentUser.cars || []).filter(car => car.id !== carId);
      const resp = await api.updateUser(token, currentUser.id, { cars: updatedCars });
      updateCurrentUser(resp.user || { ...currentUser, cars: updatedCars });
      if (editingVehicleId === carId) {
        setEditingVehicleId(null);
        setEditVehicleData({ name: '', make: '', model: '', year: '', description: '' });
      }
      toast.success('Vehicle removed from your garage.');
    } catch (err) {
      toast.error('Failed to delete vehicle: ' + (err.message || 'Unknown error'));
    }
  };

  const handleReply = (messageToReplyTo) => {
    if (!isEffectivelyPremium && messageToReplyTo.isLocked) {
        setShowUpgradeModal(true);
        return;
    }
    setRecipientUsername(messageToReplyTo.senderUsername);
    const quotedText = `> ${messageToReplyTo.text.split('\n').join('\n> ')}\n\n`;
    setNewMessageText(quotedText);
    // setReplyingTo(messageToReplyTo); // replyingTo was unused
    document.getElementById('newMessageTextarea')?.focus();
  };

  const toggleMessageReadStatus = async (messageId, currentReadStatus) => {
    const newStatus = !currentReadStatus;
    setMessages(prevMessages =>
      prevMessages.map(msg =>
        (msg.id === messageId || msg._id === messageId) ? { ...msg, read: newStatus } : msg
      )
    );
    try {
      await api.markMessageAsReadUnread(token, messageId, newStatus);
      fetchMessageCounts();
    } catch (err) {
      // Revert on failure
      setMessages(prevMessages =>
        prevMessages.map(msg =>
          (msg.id === messageId || msg._id === messageId) ? { ...msg, read: currentReadStatus } : msg
        )
      );
      console.error('Failed to update message read status:', err);
    }
  };

  const handleDeleteMessage = (messageId) => {
    setMessages(prevMessages => prevMessages.filter(msg => (msg.id !== messageId && msg._id !== messageId)));
    fetchMessageCounts();
    toast.info("Message removed from view.");
  };

  const handleFilterChange = (e) => {
    setMessageFilters(prev => ({ ...prev, [e.target.name]: e.target.value }));
  };

  const applyMessageFilters = () => {
    if (!isEffectivelyPremium && (messageFilters.gender || messageFilters.radius || messageFilters.sortBy === 'proximity')) {
      setShowUpgradeModal(true);
      return;
    }
    fetchMessagesForTab(activeMessageTab, messageFilters);
  };

  // Settings persistence — immediately persist preference toggles
  const persistPrefs = async (nextPrefs) => {
    if (!currentUser || !token) return;
    setPrefs(nextPrefs);
    try {
      await api.updateUser(token, currentUser.id, { preferences: nextPrefs });
      updateCurrentUser({ ...currentUser, preferences: nextPrefs });
      toast.success("Settings saved.");
    } catch (err) {
      toast.error("Failed to save setting: " + (err.message || 'Unknown error'));
      setPrefs(prefs);
    }
  };

  const handlePasswordChange = async (e) => {
    e.preventDefault();
    if (!passwordForm.current) {
      toast.error("Please enter your current password.");
      return;
    }
    if (passwordForm.new !== passwordForm.confirm) {
      toast.error("New passwords do not match.");
      return;
    }
    if (!passwordForm.new) {
      toast.error("Please enter a new password.");
      return;
    }
    if (passwordForm.new.length < 8) {
      toast.error("New password must be at least 8 characters.");
      return;
    }
    try {
      await api.changePassword(token, currentUser.id, passwordForm.current, passwordForm.new);
      toast.success("Password updated.");
      setPasswordForm({ current: '', new: '', confirm: '' });
    } catch (err) {
      toast.error(err?.message || "Password change failed.");
    }
  };

  const handleDeleteAccount = async () => {
    if (!token) { toast.info('Please log in.'); return; }
    if (deleteConfirmText !== 'DELETE') {
      toast.error('You must type DELETE to confirm.');
      return;
    }
    try {
      await api.deleteUser(token, currentUser.id);
      toast.success('Account deleted.');
      window.location.href = `${import.meta.env.BASE_URL}login`;
    } catch (e) {
      toast.error(e.message || 'Failed to delete account');
    }
  };

  const renderProfilePhoto = () => {
    const fallback = currentUser?.name ? currentUser.name.charAt(0).toUpperCase() : 'CM';
    if (photoFailed || !currentUser.profileImage) {
      return (
        <div className="profile-photo profile-photo-fallback" role="img" aria-label="Profile avatar">
          <span>{fallback}</span>
        </div>
      );
    }
    return (
      <img
        src={currentUser.profileImage}
        alt="Profile"
        className="profile-photo"
        onError={() => setPhotoFailed(true)}
      />
    );
  };

  const formatMemberSince = (dateStr) => {
    if (!dateStr) return 'Recently';
    try {
      return new Date(dateStr).toLocaleDateString('en-US', { month: 'short', year: 'numeric' });
    } catch {
      return 'Recently';
    }
  };

  const renderSocialLinks = () => {
    const conns = prefs?.connections || currentUser?.preferences?.connections || {};
    const links = [];
    if (conns.instagram) {
      links.push(
        <a key="ig" className="social-link social-link-ig" href={`https://instagram.com/${conns.instagram.replace('@','')}`} target="_blank" rel="noopener noreferrer" title="Instagram" aria-label="Instagram">
          <span>IG</span>
        </a>
      );
    }
    if (conns.twitter) {
      links.push(
        <a key="tw" className="social-link social-link-tw" href={`https://twitter.com/${conns.twitter.replace('@','')}`} target="_blank" rel="noopener noreferrer" title="Twitter" aria-label="Twitter">
          <span>X</span>
        </a>
      );
    }
    if (conns.website) {
      const url = conns.website.startsWith('http') ? conns.website : `https://${conns.website}`;
      links.push(
        <a key="web" className="social-link" href={url} target="_blank" rel="noopener noreferrer" title="Website" aria-label="Website">
          <Icon name="link" size={16} />
        </a>
      );
    }
    return links.length > 0 ? <div className="profile-social-links">{links}</div> : null;
  };

  const renderStatsRow = () => {
    const carCount = (currentUser.cars || []).length;
    const eventCount = (userEvents || []).length;
    const forumPosts = currentUser.forumPosts || currentUser.posts || 0;
    const memberSince = formatMemberSince(currentUser.createdAt || currentUser.joinedDate);
    return (
      <div className="profile-stats-row">
        <div className="stat-card">
          <div className="stat-value">{carCount}</div>
          <div className="stat-label">Cars in Garage</div>
        </div>
        <div className="stat-card">
          <div className="stat-value">{eventCount}</div>
          <div className="stat-label">Events Created</div>
        </div>
        <div className="stat-card">
          <div className="stat-value">{forumPosts}</div>
          <div className="stat-label">Forum Posts</div>
        </div>
        <div className="stat-card">
          <div className="stat-value" style={{ fontSize: '1.1rem', lineHeight: 1.4 }}>{memberSince}</div>
          <div className="stat-label">Member Since</div>
        </div>
      </div>
    );
  };

  if (loadingProfileData) return <div className="profile-container">Loading profile...</div>;
  if (!currentUser) return <div className="profile-container">Please log in to view your profile.</div>;
  if (profileError) return <div className="profile-container">{profileError}</div>;

  const messageTabsList = ['inbox', 'unread', 'sent', 'system', ...(!isEffectivelyPremium ? ['locked'] : [])];
  const tabLabel = (tabName) => {
    const label = tabName.charAt(0).toUpperCase() + tabName.slice(1);
    let count = 0;
    if (tabName === 'inbox') count = messageCounts.inbox;
    else if (tabName === 'unread') count = messageCounts.unread;
    else if (tabName === 'sent') count = messageCounts.sent;
    else if (tabName === 'system') count = messageCounts.system;
    else if (tabName === 'locked') count = messageCounts.locked;
    return count > 0 ? <>{label} <span className="tab-count-badge">{count}</span></> : label;
  };

  return (
    <div className="profile-container">
      <div className="subnav" role="navigation" aria-label="Profile sections">
        <div className="tabs">
          {['profile','garage','events','settings','messages'].map(t => (
            <button key={t} className={`tab ${activeTab===t?'active':''}`} onClick={()=>setActiveTab(t)} aria-current={activeTab===t?'page':undefined}>
              {t.charAt(0).toUpperCase()+t.slice(1)}
            </button>
          ))}
        </div>
      </div>
      <UpgradeModal show={showUpgradeModal} onClose={() => setShowUpgradeModal(false)} onUpgrade={handleUpgradePremium} />
      {activeTab==='profile' && (
      <Section>
        <div className="profile-header">
          <div className="profile-photo-container">
            <div className="profile-avatar-ring">
              {renderProfilePhoto()}
            </div>
            <div className="profile-photo-edit" onClick={() => document.getElementById('profile-photo-input')?.click()} style={{ cursor: 'pointer' }} title="Update profile photo"><Icon name="camera" size={15} /></div>
            <input id="profile-photo-input" type="file" accept="image/*" style={{ display: 'none' }} onChange={async (e) => {
              const file = e.target.files?.[0];
              if (!file || !token) return;
              const reader = new FileReader();
              reader.onload = async () => {
                try {
                  const resp = await api.updateUser(token, currentUser.id, { profileImage: reader.result });
                  updateCurrentUser(resp.user || { ...currentUser, profileImage: reader.result });
                  setPhotoFailed(false);
                } catch (err) {
                  toast.error('Failed to update profile photo: ' + (err.message || 'Unknown error'));
                }
              };
              reader.readAsDataURL(file);
            }} />
          </div>
          <div className="profile-info">
            <div className="profile-name-row">
              <h1>{currentUser.name || currentUser.username}, {currentUser.age || 'N/A'}</h1>
              <span className={`badge ${currentUser.premiumStatus ? 'premium' : 'badge-free'}`}>{currentUser.premiumStatus ? 'Premium' : 'Free'}</span>
            </div>
            {currentUser.displayTag && <span className="profile-display-tag">@{currentUser.displayTag}</span>}
            <div className="profile-meta-row">
              <p className="location">
                <Icon name="pin" size={14} /> {currentUser.location?.city || 'Unknown City'}, {currentUser.location?.state || 'N/A'}
              </p>
              <span className="profile-member-since"><Icon name="calendar" size={13} /> Member since {formatMemberSince(currentUser.createdAt || currentUser.joinedDate)}</span>
            </div>
            <div className="car-interests">
              {(currentUser.carInterests || []).map((interest) => (
                <span key={interest} className="interest-tag">{interest}</span>
              ))}
            </div>
            {renderSocialLinks()}
            <div className="premium-status-display">
              {!currentUser.premiumStatus && <button onClick={handleUpgradePremium} className="btn btn-primary">Upgrade to Premium</button>}
            </div>
          </div>
        </div>
        {renderStatsRow()}
      </Section>
      )}

      {activeTab==='profile' && (
      <Section>
        <h2>About Me</h2>
        <p className="bio">{currentUser.bio || currentUser.biography || 'No bio yet.'}</p>
        {editing && (
          <div className="edit-section">
            <label>Bio:
              <textarea name="bio" value={updatedUser.bio || ''} onChange={handleInputChange} rows="4" maxLength={500}/>
            </label>
            <div className="bio-char-count">{(updatedUser.bio || '').length} / 500</div>
            <div className="bio-actions">
              <button className="btn btn-primary btn-small" onClick={handleSave} disabled={saving}>{saving ? "Saving..." : "Save Bio"}</button>
              <button className="btn btn-small" onClick={() => { setEditing(false); setUpdatedUser(currentUser); }}>Cancel</button>
            </div>
          </div>
        )}
        {!editing && (
          <div className="bio-actions">
            <button className="btn btn-primary btn-small" onClick={() => setEditing(true)}>Edit Bio</button>
          </div>
        )}
      </Section>
      )}

      {activeTab==='garage' && (
      <Section>
        <h2>My Garage</h2>
        {(currentUser.cars || []).length === 0 && !showAddVehicle && (
          <div className="card empty">
            <div className="empty-illustration"><Icon name="car" size={40} /></div>
            <div className="h3">No vehicles in your garage yet</div>
            <div className="empty-text">Add your first ride to show off your build to the community.</div>
            <button className="btn btn-primary" onClick={() => setShowAddVehicle(true)}>Add Vehicle</button>
          </div>
        )}
        {showAddVehicle && (
          <div className="modal-backdrop" onClick={(e) => { if (e.target.className === 'modal-backdrop') setShowAddVehicle(false); }}>
            <div className="add-vehicle-modal">
              <h3>Add a Vehicle</h3>
              <div className="add-vehicle-form">
                <label>Vehicle Name
                  <input placeholder="e.g. My Track Build" value={newVehicle.name} onChange={e => setNewVehicle(v => ({ ...v, name: e.target.value }))} />
                </label>
                <div className="add-vehicle-form-row">
                  <label>Make
                    <input placeholder="e.g. Honda" value={newVehicle.make} onChange={e => setNewVehicle(v => ({ ...v, make: e.target.value }))} />
                  </label>
                  <label>Model
                    <input placeholder="e.g. Civic Type R" value={newVehicle.model} onChange={e => setNewVehicle(v => ({ ...v, model: e.target.value }))} />
                  </label>
                </div>
                <div className="add-vehicle-form-row">
                  <label>Year
                    <input placeholder="e.g. 2023" value={newVehicle.year} onChange={e => setNewVehicle(v => ({ ...v, year: e.target.value }))} />
                  </label>
                </div>
                <label>Description
                  <textarea placeholder="Mods, history, etc." value={newVehicle.description} onChange={e => setNewVehicle(v => ({ ...v, description: e.target.value }))} rows={3} />
                </label>
                <div className="add-vehicle-actions">
                  <button className="btn btn-primary" onClick={handleAddVehicle}>Save Vehicle</button>
                  <button className="btn" onClick={() => setShowAddVehicle(false)}>Cancel</button>
                </div>
              </div>
            </div>
          </div>
        )}
        {(currentUser.cars || []).length > 0 && (
          <>
            <div style={{ marginBottom: 16 }}>
              <button className="btn btn-primary" onClick={() => setShowAddVehicle(s => !s)}>{showAddVehicle ? 'Cancel' : 'Add Vehicle'}</button>
            </div>
            <Grid cols={1} mdCols={2} lgCols={3} gap="lg">
              {(currentUser.cars || []).map((car, index) => (
                <div key={car.id || index} className="card vehicle-card">
                  {car.photos?.[0] && <img src={car.photos[0]} alt={car.name} />}
                  <h3>{car.name}</h3>
                  {(car.make || car.model || car.year) && (
                    <div className="vehicle-meta">
                      {car.make && <span className="vehicle-meta-tag">{car.make}</span>}
                      {car.model && <span className="vehicle-meta-tag">{car.model}</span>}
                      {car.year && <span className="vehicle-meta-tag">{car.year}</span>}
                    </div>
                  )}
                  <p>{car.description}</p>
                  {editingVehicleId === car.id ? (
                    <div className="vehicle-edit-form">
                      <input placeholder="Vehicle name" value={editVehicleData.name} onChange={e => setEditVehicleData(v => ({ ...v, name: e.target.value }))} />
                      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                        <input placeholder="Make" value={editVehicleData.make} onChange={e => setEditVehicleData(v => ({ ...v, make: e.target.value }))} />
                        <input placeholder="Model" value={editVehicleData.model} onChange={e => setEditVehicleData(v => ({ ...v, model: e.target.value }))} />
                      </div>
                      <input placeholder="Year" value={editVehicleData.year} onChange={e => setEditVehicleData(v => ({ ...v, year: e.target.value }))} />
                      <textarea placeholder="Description" value={editVehicleData.description} onChange={e => setEditVehicleData(v => ({ ...v, description: e.target.value }))} rows={3} />
                      <div style={{ display: 'flex', gap: 8 }}>
                        <button className="btn btn-primary btn-small" onClick={handleSaveEditedVehicle}>Save</button>
                        <button className="btn btn-small" onClick={() => { setEditingVehicleId(null); setEditVehicleData({ name: '', make: '', model: '', year: '', description: '' }); }}>Cancel</button>
                      </div>
                    </div>
                  ) : (
                    <div className="vehicle-actions">
                      <button className="btn btn-small" onClick={() => handleEditVehicle(car)}>Edit</button>
                      <button className="btn btn-small btn-danger" onClick={() => handleDeleteVehicle(car.id)}>Delete</button>
                    </div>
                  )}
                </div>
              ))}
            </Grid>
          </>
        )}
      </Section>
      )}

      {activeTab==='events' && (
      <Section>
        <h2>My Events</h2>
        {userEvents.length > 0 ? (
          <Grid cols={1} mdCols={2} gap="md">
            {userEvents.map(ev => {
              const eid = String(ev.id);
              const going = myRsvpMap instanceof Map && myRsvpMap.get(eid) === true;
              return (
                <div key={eid} className="event-card">
                  <div className="title">{ev.title}</div>
                  {going && <span className="rsvp-status"><Icon name="check" size={13} /> You're Attending</span>}
                  <div className="meta">
                    <span><Icon name="calendar" size={13} /> {ev.date ? formatEventDate(ev.date, { weekday: 'short', month: 'short', day: 'numeric' }) : 'TBD'}</span>
                    <span><Icon name="pin" size={13} /> {ev.location || 'TBD'}</span>
                  </div>
                  <div className="actions">
                    <button className={`btn btn-small rsvp-toggle ${going ? 'going' : ''}`} onClick={()=> toggleRsvp(eid)}>
                      {going ? 'Going (Cancel)' : 'RSVP'}
                    </button>
                    <a className="btn btn-small" href={`#/events?event=${encodeURIComponent(eid)}`}>View</a>
                  </div>
                </div>
              );
            })}
          </Grid>
        ) : (
          <div className="card empty">
            <div className="empty-illustration"><Icon name="calendar" size={40} /></div>
            <div className="h3">You haven't created any events yet</div>
            <div className="empty-text">Create an event to bring the community together.</div>
            <a className="btn btn-primary" href={`${import.meta.env.BASE_URL}events`}>Browse Events</a>
          </div>
        )}
      </Section>
      )}

      {activeTab==='settings' && (
      <Section background="light">
        <h2>Account Settings</h2>
        <div className="settings-sections">
        <div className="settings-section-card">
        <div className="settings-section-title">Account Information</div>
        {editing ? (
          <div className="settings-form">
            <label>Name: <input type="text" name="name" value={updatedUser.name || ''} onChange={handleInputChange}/></label>
            <label>Email: <input type="email" name="email" value={updatedUser.email || ''} onChange={handleInputChange} /></label>
            <label>Display Tag: <input type="text" name="displayTag" value={updatedUser.displayTag || ''} onChange={handleInputChange} /></label>
            <label>Gender: 
              <select name="gender" value={updatedUser.gender || ''} onChange={handleInputChange}>
                <option value="">Select Gender</option>
                <option value="male">Male</option>
                <option value="female">Female</option>
                <option value="other">Other</option>
              </select>
            </label>
            <label>Location (City): <input type="text" name="city" value={updatedUser.location?.city || ''} onChange={(e) => setUpdatedUser(prev => ({...prev, location: {...(prev.location || {}), city: e.target.value}}))} /></label>
            <label>Location (State): <input type="text" name="state" value={updatedUser.location?.state || ''} onChange={(e) => setUpdatedUser(prev => ({...prev, location: {...(prev.location || {}), state: e.target.value}}))} /></label>
            <label>Age: <input type="number" name="age" value={updatedUser.age || ''} onChange={handleInputChange} /></label>
            <label>Car Interests (comma separated):
              <input type="text" name="carInterests" value={(updatedUser.carInterests || []).join(', ')}
                onChange={(e) => {
                  const interests = e.target.value.split(',').map(s => s.trim()).filter(Boolean);
                  setUpdatedUser(prev => ({ ...prev, carInterests: interests }));
                }}/>
            </label>
            <div className="settings-actions">
              <button onClick={handleSave} disabled={saving}>{saving ? "Saving..." : "Save Changes"}</button>
              <button onClick={() => { setEditing(false); setUpdatedUser(currentUser); }} disabled={saving}>Cancel</button>
            </div>
          </div>
        ) : (
          <div className="settings-view">
            <p><strong>Name:</strong> {currentUser.name}</p>
            <p><strong>Email:</strong> {currentUser.email || '—'}{' '}
              {currentUser.email && (
                currentUser.emailVerified
                  ? <span className="email-verified-badge">✓ verified</span>
                  : <button className="email-verify-link" onClick={handleResendVerification}>unverified — resend link</button>
              )}
            </p>
            {currentUser.pendingEmail && (
              <p><strong>Pending Email:</strong> {currentUser.pendingEmail}{' '}
                <button className="email-verify-link" onClick={handleResendVerification}>resend link</button>{' '}
                <button className="email-verify-link" onClick={handleCancelEmailChange}>cancel</button>
                <span className="settings-hint"> — awaiting verification at the new address</span>
              </p>
            )}
            <p><strong>Display Tag:</strong> {currentUser.displayTag}</p>
            <p><strong>Gender:</strong> {currentUser.gender}</p>
            <p><strong>Location:</strong> {currentUser.location?.city}, {currentUser.location?.state}</p>
            <p><strong>Text Size:</strong> {currentUser.preferences?.display?.textSize || 'normal'}</p>
            <button className="btn btn-primary" onClick={() => setEditing(true)}>Edit Settings</button>
          </div>
        )}
        </div>
        </div>
      </Section>
      )}

      {activeTab==='settings' && (
      <Section>
        <h2>Preferences</h2>
        <div className="settings-sections">
          <div className="settings-section-card">
            <div className="settings-section-title">Display & Accessibility</div>
            <div className="settings-form">
              <label>Site design:
                <select value={prefs.display?.design || 'classic'} onChange={e=> {
                  const d = e.target.value;
                  persistPrefs({ ...prefs, display: { ...(prefs.display||{}), design: d } });
                  setDesign(d);
                }}>
                  <option value="editorial">Editorial (paper)</option>
                  <option value="midnight">Midnight (dark editorial)</option>
                  <option value="classic">Classic (original)</option>
                </select>
              </label>
              <p className="settings-hint">Editorial is the cream paper look; Midnight is the same design on a dark palette; Classic is this original look. Saved to your account.</p>
              <label>Text Size:
                <select value={prefs.display?.textSize || 'normal'} onChange={e=> persistPrefs({ ...prefs, display: { ...(prefs.display||{}), textSize: e.target.value } })}>
                  <option value="normal">Normal</option>
                  <option value="large">Large</option>
                </select>
              </label>
            </div>
          </div>
          <div className="settings-section-card">
            <div className="settings-section-title">Email Notifications</div>
            <div className="settings-form">
              <label>
                <input type="checkbox" checked={prefs.notifications?.email?.messages !== false} onChange={e=> persistPrefs({ ...prefs, notifications: { ...(prefs.notifications||{}), email: { ...(prefs.notifications?.email||{}), messages: e.target.checked } } })} />
                New direct messages
              </label>
              <label>
                <input type="checkbox" checked={prefs.notifications?.email?.forumReplies !== false} onChange={e=> persistPrefs({ ...prefs, notifications: { ...(prefs.notifications||{}), email: { ...(prefs.notifications?.email||{}), forumReplies: e.target.checked } } })} />
                Replies to your forum threads
              </label>
              <label>
                <input type="checkbox" checked={prefs.notifications?.email?.eventRsvps !== false} onChange={e=> persistPrefs({ ...prefs, notifications: { ...(prefs.notifications||{}), email: { ...(prefs.notifications?.email||{}), eventRsvps: e.target.checked } } })} />
                RSVPs to your events
              </label>
              {!currentUser?.email && <p className="settings-hint">Add an email address in your profile to receive these.</p>}
            </div>
          </div>
          <div className="settings-section-card">
            <div className="settings-section-title">Privacy</div>
            <div className="settings-form">
              <label>
                <input type="checkbox" checked={prefs.privacy?.showProfile !== false} onChange={e=> persistPrefs({ ...prefs, privacy: { ...(prefs.privacy||{}), showProfile: e.target.checked } })} />
                Public profile — members and visitors can view your profile page
              </label>
              <label>
                <input type="checkbox" checked={prefs.privacy?.searchable !== false} onChange={e=> persistPrefs({ ...prefs, privacy: { ...(prefs.privacy||{}), searchable: e.target.checked } })} />
                Visible to signed-out visitors (members can always view you)
              </label>
              <label>
                <input type="checkbox" checked={prefs.privacy?.showEmail === true} onChange={e=> persistPrefs({ ...prefs, privacy: { ...(prefs.privacy||{}), showEmail: e.target.checked } })} />
                Show email on public profile
              </label>
            </div>
          </div>
          <div className="settings-section-card">
            <div className="settings-section-title">Connections</div>
            <div className="settings-form">
              <label>Instagram: <input value={prefs.connections?.instagram || ''} onChange={e=> setPrefs(p=> ({...p, connections:{...(p.connections||{}), instagram:e.target.value}}))} onBlur={()=> persistPrefs({ ...prefs, connections: { ...(prefs.connections||{}), instagram: prefs.connections?.instagram || '' } })}/></label>
              <label>Twitter: <input value={prefs.connections?.twitter || ''} onChange={e=> setPrefs(p=> ({...p, connections:{...(p.connections||{}), twitter:e.target.value}}))} onBlur={()=> persistPrefs({ ...prefs, connections: { ...(prefs.connections||{}), twitter: prefs.connections?.twitter || '' } })}/></label>
              <label>Website: <input value={prefs.connections?.website || ''} onChange={e=> setPrefs(p=> ({...p, connections:{...(p.connections||{}), website:e.target.value}}))} onBlur={()=> persistPrefs({ ...prefs, connections: { ...(prefs.connections||{}), website: prefs.connections?.website || '' } })}/></label>
            </div>
          </div>
          <div className="settings-section-card">
            <div className="settings-section-title">Safety</div>
            <div className="settings-form">
              <div className="settings-hint">Blocked members cannot message or follow you, and their activity no longer notifies you.</div>
              {myBlocks.length === 0 ? <p className="settings-hint">No blocked members.</p> : (
                <ul className="safety-list">
                  {myBlocks.map(b => (
                    <li key={b.userId}>
                      <span>{b.username}</span>
                      <button className="btn btn-small" onClick={async () => { try { await api.unblockUser(token, b.userId); setMyBlocks(list => list.filter(x => x.userId !== b.userId)); } catch (e) { toast.error('Unblock failed'); } }}>Unblock</button>
                    </li>
                  ))}
                </ul>
              )}
              {myReports.length > 0 && (
                <>
                  <div className="settings-hint">Your filed reports:</div>
                  <ul className="safety-list">
                    {myReports.map(r => (
                      <li key={r.caseId}><span>{r.caseId} — {r.targetType} · {r.reason}</span><span className={`safety-status safety-status-${r.status}`}>{r.status}</span></li>
                    ))}
                  </ul>
                </>
              )}
            </div>
          </div>
        </div>
      </Section>
      )}

      {activeTab==='settings' && (
      <Section>
        <h2>Security</h2>
        <div className="settings-sections">
          <div className="settings-section-card">
            <div className="settings-section-title">Change Password</div>
            <form className="settings-form" onSubmit={handlePasswordChange}>
              <label>Current Password: <input type="password" value={passwordForm.current} onChange={e => setPasswordForm(p => ({ ...p, current: e.target.value }))} required /></label>
              <label>New Password: <input type="password" value={passwordForm.new} onChange={e => setPasswordForm(p => ({ ...p, new: e.target.value }))} required /></label>
              <label>Confirm New Password: <input type="password" value={passwordForm.confirm} onChange={e => setPasswordForm(p => ({ ...p, confirm: e.target.value }))} required /></label>
              <div className="settings-actions">
                <button type="submit" className="btn btn-primary">Change Password</button>
              </div>
            </form>
          </div>
        </div>
      </Section>
      )}

      {activeTab==='settings' && (
      <Section>
        <h2>Your Data</h2>
        <div className="danger-zone-card">
          <div className="settings-section-title">Export Data</div>
          <p>Download everything we store about your account — profile, threads, posts, messages, listings and notifications — as JSON.</p>
          <button className="btn" onClick={async () => {
            try {
              const blob = await api.exportMyData(token);
              const url = URL.createObjectURL(blob);
              const a = document.createElement('a');
              a.href = url; a.download = `carmatch-export-${currentUser.username || 'me'}.json`;
              a.click(); URL.revokeObjectURL(url);
              toast.success('Export downloaded.');
            } catch (e) { toast.error(e.message || 'Export failed'); }
          }}>Download My Data</button>
        </div>
        <h2>Danger Zone</h2>
        <div className="danger-zone-card">
          <div className="settings-section-title">Delete Account</div>
          <p>Delete your account and all associated data. This action cannot be undone.</p>
          {!showDeleteConfirm ? (
            <button className="btn btn-danger" onClick={() => { setShowDeleteConfirm(true); setDeleteConfirmText(''); }}>Delete Account</button>
          ) : (
            <div className="delete-confirm-dialog">
              <p>This will permanently delete your account and all data. Type DELETE to confirm:</p>
              <input type="text" value={deleteConfirmText} onChange={e => setDeleteConfirmText(e.target.value)} placeholder="Type DELETE" autoFocus />
              <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
                <button className="btn btn-danger" onClick={handleDeleteAccount} disabled={deleteConfirmText !== 'DELETE'}>Delete</button>
                <button className="btn" onClick={() => { setShowDeleteConfirm(false); setDeleteConfirmText(''); }}>Cancel</button>
              </div>
            </div>
          )}
        </div>
      </Section>
      )}

      {activeTab==='messages' && (
      <Section>
        <h2>My Messages</h2>
        <div className="message-tabs">
          {messageTabsList.map(tabName => (
            <button 
              key={tabName}
              onClick={() => setActiveMessageTab(tabName)} 
              className={activeMessageTab === tabName ? 'active' : ''}
            >
              {tabLabel(tabName)}
            </button>
          ))}
        </div>

        {activeMessageTab !== 'system' && activeMessageTab !== 'unread' && activeMessageTab !== 'locked' && (
          isEffectivelyPremium ? (
            <div className="message-filters">
              <select name="gender" value={messageFilters.gender} onChange={handleFilterChange}>
                <option value="">Filter by Sender's Gender</option>
                <option value="male">Male</option>
                <option value="female">Female</option>
                <option value="other">Other</option>
              </select>
              <input type="number" name="radius" placeholder="Radius (miles)" value={messageFilters.radius} onChange={handleFilterChange}/>
              <select name="sortBy" value={messageFilters.sortBy} onChange={handleFilterChange}>
                  <option value="timestamp">Sort by Date</option>
                  <option value="proximity">Sort by Proximity</option>
              </select>
              <button onClick={applyMessageFilters}>Apply Filters</button>
            </div>
          ) : (
            <div className="message-filters filter-locked">
              <span className="filter-lock-icon"><Icon name="lock" size={13} /> Premium filters locked — upgrade to filter by gender, radius & proximity</span>
            </div>
          )
        )}

        <div className="message-list">
          {loadingMessages && <p>Loading messages...</p>}
          {messageError && <p className="error-text">{messageError}</p>}
          {!loadingMessages && !messageError && messages.length === 0 && <p>No messages here.</p>}
          {!loadingMessages && !messageError && messages.map(msg => {
            const isUnread = !msg.read && msg.recipientId === currentUser.id && !msg.systemMessage;
            return (
            <div key={msg.id} className={`message-item ${msg.senderId === currentUser.id ? 'sent-by-me' : 'received-by-me'} ${msg.isLocked ? 'locked-message' : ''} ${msg.systemMessage ? 'system-message-item' : ''} ${isUnread ? 'message-unread' : 'message-read'}`}>
              <p>
                {isUnread && <span className="unread-dot" aria-label="Unread"></span>}
                <strong className={isUnread ? 'unread-sender' : ''}>
                  {msg.senderId === currentUser.id ? `To: ${msg.recipientUsername}` : `From: ${msg.senderUsername}`}
                </strong> 
                {msg.senderEffectivePremiumStatus && msg.senderId !== currentUser.id && !msg.systemMessage && <span className="premium-sender-badge"><Icon name="star" size={12} /> Premium</span>}
              </p>
              <p className="message-text">{msg.text}</p>
              <small>{new Date(msg.timestamp).toLocaleString()} {!msg.systemMessage && (msg.read ? '- Read' : '- Unread')}</small>
              {msg.isLocked && <span className="locked-indicator">(Upgrade to read full message or reply)</span>}
              {!msg.systemMessage && (
                <div className="message-actions">
                  {msg.recipientId === currentUser.id && ( // Can only reply to received messages
                    <button onClick={() => handleReply(msg)} className={`reply-button btn-small ${msg.isLocked ? 'btn-warning' : ''}`}>
                      {msg.isLocked ? 'Unlock to Reply' : 'Reply'}
                    </button>
                  )}
                  {msg.recipientId === currentUser.id && ( // Only allow marking received messages
                    <button onClick={() => toggleMessageReadStatus(msg.id, msg.read)} className="mark-read-button btn-small">
                      {msg.read ? 'Mark Unread' : 'Mark Read'}
                    </button>
                  )}
                  <button onClick={() => handleDeleteMessage(msg.id || msg._id)} className="btn-small btn-danger message-delete-btn" title="Delete message" aria-label="Delete message"><Icon name="trash" size={13} /></button>
                </div>
              )}
            </div>
            );
          })}
        </div>
        
        <Spacing top="md" />
        <h3>Send New Message</h3>
        <form onSubmit={handleSendMessage} className="send-message-form">
          <input type="text" placeholder="Recipient Username" value={recipientUsername} onChange={(e) => setRecipientUsername(e.target.value)} required />
          <textarea id="newMessageTextarea" placeholder="Your message..." value={newMessageText} onChange={(e) => setNewMessageText(e.target.value)} required />
          <button type="submit" disabled={loadingMessages}>{loadingMessages ? "Sending..." : "Send Message"}</button>
        </form>
      </Section>
      )}
    </div>
  );
};

export default Profile;
