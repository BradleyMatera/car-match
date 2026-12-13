// Auth + user routes — extracted from server.js. Register/login, profile
// self-service, premium/dev-override/admin-role, password change. Dual-mode.
const express = require('express');
const jwt = require('jsonwebtoken');
const bcrypt = require('bcrypt');
const crypto = require('crypto');
const mongoose = require('mongoose');
const { logger, securityEvent } = require('../logger');
const { geocodeLocation } = require('../utils');
const escapeRegExp = require('../utils/escapeRegExp');
const { sendEmail, passwordResetEmail, verifyEmailEmail, securityEmail } = require('../utils/mailer');
const { defaultPreferences, mergeWithDefaults, sanitizePreferencesPatch, applyPatch } = require('../utils/preferences');

const JWT_SECRET = process.env.JWT_SECRET;
const TOKEN_VERSION = process.env.TOKEN_VERSION || '1';
const saltRounds = 10;

const SENSITIVE_USER_KEYS = ['password'];

const sanitizeUser = (user) => {
  if (!user || typeof user !== 'object') return user;
  const cleaned = { ...user };
  for (const key of SENSITIVE_USER_KEYS) delete cleaned[key];
  return cleaned;
};

module.exports = function createUserRoutes({
  authenticateToken, requireWritableStore, authLimiterMiddleware,
  getUserModel, users, getEventModel, getForumThreadModel, getForumPostModel, getMarketplaceModel,
  getPasswordResetTokenModel, getEmailVerificationTokenModel,
  getMessageModel, getNotificationModel, getBusinessModel, getReviewModel,
  sessionStore,
}) {
  const router = express.Router();

  const REGISTRATION_RULES = {
    username: { min: 3, max: 254 },
    password: { min: 8, max: 128 },
    name: { max: 100 },
    displayTag: { pattern: /^[a-zA-Z0-9_]{3,15}$/ },
    email: { pattern: /^[^\s@]+@[^\s@]+\.[^\s@]+$/ },
    state: { pattern: /^[A-Z]{2}$/ },
    gender: { allowed: ['male', 'female', 'other', 'prefer_not_to_say'] },
  };

  const validateRegistration = ({ username, password, name, displayTag, gender, city, state, email }) => {
    if (!username || !password || !name || !displayTag || !gender || !city || !state) {
      return 'Username, password, name, displayTag, gender, city, and state are required';
    }
    const u = String(username);
    if (u.length < REGISTRATION_RULES.username.min || u.length > REGISTRATION_RULES.username.max) {
      return 'Username must be between 3 and 254 characters';
    }
    if (u.includes('@') && !REGISTRATION_RULES.email.pattern.test(u)) {
      return 'Invalid email address';
    }
    const pw = String(password);
    if (pw.length < REGISTRATION_RULES.password.min || pw.length > REGISTRATION_RULES.password.max) {
      return 'Password must be between 8 and 128 characters';
    }
    if (String(name).length > REGISTRATION_RULES.name.max) return 'Name is too long';
    if (!REGISTRATION_RULES.displayTag.pattern.test(String(displayTag))) {
      return 'Display tag must be 3-15 characters: letters, numbers, and underscores only';
    }
    if (!REGISTRATION_RULES.gender.allowed.includes(String(gender))) return 'Invalid gender option';
    if (!REGISTRATION_RULES.state.pattern.test(String(state).toUpperCase())) return 'State must be a 2-letter abbreviation';
    if (email && !REGISTRATION_RULES.email.pattern.test(String(email))) return 'Invalid email address';
    return null;
  };

  // User registration endpoint
  router.post('/register', authLimiterMiddleware, requireWritableStore, async (req, res) => {
    try {
      const { 
        username, 
        password, 
        name, 
        displayTag, 
        gender, 
        city, 
        state,
        email: rawEmail,
        bio,
        carInterests,
        profileImage,
      } = req.body;

      const validationError = validateRegistration({ username, password, name, displayTag, gender, city, state, email: rawEmail });
      if (validationError) {
        return res.status(400).json({ message: validationError });
      }

      // Mongo is authoritative when connected — the in-memory array is a
      // read-through cache and can hold stale copies of deleted users.
      let existingUser = null;
      if (mongoose.connection.readyState === 1 && getUserModel()) {
        const email = rawEmail || (username.includes('@') ? username : undefined);
        existingUser = await getUserModel().findOne({ $or: [ { username }, ...(email?[{ email }]:[]) ] }).lean();
      } else {
        existingUser = users.find(user => user.username === username || (rawEmail && user.email === rawEmail));
      }
      if (existingUser) {
        return res.status(409).json({ message: 'Username already exists' });
      }

      const hashedPassword = await bcrypt.hash(password, saltRounds);
      const nextInMemoryId = users.length + 1;
      const baseUser = {
        username,
        password: hashedPassword,
        name,
        displayTag,
        gender,
        location: {
          city,
          state,
          geoCoordinates: await geocodeLocation(city, state) || { lat: 0, lon: 0 },
        },
        interests: Array.isArray(carInterests) ? carInterests : [],
        biography: bio || "",
        profileImage: profileImage || "",
        lastLoginTimestamp: null,
        premiumStatus: false,
        developerOverride: false,
        role: 'user',
        activityMetadata: { messageCountToday: 0, lastMessageDate: null },
        tierSpecificHistory: {},
        createdAt: new Date().toISOString(),
      };

      let persistentId = String(nextInMemoryId);
      if (mongoose.connection.readyState === 1 && getUserModel()) {
        const created = await getUserModel().create({
          mockId: String(nextInMemoryId),
          username: baseUser.username,
          email: rawEmail || (username.includes('@') ? username : undefined),
          password: baseUser.password,
          name: baseUser.name,
          displayTag: baseUser.displayTag,
          gender: baseUser.gender,
          location: baseUser.location,
          premiumStatus: baseUser.premiumStatus,
          developerOverride: baseUser.developerOverride,
          role: baseUser.role,
          activityMetadata: baseUser.activityMetadata,
          biography: baseUser.biography,
          profileImage: baseUser.profileImage,
          carInterests: baseUser.interests,
          cars: [],
          lastLoginTimestamp: null,
          preferences: defaultPreferences(),
        });
        persistentId = created._id.toString();

        // Welcome + email verification (durable outbox — survives request end)
        const realEmail = created.email && !created.email.endsWith('@example.com') ? created.email : null;
        if (realEmail && getEmailVerificationTokenModel?.()) {
          try {
            const token = crypto.randomBytes(32).toString('hex');
            await getEmailVerificationTokenModel().create({
              userId: created._id,
              email: realEmail,
              tokenHash: crypto.createHash('sha256').update(token).digest('hex'),
              expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
            });
            const { subject, text, html } = verifyEmailEmail({ link: `/verify-email?token=${token}`, name: baseUser.name });
            await sendEmail({ to: realEmail, subject, text, html, kind: 'lifecycle' });
          } catch (e) {
            logger.warn('verification email enqueue failed', { error: e.message, requestId: req.requestId });
          }
        }
      }

      const newUser = {
        id: persistentId,
        ...baseUser,
      };
      if (mongoose.connection.readyState === 1 && getUserModel() && mongoose.Types.ObjectId.isValid(persistentId)) {
        newUser._id = new mongoose.Types.ObjectId(persistentId);
      }
      users.push(newUser);

      logger.info('User registered', { requestId: req.requestId, userId: newUser.id, username: newUser.username });
      res.status(201).json({ message: 'User registered successfully', userId: newUser.id });
    } catch (error) {
      logger.error('Registration error', { error, requestId: req.requestId, body: { username: req.body?.username } });
      res.status(500).json({ message: 'Error registering user' });
    }
  });

  // User login endpoint
  router.post('/login', authLimiterMiddleware, async (req, res) => {
    try {
      const { username, password } = req.body;

      if (!username || !password) {
        return res.status(400).json({ message: 'Username and password are required' });
      }

      const loginId = String(username || '').trim();
      let authenticatedUser = null;

      if (mongoose.connection.readyState === 1 && getUserModel()) {
        const query = loginId.includes('@') ? { email: loginId } : { username: loginId };
        const dbUser = await getUserModel().findOne(query).lean();
        if (dbUser) {
          if (dbUser.suspended) {
            securityEvent('Login blocked (suspended account)', { username: loginId, requestId: req.requestId, ip: req.ip });
            return res.status(403).json({ message: 'Account suspended.' });
          }
          const ok = await bcrypt.compare(password, dbUser.password);
          if (!ok) {
            securityEvent('Login failed (password mismatch)', { username: loginId, requestId: req.requestId, ip: req.ip });
            return res.status(401).json({ message: 'Invalid username or password' });
          }
          authenticatedUser = {
            id: dbUser._id.toString(),
            username: dbUser.username,
            name: dbUser.name || dbUser.username,
            displayTag: dbUser.displayTag || dbUser.username,
            gender: dbUser.gender,
            location: dbUser.location || {},
            interests: dbUser.carInterests || [],
            biography: dbUser.biography || '',
            profileImage: dbUser.profileImage || '',
            cars: dbUser.cars || [],
            preferences: dbUser.preferences || {},
            email: dbUser.email || '',
            lastLoginTimestamp: new Date().toISOString(),
            premiumStatus: !!dbUser.premiumStatus,
            developerOverride: !!dbUser.developerOverride,
            role: dbUser.role || 'user',
            activityMetadata: dbUser.activityMetadata || { messageCountToday: 0, lastMessageDate: null },
            tierSpecificHistory: dbUser.tierSpecificHistory || {},
            createdAt: (dbUser.createdAt instanceof Date ? dbUser.createdAt : new Date()).toISOString(),
          };

          // Persist lastLoginTimestamp to MongoDB
          try {
            await getUserModel().updateOne({ _id: dbUser._id }, { $set: { lastLoginTimestamp: authenticatedUser.lastLoginTimestamp } });
          } catch (loginMetaErr) {
            logger.error('Failed to persist lastLoginTimestamp on DB login', { error: loginMetaErr, requestId: req.requestId });
          }

          const idx = users.findIndex(u => u.username === dbUser.username);
          const cachePayload = {
            id: authenticatedUser.id,
            username: authenticatedUser.username,
            password: dbUser.password,
            name: authenticatedUser.name,
            displayTag: authenticatedUser.displayTag,
            gender: authenticatedUser.gender,
            location: authenticatedUser.location,
            interests: authenticatedUser.interests,
            biography: authenticatedUser.biography,
            profileImage: authenticatedUser.profileImage,
            cars: authenticatedUser.cars,
            preferences: authenticatedUser.preferences,
            email: authenticatedUser.email,
            lastLoginTimestamp: authenticatedUser.lastLoginTimestamp,
            premiumStatus: authenticatedUser.premiumStatus,
            developerOverride: authenticatedUser.developerOverride,
            role: authenticatedUser.role,
            activityMetadata: authenticatedUser.activityMetadata,
            tierSpecificHistory: authenticatedUser.tierSpecificHistory,
            createdAt: authenticatedUser.createdAt,
          };
          if (idx > -1) {
            users[idx] = cachePayload;
          } else {
            users.push(cachePayload);
          }
        }
      }

      if (!authenticatedUser && mongoose.connection.readyState === 1 && getUserModel()) {
        // DB connected but no such user — do NOT fall back to the memory cache;
        // it can hold stale copies of deleted accounts and would resurrect them.
        securityEvent('Login failed (user not found)', { username: loginId, requestId: req.requestId, ip: req.ip });
        return res.status(401).json({ message: 'Invalid username or password' });
      }
      if (!authenticatedUser) {
        const cachedUser = users.find(u => u.username === loginId || u.email === loginId);
        if (!cachedUser) {
          securityEvent('Login failed (user not found)', { username: loginId, requestId: req.requestId, ip: req.ip });
          return res.status(401).json({ message: 'Invalid username or password' });
        }
        if (cachedUser.suspended) {
          securityEvent('Login blocked (suspended account)', { username: loginId, requestId: req.requestId, ip: req.ip });
          return res.status(403).json({ message: 'Account suspended.' });
        }
        const isMatch = await bcrypt.compare(password, cachedUser.password);
        if (!isMatch) {
          securityEvent('Login failed (password mismatch)', { username: cachedUser.username, requestId: req.requestId, ip: req.ip });
          return res.status(401).json({ message: 'Invalid username or password' });
        }
        const canonicalId = mongoose.Types.ObjectId.isValid(cachedUser.id) ? cachedUser.id : String(cachedUser.id);
        cachedUser.id = canonicalId;
        cachedUser.lastLoginTimestamp = new Date().toISOString();
        // Persist lastLoginTimestamp to MongoDB so it survives restarts
        if (mongoose.connection.readyState === 1 && getUserModel()) {
          try {
            await getUserModel().updateOne({ _id: canonicalId }, { $set: { lastLoginTimestamp: cachedUser.lastLoginTimestamp } });
          } catch (loginMetaErr) {
            logger.error('Failed to persist lastLoginTimestamp', { error: loginMetaErr, requestId: req.requestId });
          }
        }
        authenticatedUser = {
          id: canonicalId,
          username: cachedUser.username,
          name: cachedUser.name,
          displayTag: cachedUser.displayTag,
          gender: cachedUser.gender,
          location: cachedUser.location,
          interests: cachedUser.interests,
          biography: cachedUser.biography,
          profileImage: cachedUser.profileImage,
          cars: cachedUser.cars || [],
          preferences: cachedUser.preferences || {},
          email: cachedUser.email || '',
          lastLoginTimestamp: cachedUser.lastLoginTimestamp,
          premiumStatus: cachedUser.premiumStatus,
          developerOverride: cachedUser.developerOverride,
          role: cachedUser.role || 'user',
          activityMetadata: cachedUser.activityMetadata || { messageCountToday: 0, lastMessageDate: null },
          tierSpecificHistory: cachedUser.tierSpecificHistory || {},
          createdAt: cachedUser.createdAt || new Date().toISOString(),
        };
      }

      // Session record → JWT sid claim. Session failure never blocks login.
      let sid = null;
      if (sessionStore) {
        try {
          const s = await sessionStore.create({
            userId: authenticatedUser.id,
            ip: req.ip,
            userAgent: req.headers['user-agent'],
          });
          sid = s.id;
        } catch (e) {
          logger.warn('Session create failed on login', { error: e.message, requestId: req.requestId });
        }
      }

      const tokenPayload = {
        userId: String(authenticatedUser.id),
        username: authenticatedUser.username,
        premiumStatus: authenticatedUser.premiumStatus,
        developerOverride: authenticatedUser.developerOverride,
        role: authenticatedUser.role || 'user'
      };
      tokenPayload.tokenVersion = TOKEN_VERSION;
      if (sid) tokenPayload.sid = sid;
      const token = jwt.sign(tokenPayload, JWT_SECRET || 'dev-insecure-secret', { expiresIn: '1h' });

      // New-sign-in alert — controlled by security.loginAlerts (default on),
      // real deliverable addresses only. Best-effort, never blocks login.
      try {
        const prefs = mergeWithDefaults(authenticatedUser.preferences);
        const em = authenticatedUser.email;
        if (prefs.security.loginAlerts && em && !em.endsWith('@example.com')) {
          const when = new Date().toUTCString();
          const tpl = securityEmail({
            text: `New sign-in to your CarMatch account (${authenticatedUser.username}) at ${when} from ${sessionStore ? sessionStore.sessionLabel(req.headers['user-agent']) : 'an unknown device'}. If this wasn't you, change your password immediately.`,
            link: '/forgot-password',
          });
          sendEmail({ to: em, ...tpl, kind: 'security' }).catch(() => {});
        }
      } catch (_) { /* login alert is best-effort */ }

      securityEvent('Login success', { userId: tokenPayload.userId, username: authenticatedUser.username, requestId: req.requestId, ip: req.ip });
      res.json({ 
        token, 
        userId: tokenPayload.userId, 
        username: authenticatedUser.username,
        name: authenticatedUser.name,
        displayTag: authenticatedUser.displayTag,
        premiumStatus: authenticatedUser.premiumStatus,
        developerOverride: authenticatedUser.developerOverride,
        role: authenticatedUser.role || 'user'
      });
    } catch (error) {
      logger.error('Login error', { error, requestId: req.requestId, username: req.body?.username });
      res.status(500).json({ message: 'Error logging in' });
    }
  });

  // Password recovery — deliberately identical responses (no account enumeration).
  const FORGOT_OK = { message: 'If that account has a deliverable email, a reset link is on its way.' };

  router.post('/auth/forgot-password', authLimiterMiddleware, async (req, res) => {
    try {
      const identifier = String(req.body?.identifier || '').trim();
      if (!identifier || mongoose.connection.readyState !== 1 || !getUserModel() || !getPasswordResetTokenModel?.()) {
        return res.json(FORGOT_OK);
      }
      const query = identifier.includes('@')
        ? { $or: [{ email: identifier }, { pendingEmail: identifier }] }
        : { username: identifier };
      const dbUser = await getUserModel().findOne(query).lean();
      if (!dbUser || !dbUser.email || dbUser.email.endsWith('@example.com')) return res.json(FORGOT_OK);

      // Recovery mail only goes to a mailbox whose owner proved control.
      // Legacy/unverified accounts get assisted recovery instead: a
      // verification link to the address on file — verify, then request
      // the reset again. A typo'd stranger can never redirect recovery.
      if (!dbUser.emailVerified) {
        if (getEmailVerificationTokenModel?.()) {
          const vtoken = crypto.randomBytes(32).toString('hex');
          const vtarget = dbUser.pendingEmail || dbUser.email;
          await getEmailVerificationTokenModel().deleteMany({ userId: dbUser._id });
          await getEmailVerificationTokenModel().create({
            userId: dbUser._id, email: vtarget.toLowerCase(),
            tokenHash: crypto.createHash('sha256').update(vtoken).digest('hex'),
            expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
          });
          const tpl = verifyEmailEmail({ link: `/verify-email?token=${vtoken}`, name: dbUser.name });
          await sendEmail({ to: vtarget, ...tpl, kind: 'lifecycle' });
        }
        securityEvent('Password reset deferred — unverified email', { requestId: req.requestId, userId: dbUser._id.toString(), ip: req.ip });
        return res.json(FORGOT_OK);
      }

      const token = crypto.randomBytes(32).toString('hex');
      const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
      await getPasswordResetTokenModel().deleteMany({ userId: dbUser._id });
      await getPasswordResetTokenModel().create({
        userId: dbUser._id, tokenHash, expiresAt: new Date(Date.now() + 60 * 60 * 1000),
      });
      const { subject, text, html } = passwordResetEmail({ link: `/reset-password?token=${token}` });
      await sendEmail({ to: dbUser.email, subject, text, html, kind: 'security' });
      securityEvent('Password reset requested', { requestId: req.requestId, userId: dbUser._id.toString(), ip: req.ip });
      res.json(FORGOT_OK);
    } catch (error) {
      logger.error('Forgot-password error', { error: error.message, requestId: req.requestId });
      res.json(FORGOT_OK);
    }
  });

  router.post('/auth/reset-password', authLimiterMiddleware, async (req, res) => {
    try {
      const { token, newPassword } = req.body || {};
      const pw = String(newPassword || '');
      if (!token || pw.length < REGISTRATION_RULES.password.min || pw.length > REGISTRATION_RULES.password.max) {
        return res.status(400).json({ message: 'A valid reset token and a password of 8-128 characters are required' });
      }
      if (mongoose.connection.readyState !== 1 || !getUserModel() || !getPasswordResetTokenModel?.()) {
        return res.status(503).json({ message: 'Password reset is unavailable right now' });
      }
      const tokenHash = crypto.createHash('sha256').update(String(token)).digest('hex');
      // Atomic single-use claim — a concurrent replay of the same link gets
      // no document back and fails instead of racing the password update.
      const doc = await getPasswordResetTokenModel().findOneAndUpdate(
        { tokenHash, usedAt: null, expiresAt: { $gt: new Date() } },
        { $set: { usedAt: new Date() } },
        { new: true }
      );
      if (!doc) return res.status(400).json({ message: 'Reset link is invalid or has expired' });

      const hashed = await bcrypt.hash(pw, saltRounds);
      await getUserModel().updateOne(
        { _id: doc.userId },
        { $set: { password: hashed, passwordChangedAt: new Date() } }
      );
      await getPasswordResetTokenModel().deleteMany({ userId: doc.userId, _id: { $ne: doc._id } });

      // Evict any stale in-memory copy so an old password hash can't linger.
      const idx = users.findIndex(u => String(u.id) === String(doc.userId));
      if (idx > -1) users.splice(idx, 1);

      securityEvent('Password reset completed', { requestId: req.requestId, userId: doc.userId.toString(), ip: req.ip });
      try {
        const target = await getUserModel().findById(doc.userId).lean();
        if (target?.email && !target.email.endsWith('@example.com')) {
          const tpl = securityEmail({ text: 'Your CarMatch password was just reset.', link: '/forgot-password' });
          await sendEmail({ to: target.email, ...tpl, kind: 'security' });
        }
      } catch (_) { /* security email is best-effort */ }
      res.json({ message: 'Password updated. You can now sign in.' });
    } catch (error) {
      logger.error('Reset-password error', { error: error.message, requestId: req.requestId });
      res.status(500).json({ message: 'Error resetting password' });
    }
  });

  // Email verification — token from the welcome email
  router.post('/auth/verify-email', authLimiterMiddleware, async (req, res) => {
    try {
      const token = String(req.body?.token || '');
      if (!token || mongoose.connection.readyState !== 1 || !getUserModel() || !getEmailVerificationTokenModel?.()) {
        return res.status(400).json({ message: 'Verification link is invalid or has expired' });
      }
      const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
      const doc = await getEmailVerificationTokenModel().findOne({ tokenHash, expiresAt: { $gt: new Date() } });
      if (!doc) return res.status(400).json({ message: 'Verification link is invalid or has expired' });
      const addr = String(doc.email || '');
      const addrRx = new RegExp(`^${addr.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i');
      // Promotion paths: (a) token for the current address → mark verified;
      // (b) token for a staged pendingEmail → promote atomically if still
      // staged and still unique.
      const sameCurrent = await getUserModel().updateOne(
        { _id: doc.userId, email: addrRx }, { $set: { emailVerified: true } }
      );
      if (sameCurrent.matchedCount === 0) {
        const clash = await getUserModel().findOne({ _id: { $ne: doc.userId }, $or: [{ email: addrRx }, { pendingEmail: addrRx }] }).lean();
        if (clash) {
          await getEmailVerificationTokenModel().deleteMany({ userId: doc.userId });
          return res.status(409).json({ message: 'That address is already in use by another account' });
        }
        const promoted = await getUserModel().updateOne(
          { _id: doc.userId, pendingEmail: addrRx },
          { $set: { email: addr, emailVerified: true }, $unset: { pendingEmail: '' } }
        );
        if (promoted.matchedCount === 0) {
          return res.status(400).json({ message: 'Verification link is invalid or has expired' });
        }
      }
      await getEmailVerificationTokenModel().deleteMany({ userId: doc.userId });
      securityEvent('Email verified', { requestId: req.requestId, userId: doc.userId.toString() });
      res.json({ message: 'Email verified' });
    } catch (error) {
      logger.error('Verify-email error', { error: error.message, requestId: req.requestId });
      res.status(500).json({ message: 'Error verifying email' });
    }
  });

  // Resend verification for the signed-in user (their current email on file)
  router.post('/users/me/resend-verification', authenticateToken, authLimiterMiddleware, async (req, res) => {
    try {
      if (mongoose.connection.readyState !== 1 || !getUserModel() || !getEmailVerificationTokenModel?.()) {
        return res.status(503).json({ message: 'Email verification is unavailable right now' });
      }
      const dbUser = await getUserModel().findById(req.user.id).lean();
      if (!dbUser) return res.status(404).json({ message: 'User not found' });
      const target = dbUser.pendingEmail || dbUser.email;
      if (!target) return res.status(400).json({ message: 'Add an email address first' });
      if (!dbUser.pendingEmail && dbUser.emailVerified) return res.json({ message: 'Email already verified' });

      const token = crypto.randomBytes(32).toString('hex');
      await getEmailVerificationTokenModel().deleteMany({ userId: dbUser._id });
      await getEmailVerificationTokenModel().create({
        userId: dbUser._id, email: target.toLowerCase(),
        tokenHash: crypto.createHash('sha256').update(token).digest('hex'),
        expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
      });
      const { subject, text, html } = verifyEmailEmail({ link: `/verify-email?token=${token}`, name: dbUser.name });
      await sendEmail({ to: target, subject, text, html, kind: 'lifecycle' });
      res.json({ message: 'Verification email sent' });
    } catch (error) {
      logger.error('Resend-verification error', { error: error.message, requestId: req.requestId });
      res.status(500).json({ message: 'Error sending verification email' });
    }
  });

  router.put('/users/:userId/upgrade-to-premium', authenticateToken, requireWritableStore, async (req, res) => {
    // In a real app, only an admin or a payment success callback would hit this.
    // For simulation, any authenticated user can call this on THEMSELVES if they are an admin, or if it's for dev testing.
    // For simplicity here, we'll allow an admin (or dev override user) to upgrade anyone.
    // Or a user to upgrade themselves.
  
    const targetUserId = String(req.params.userId);
    const actingUser = req.user; // User performing the action

    // Self-upgrade is allowed (premium is a simulated tier — no payments yet).
    // Upgrading OTHER users is admin-only; premium status alone grants nothing.
    const actingIsAdmin = actingUser.role === 'admin' || actingUser.developerOverride;
    if (String(actingUser.id || actingUser.userId) !== targetUserId && !actingIsAdmin) {
        return res.status(403).json({ message: "Forbidden: You can only upgrade yourself." });
    }

    let userToUpgrade = null;
    if (mongoose.connection.readyState === 1 && getUserModel()) {
      const dbTarget = await getUserModel().findById(targetUserId).lean().catch(() => null);
      if (dbTarget) userToUpgrade = { id: dbTarget._id.toString(), username: dbTarget.username, premiumStatus: !!dbTarget.premiumStatus, developerOverride: !!dbTarget.developerOverride };
    } else {
      userToUpgrade = users.find(u => String(u.id) === targetUserId);
    }
    if (!userToUpgrade) {
      return res.status(404).json({ message: 'User to upgrade not found' });
    }

    userToUpgrade.premiumStatus = true;
    const memUser = users.find(u => String(u.id) === targetUserId);
    if (memUser) memUser.premiumStatus = true;
    // Persist premium upgrade to MongoDB when available
    try {
      if (mongoose.connection.readyState === 1 && getUserModel()) {
        await getUserModel().updateOne({ _id: targetUserId }, { $set: { premiumStatus: true } });
      }
    } catch (dbErr) {
      logger.error('Premium upgrade DB persist error', { error: dbErr, requestId: req.requestId, targetUserId });
    }
    securityEvent('User upgraded to premium', {
      requestId: req.requestId,
      targetUserId,
      actingUserId: actingUser.id,
      actingUsername: actingUser.username,
    });
    res.json({ message: `User ${userToUpgrade.username} is now premium. Please re-login to update JWT if needed.`, user: sanitizeUser(userToUpgrade) });
  });

  // Endpoint to toggle developer override for a user
  router.put('/users/:userId/toggle-dev-override', authenticateToken, requireWritableStore, async (req, res) => {
    // Similar authorization logic as above, typically admin-only
    const targetUserId = String(req.params.userId);
    const actingUser = req.user;

    // developerOverride grants admin-equivalent powers across the API, so it may
    // only ever be granted by an existing admin — never self-granted.
    if (!(actingUser.developerOverride || actingUser.role === 'admin')) {
        return res.status(403).json({ message: "Forbidden: Admin or developer access required." });
    }
    // Prevent privilege escalation chains: an admin may not toggle their own
    // override flag (it is either already set, or removing it is meaningless).
    if (String(actingUser.id || actingUser.userId) === targetUserId) {
        return res.status(400).json({ message: "Cannot modify your own developer override." });
    }

    let userToToggle = null;
    if (mongoose.connection.readyState === 1 && getUserModel()) {
      const dbTarget = await getUserModel().findById(targetUserId).lean().catch(() => null);
      if (dbTarget) userToToggle = { id: dbTarget._id.toString(), username: dbTarget.username, premiumStatus: !!dbTarget.premiumStatus, developerOverride: !!dbTarget.developerOverride };
    } else {
      userToToggle = users.find(u => String(u.id) === targetUserId);
    }
    if (!userToToggle) {
      return res.status(404).json({ message: 'User to toggle not found' });
    }

    userToToggle.developerOverride = !userToToggle.developerOverride;
    const newValue = userToToggle.developerOverride;
    const memToggle = users.find(u => String(u.id) === targetUserId);
    if (memToggle) memToggle.developerOverride = newValue;
    // Persist dev override toggle to MongoDB when available
    try {
      if (mongoose.connection.readyState === 1 && getUserModel()) {
        await getUserModel().updateOne({ _id: targetUserId }, { $set: { developerOverride: newValue } });
      }
    } catch (dbErr) {
      logger.error('Dev override DB persist error', { error: dbErr, requestId: req.requestId, targetUserId });
    }
    securityEvent('Developer override toggled', {
      requestId: req.requestId,
      targetUserId,
      actingUserId: actingUser.id,
      actingUsername: actingUser.username,
      newValue,
    });
    res.json({ message: `User ${userToToggle.username} developer override is now ${newValue}. Please re-login to update JWT.`, user: sanitizeUser(userToToggle) });
  });

  // Assign role (admin/moderator) endpoint
  router.put('/admin/users/:userId/role', authenticateToken, requireWritableStore, async (req, res) => {
    try {
      if (!(req.user.developerOverride || req.user.role === 'admin')) {
        return res.status(403).json({ message: 'Forbidden: Admin or developer access required.' });
      }

      const targetUserId = String(req.params.userId);
      const { role } = req.body || {};
      const allowedRoles = ['user', 'moderator', 'admin'];
      if (!allowedRoles.includes(role)) {
        return res.status(400).json({ message: 'Invalid role specified.' });
      }

      const memIdx = users.findIndex(u => String(u.id) === targetUserId || String(u._id || u.id) === targetUserId);
      if (memIdx > -1) {
        users[memIdx] = { ...users[memIdx], role };
      }

      if (mongoose.connection.readyState === 1 && getUserModel()) {
        await getUserModel().updateOne({ _id: targetUserId }, { $set: { role } });
      }

      securityEvent('User role updated', {
        requestId: req.requestId,
        targetUserId,
        actingUserId: req.user.id,
        actingUsername: req.user.username,
        newRole: role,
      });

      res.json({ ok: true, userId: targetUserId, role });
    } catch (error) {
      logger.error('Assign role error', { error, requestId: req.requestId, targetUserId: req.params.userId });
      res.status(500).json({ message: 'Error assigning role' });
    }
  });


  // Example protected route
  router.get('/protected', authenticateToken, (req, res) => {
    res.json({
      message: 'This is a protected route',
      user: {
        id: req.user.id,
        username: req.user.username,
        premium: req.user.premiumStatus,
        devOverride: req.user.developerOverride,
        role: req.user.role || 'user',
      },
    });
  });

  // Get current user (normalized) with preferences
  router.get('/users/me', authenticateToken, async (req, res) => {
    try {
      let user = req.user;
      if (mongoose.connection.readyState === 1 && getUserModel()) {
        const dbUser = await getUserModel().findOne({ _id: req.user.id }).lean();
        if (dbUser) user = { ...user, ...dbUser, id: dbUser._id.toString() };
      }
      user = { ...user, preferences: mergeWithDefaults(user.preferences) };
      res.json({ user: sanitizeUser(user) });
    } catch (e) {
      res.status(500).json({ message: 'Error fetching user' });
    }
  });

  // Full account data export — everything we store about the member, as JSON.
  // db-mode returns joined collections; memory mode exports the profile only.
  router.get('/users/me/export', authenticateToken, async (req, res) => {
    try {
      const db = mongoose.connection.readyState === 1 && getUserModel();
      const meId = String(req.user.id || req.user.userId);
      const out = { exportedAt: new Date().toISOString(), user: null, threads: [], posts: [], messages: [], listings: [], notifications: [], events: [], rsvps: [], businesses: [], reviews: [] };
      if (db) {
        const oid = mongoose.Types.ObjectId.isValid(meId) ? new mongoose.Types.ObjectId(meId) : null;
        const me = oid ? await getUserModel().findById(oid).lean() : await getUserModel().findOne({ username: req.user.username }).lean();
        out.user = sanitizeUser(me || req.user);
        const uname = out.user.username;
        const [threads, posts, messages, listings, notifications, evts, rsvps, biz, revs] = await Promise.all([
          getForumThreadModel?.() ? getForumThreadModel().find({ authorUsername: uname }).lean() : [],
          getForumPostModel?.() ? getForumPostModel().find({ authorUsername: uname }).lean() : [],
          getMessageModel?.() ? getMessageModel().find({ $or: [{ senderId: meId }, { recipientId: meId }] }).lean() : [],
          getMarketplaceModel?.() ? getMarketplaceModel().find({ sellerUsername: uname }).lean() : [],
          getNotificationModel?.() ? getNotificationModel().find({ userId: meId }).lean() : [],
          getEventModel?.() && oid ? getEventModel().find({ createdByUserId: oid }).lean() : [],
          getEventModel?.() && oid ? getEventModel().find({ rsvps: oid }).select('title name date location').lean() : [],
          getBusinessModel?.() ? getBusinessModel().find({ ownerId: meId }).lean() : [],
          getReviewModel?.() ? getReviewModel().find({ reviewerUsername: uname }).lean() : [],
        ]);
        out.threads = threads; out.posts = posts; out.messages = messages; out.listings = listings; out.notifications = notifications;
        out.events = evts; out.rsvps = rsvps; out.businesses = biz; out.reviews = revs;
      } else {
        out.user = sanitizeUser(users.find(u => String(u.id) === meId) || req.user);
      }
      res.setHeader('Content-Disposition', `attachment; filename="carmatch-export-${out.user.username || 'me'}.json"`);
      res.json(out);
    } catch (e) {
      logger.error('Data export failed', { error: e.message, requestId: req.requestId });
      res.status(500).json({ message: 'Error exporting data' });
    }
  });

  // Canonical preferences read — always merged onto defaults, so clients see
  // the full shape regardless of how old the stored doc is.
  router.get('/users/me/preferences', authenticateToken, async (req, res) => {
    try {
      let stored = (req.user && req.user.preferences) || {};
      if (mongoose.connection.readyState === 1 && getUserModel()) {
        const doc = await getUserModel().findById(req.user.id).select('preferences').lean();
        if (doc) stored = doc.preferences || {};
      }
      res.json({ preferences: mergeWithDefaults(stored) });
    } catch (e) {
      res.status(500).json({ message: 'Error fetching preferences' });
    }
  });

  // Preferences write — body may be {preferences:{...}} or a bare partial.
  // Only known keys with valid values are persisted; everything else is
  // dropped by the sanitizer. Returns the full canonical object.
  router.put('/users/me/preferences', authenticateToken, requireWritableStore, async (req, res) => {
    try {
      const userId = String(req.user.id || req.user.userId);
      const raw = (req.body && typeof req.body === 'object' && req.body.preferences !== undefined)
        ? req.body.preferences : req.body;
      const clean = sanitizePreferencesPatch(raw);
      const memUser = users.find(u => String(u.id) === userId);
      let stored = (memUser && memUser.preferences) || {};
      if (mongoose.connection.readyState === 1 && getUserModel()) {
        const doc = await getUserModel().findById(userId).select('preferences').lean();
        if (doc) stored = doc.preferences || {};
      }
      const merged = applyPatch(mergeWithDefaults(stored), clean);
      if (memUser) memUser.preferences = merged;
      if (mongoose.connection.readyState === 1 && getUserModel()) {
        await getUserModel().updateOne({ _id: userId }, { $set: { preferences: merged } });
      }
      res.json({ ok: true, preferences: merged });
    } catch (e) {
      logger.error('Update preferences error', { error: e, requestId: req.requestId });
      res.status(500).json({ message: 'Error updating preferences' });
    }
  });

  // Session history — active and recently-revoked sign-ins. `current` flags
  // the session backing this request's token.
  router.get('/users/me/sessions', authenticateToken, async (req, res) => {
    try {
      const userId = String(req.user.id || req.user.userId);
      const data = sessionStore
        ? await sessionStore.listForUser({ userId, currentSid: req.user.sessionId })
        : [];
      res.json({ data });
    } catch (e) {
      res.status(500).json({ message: 'Error fetching sessions' });
    }
  });

  router.delete('/users/me/sessions/:sid', authenticateToken, requireWritableStore, async (req, res) => {
    try {
      const userId = String(req.user.id || req.user.userId);
      const ok = sessionStore && await sessionStore.revoke({ userId, sid: req.params.sid, reason: 'user' });
      if (!ok) return res.status(404).json({ message: 'Session not found' });
      securityEvent('Session revoked by user', { requestId: req.requestId, userId, sid: req.params.sid });
      res.json({ ok: true });
    } catch (e) {
      res.status(500).json({ message: 'Error revoking session' });
    }
  });

  // Sign out everywhere else: revokes all other session records and bumps
  // sessionsRevokedAt so legacy sid-less tokens issued before now also die.
  router.post('/users/me/sessions/revoke-others', authenticateToken, requireWritableStore, async (req, res) => {
    try {
      const userId = String(req.user.id || req.user.userId);
      const revoked = sessionStore
        ? await sessionStore.revokeAllExcept({ userId, keepSid: req.user.sessionId })
        : 0;
      const cutoff = new Date();
      const memUser = users.find(u => String(u.id) === userId);
      if (memUser) memUser.sessionsRevokedAt = cutoff;
      if (mongoose.connection.readyState === 1 && getUserModel()) {
        await getUserModel().updateOne({ _id: userId }, { $set: { sessionsRevokedAt: cutoff } });
      }
      securityEvent('Other sessions revoked', { requestId: req.requestId, userId, revoked });
      res.json({ ok: true, revoked });
    } catch (e) {
      res.status(500).json({ message: 'Error revoking sessions' });
    }
  });

  // Member directory — public listing honoring privacy prefs. Same rules as
  // /users/:username/public: showProfile=false hides from everyone but the
  // owner; searchable=false hides from signed-out viewers only.
  router.get('/users/directory', async (req, res) => {
    try {
      let viewerId = '';
      const auth = req.headers.authorization || '';
      if (auth.startsWith('Bearer ')) {
        try {
          const decoded = jwt.verify(auth.slice(7), JWT_SECRET);
          if (decoded && String(decoded.tokenVersion || '1') === TOKEN_VERSION) {
            viewerId = String(decoded.id || decoded.userId || '');
          }
        } catch (_) { /* invalid token = anonymous viewer */ }
      }
      const q = String(req.query.q || '').trim().slice(0, 64);
      const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 60, 1), 100);
      const shape = (u) => ({
        id: String(u._id || u.id || ''),
        username: u.username,
        displayTag: u.displayTag || u.username,
        name: u.name || u.username,
        profileImage: u.profileImage || '',
        biography: u.biography || '',
        location: { city: (u.location && u.location.city) || '', state: (u.location && u.location.state) || '' },
        memberSince: u.createdAt || null,
      });
      let data = [];
      if (mongoose.connection.readyState === 1 && getUserModel()) {
        // The directory lists genuine members only — seed, demo and system
        // accounts are excluded rather than presented as community members.
        const visibility = [{ 'preferences.privacy.showProfile': { $ne: false } }];
        if (viewerId && mongoose.Types.ObjectId.isValid(viewerId)) {
          visibility.push({ _id: new mongoose.Types.ObjectId(viewerId) });
        }
        const filter = { $or: visibility, accountType: { $nin: ['seed', 'system', 'demo'] } };
        if (!viewerId) filter['preferences.privacy.searchable'] = { $ne: false };
        if (q) {
          const rx = new RegExp(escapeRegExp(q), 'i');
          filter.$and = [{ $or: [{ username: rx }, { displayTag: rx }, { name: rx }] }];
        }
        const docs = await getUserModel().find(filter)
          .select('username displayTag name profileImage biography location createdAt')
          .sort({ username: 1 }).limit(limit).lean();
        data = docs.map(shape);
      } else {
        data = users.filter(u => {
          const p = (u.preferences && u.preferences.privacy) || {};
          const uid = String(u.id || u._id || '');
          if (p.showProfile === false && uid !== viewerId) return false;
          if (!viewerId && p.searchable === false) return false;
          if (q) {
            const hay = `${u.username || ''} ${u.displayTag || ''} ${u.name || ''}`.toLowerCase();
            if (!hay.includes(q.toLowerCase())) return false;
          }
          return true;
        }).slice(0, limit).map(shape);
      }
      res.json({ data });
    } catch (e) {
      logger.error('Member directory error', { error: e, requestId: req.requestId });
      res.status(500).json({ message: 'Error fetching members' });
    }
  });

  // Public member profile — honors preferences.privacy:
  // showProfile=false → hidden from everyone except the owner (404, no
  // existence leak). searchable=false → hidden from signed-out visitors,
  // still visible to logged-in members. showEmail gates the email field.
  router.get('/users/:username/public', async (req, res) => {
    try {
      const { username } = req.params;

      // Optional auth — a valid JWT means the viewer is a member
      let viewerId = null;
      const auth = req.headers.authorization;
      if (auth && auth.startsWith('Bearer ')) {
        try {
          const decoded = jwt.verify(auth.slice(7), JWT_SECRET);
          if (decoded && String(decoded.tokenVersion || '1') === TOKEN_VERSION) {
            viewerId = String(decoded.id || decoded.userId || '');
          }
        } catch (_) { /* invalid token = anonymous viewer */ }
      }

      let user = null;
      if (mongoose.connection.readyState === 1 && getUserModel()) {
        user = await getUserModel().findOne({ username }).lean();
      } else {
        user = users.find(u => u.username === username);
      }
      const privacy = mergeWithDefaults(user && user.preferences).privacy;
      const uid = (user && (user._id || user.id) || '').toString();
      const isOwner = viewerId && uid && viewerId === uid;
      const isMember = !!viewerId;

      if (!user) return res.status(404).json({ message: 'Profile not found' });
      if (privacy.showProfile === false && !isOwner) {
        return res.status(404).json({ message: 'Profile not found' });
      }
      if (privacy.searchable === false && !isMember) {
        return res.status(404).json({ message: 'Profile not found' });
      }

      const stats = { threads: 0, posts: 0, events: 0, listings: 0 };
      if (mongoose.connection.readyState === 1) {
        const EventModel = getEventModel && getEventModel();
        const ForumThreadModel = getForumThreadModel && getForumThreadModel();
        const ForumPostModel = getForumPostModel && getForumPostModel();
        const MarketplaceModel = getMarketplaceModel && getMarketplaceModel();
        const [threads, posts, eventsCount, listings] = await Promise.all([
          ForumThreadModel ? ForumThreadModel.countDocuments({ authorUsername: username }) : 0,
          ForumPostModel ? ForumPostModel.countDocuments({ authorUsername: username }) : 0,
          EventModel ? EventModel.countDocuments({ createdByUserId: uid }) : 0,
          MarketplaceModel ? MarketplaceModel.countDocuments({ sellerId: uid }) : 0,
        ]);
        stats.threads = threads; stats.posts = posts; stats.events = eventsCount; stats.listings = listings;
      }

      const loc = user.location || {};
      res.json({
        user: {
          id: uid,
          username: user.username,
          displayTag: user.displayTag,
          name: user.name,
          profileImage: user.profileImage,
          biography: user.biography,
          carInterests: user.carInterests || [],
          // showGarage gates the build record — owner always sees their own.
          cars: (privacy.showGarage === false && !isOwner) ? [] : (user.cars || []),
          location: { city: loc.city, state: loc.state },
          premiumStatus: !!user.premiumStatus,
          accountType: user.accountType || 'member',
          createdAt: user.createdAt,
          connections: (user.preferences && user.preferences.connections) || {},
          email: privacy.showEmail ? user.email : undefined,
          stats,
        },
      });
    } catch (e) {
      res.status(500).json({ message: 'Error fetching profile' });
    }
  });

  // Update user profile/settings
  router.patch('/users/:userId', authenticateToken, requireWritableStore, async (req, res) => {
    try {
      const userId = String(req.params.userId);
      const acting = String(req.user.id || req.user.userId);
      if (acting !== userId && !req.user.developerOverride) return res.status(403).json({ message: 'Forbidden' });

      // Whitelist fields
      const b = req.body || {};
      const set = {};
      const allow = ['name','displayTag','gender','biography','profileImage'];
      allow.forEach(k => { if (b[k] !== undefined) set[k] = b[k]; });
      const existing = (mongoose.connection.readyState === 1 && getUserModel())
        ? await getUserModel().findById(userId).lean() : null;
      if (b.email !== undefined) {
        const em = String(b.email || '').trim().toLowerCase();
        const current = String(existing?.email || '').toLowerCase();
        if (em && em === current) {
          // No-op — re-saving the same address must not invalidate verification.
        } else if (em) {
          if (!REGISTRATION_RULES.email.pattern.test(em)) {
            return res.status(400).json({ message: 'Invalid email address' });
          }
          if (mongoose.connection.readyState === 1 && getUserModel()) {
            const clash = await getUserModel().findOne({
              _id: { $ne: userId }, $or: [{ email: em }, { pendingEmail: em }],
            }).lean();
            if (clash) return res.status(409).json({ message: 'Email address is already in use' });
          }
          // Stage the address — the current verified email stays active for
          // recovery until the pending address is verified and promoted.
          set.pendingEmail = em;
        }
      }
      if (b.cancelEmailChange === true) {
        set.pendingEmail = null;
        if (mongoose.connection.readyState === 1 && getEmailVerificationTokenModel?.()) {
          await getEmailVerificationTokenModel().deleteMany({ userId }).catch(() => {});
        }
      }
      if (b.carInterests) set.carInterests = Array.isArray(b.carInterests) ? b.carInterests : [];
      if (b.cars) set.cars = Array.isArray(b.cars) ? b.cars : [];
      if (b.location) {
        set.location = { ...req.user.location, ...b.location };
      }
      if (b.preferences) {
        // Sanitize + merge against the canonical shape. The stored doc is
        // rewritten in canonical form on save, which also migrates legacy
        // flat keys in place.
        const memForPrefs = users.find(u => String(u.id) === userId);
        const storedPrefs = (existing && existing.preferences) || (memForPrefs && memForPrefs.preferences) || {};
        set.preferences = applyPatch(mergeWithDefaults(storedPrefs), sanitizePreferencesPatch(b.preferences));
      }

      // Update in-memory if exists
      const memIdx = users.findIndex(u => String(u.id) === userId);
      if (memIdx > -1) {
        const { preferences: pSet, ...flat } = set;
        users[memIdx] = { ...users[memIdx], ...flat, ...(pSet ? { preferences: pSet } : {}) };
      }
      // Update Mongo if connected
      let updated;
      if (mongoose.connection.readyState === 1 && getUserModel()) {
        await getUserModel().updateOne({ _id: userId }, { $set: set });
        updated = await getUserModel().findById(userId).lean();
        // Verify the staged address; notify the prior verified mailbox.
        if (set.pendingEmail && getEmailVerificationTokenModel?.()) {
          try {
            const token = crypto.randomBytes(32).toString('hex');
            await getEmailVerificationTokenModel().deleteMany({ userId: updated._id });
            await getEmailVerificationTokenModel().create({
              userId: updated._id, email: set.pendingEmail,
              tokenHash: crypto.createHash('sha256').update(token).digest('hex'),
              expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
            });
            const tpl = verifyEmailEmail({ link: `/verify-email?token=${token}`, name: updated.name });
            await sendEmail({ to: set.pendingEmail, ...tpl, kind: 'lifecycle' });
            const prior = existing?.email;
            if (prior && existing.emailVerified && !prior.endsWith('@example.com')) {
              const notice = securityEmail({
                text: `A request was made to change the email on your CarMatch account (${updated.username}) to a new address. If this wasn't you, secure your account immediately.`,
                link: '/forgot-password',
              });
              await sendEmail({ to: prior, ...notice, kind: 'security' });
            }
          } catch (e) {
            logger.warn('email-change verification enqueue failed', { error: e.message, requestId: req.requestId });
          }
        }
      }
      const responseUser = updated ? { ...updated, id: updated._id.toString() } : users[memIdx] || { id: userId, ...set };
      securityEvent('User profile updated', { requestId: req.requestId, userId, actingUserId: acting });
      res.json({ ok: true, user: sanitizeUser(responseUser) });
    } catch (e) {
      logger.error('Update user error', { error: e, requestId: req.requestId, params: { userId } });
      res.status(500).json({ message: 'Error updating user' });
    }
  });

  // Delete account (danger zone)
  router.delete('/users/:userId', authenticateToken, requireWritableStore, async (req, res) => {
    try {
      const userId = String(req.params.userId);
      const acting = String(req.user.id || req.user.userId);
      if (acting !== userId && !req.user.developerOverride) return res.status(403).json({ message: 'Forbidden' });
      // Remove from memory
      const idx = users.findIndex(u => String(u.id) === userId);
      if (idx > -1) users.splice(idx, 1);
      // Remove from DB
      if (mongoose.connection.readyState === 1 && getUserModel()) await getUserModel().deleteOne({ _id: userId });
      if (sessionStore) {
        try { await sessionStore.revokeAllExcept({ userId, keepSid: null, reason: 'account-deleted' }); } catch (_) { /* best-effort */ }
      }
      securityEvent('User account deleted', { requestId: req.requestId, userId, actingUserId: acting });
      res.json({ ok: true });
    } catch (e) {
      logger.error('Delete user error', { error: e, requestId: req.requestId, params: { userId } });
      res.status(500).json({ message: 'Error deleting user' });
    }
  });

  // Change own password (self only — verifies current password first)
  router.post('/users/:userId/password', authLimiterMiddleware, authenticateToken, requireWritableStore, async (req, res) => {
    try {
      const userId = String(req.params.userId);
      const acting = String(req.user.id || req.user.userId);
      if (acting !== userId) return res.status(403).json({ message: 'Forbidden' });

      const { currentPassword, newPassword } = req.body || {};
      if (!currentPassword || !newPassword) {
        return res.status(400).json({ message: 'currentPassword and newPassword are required' });
      }
      const pw = String(newPassword);
      if (pw.length < REGISTRATION_RULES.password.min || pw.length > REGISTRATION_RULES.password.max) {
        return res.status(400).json({ message: 'Password must be between 8 and 128 characters' });
      }
      if (pw === String(currentPassword)) {
        return res.status(400).json({ message: 'New password must differ from the current password' });
      }

      let existingHash = null;
      let dbDoc = null;
      if (mongoose.connection.readyState === 1 && getUserModel()) {
        dbDoc = await getUserModel().findById(userId);
        if (!dbDoc) return res.status(404).json({ message: 'User not found' });
        existingHash = dbDoc.password;
      } else {
        const mem = users.find(u => String(u.id) === userId);
        if (!mem) return res.status(404).json({ message: 'User not found' });
        existingHash = mem.password;
      }

      const ok = await bcrypt.compare(String(currentPassword), existingHash);
      if (!ok) {
        securityEvent('Password change rejected (bad current password)', { requestId: req.requestId, userId, ip: req.ip });
        return res.status(403).json({ message: 'Current password is incorrect' });
      }

      const hash = await bcrypt.hash(pw, saltRounds);
      if (dbDoc) {
        dbDoc.password = hash;
        dbDoc.passwordChangedAt = new Date();
        await dbDoc.save();
      }
      const mem = users.find(u => String(u.id) === userId);
      if (mem) mem.password = hash;

      // Password rotation kills every session — the iat check already dies
      // older tokens; marking the records keeps session history honest.
      if (sessionStore) {
        try { await sessionStore.revokeAllExcept({ userId, keepSid: null, reason: 'password-change' }); } catch (_) { /* best-effort */ }
      }

      securityEvent('Password changed', { requestId: req.requestId, userId, ip: req.ip });
      try {
        const em = dbDoc?.email || mem?.email;
        if (em && !em.endsWith('@example.com')) {
          const tpl = securityEmail({ text: 'Your CarMatch password was just changed.', link: '/forgot-password' });
          await sendEmail({ to: em, ...tpl, kind: 'security' });
        }
      } catch (_) { /* security email is best-effort */ }
      res.json({ ok: true, message: 'Password updated' });
    } catch (e) {
      logger.error('Change password error', { error: e, requestId: req.requestId, params: { userId: req.params.userId } });
      res.status(500).json({ message: 'Error changing password' });
    }
  });


  return router;
};
