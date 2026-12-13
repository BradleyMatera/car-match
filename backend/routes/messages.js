// Private messages routes — extracted from server.js. Dual-mode
// (Mongo when connected, in-memory `messages` array otherwise).
const express = require('express');
const mongoose = require('mongoose');
const { logger, securityEvent } = require('../logger');
const { isObjectIdLike } = require('../utils');
const { mergeWithDefaults } = require('../utils/preferences');

module.exports = function createMessageRoutes({
  authenticateToken, requireWritableStore, messageWriteLimiter,
  getMessageModel, getUserModel, messages, users, notify, isBlockedBetween,
}) {
  const router = express.Router();

  router.post('/messages', messageWriteLimiter, authenticateToken, requireWritableStore, async (req, res) => {
    try {
      const { recipientUsername, text } = req.body;
      // req.user.username is the sender's username from the JWT
      const senderUsername = req.user.username; 

      if (!recipientUsername || !text) {
        return res.status(400).json({ message: 'Recipient username and text are required' });
      }

      let recipientUser = null;
      if (mongoose.connection.readyState === 1 && getUserModel()) {
        const dbUser = await getUserModel().findOne({ username: recipientUsername }).lean();
        if (dbUser) {
          recipientUser = { id: dbUser._id.toString(), username: dbUser.username, premiumStatus: !!dbUser.premiumStatus, developerOverride: !!dbUser.developerOverride, preferences: dbUser.preferences, following: dbUser.following || [] };
        }
      } else {
        recipientUser = users.find(user => user.username === recipientUsername);
      }
      if (!recipientUser) return res.status(404).json({ message: 'Recipient not found' });

      // Blocks stop contact in both directions and are indistinguishable
      // from a generic failure — do not reveal the block's existence.
      if (isBlockedBetween) {
        const blocked = await isBlockedBetween(req.user.id, recipientUser.id);
        if (blocked) return res.status(403).json({ message: 'Message could not be delivered' });
      }

      // privacy.allowMessages — everyone | followed | none. Same opaque
      // failure as blocks: the sender can't tell which rule stopped it.
      const allowMessages = mergeWithDefaults(recipientUser.preferences).privacy.allowMessages;
      if (allowMessages === 'none') {
        return res.status(403).json({ message: 'Message could not be delivered' });
      }
      if (allowMessages === 'followed') {
        const recipFollows = (recipientUser.following || []).map(String);
        if (!recipFollows.includes(String(req.user.id))) {
          return res.status(403).json({ message: 'Message could not be delivered' });
        }
      }

      // req.user is now the full sender object from authenticateToken
      const senderUser = req.user; 

      // Premium Logic for sending messages
      // Effective premium status considers both actual premium and dev override
      const isSenderEffectivelyPremium = senderUser.premiumStatus || senderUser.developerOverride;
      const dailyMessageLimit = 5; // Example limit for free users

      // Reset daily count if it's a new day
      const today = new Date().toISOString().split('T')[0];
      if (senderUser.activityMetadata.lastMessageDate !== today) {
        senderUser.activityMetadata.messageCountToday = 0;
        senderUser.activityMetadata.lastMessageDate = today;
      }

      if (!isSenderEffectivelyPremium && senderUser.activityMetadata.messageCountToday >= dailyMessageLimit) {
        return res.status(403).json({ 
          message: `Free users are limited to ${dailyMessageLimit} new messages per day. Upgrade to premium for unlimited messaging.`,
          action: "upgradeRequired" // For frontend to trigger paywall UI
        });
      }
    
      // Reply Gating: Free user cannot reply to premium-initiated messages
      // This requires checking if the message is a reply and the original sender's status.
      // For now, we'll focus on the daily limit and message blurring.
      // A more complex implementation would check `req.body.replyToMessageId`

      const isRecipientEffectivelyPremium = recipientUser.premiumStatus || recipientUser.developerOverride;

      const newMessage = {
        id: messages.length + 1,
        senderId: senderUser.id,
        senderUsername: senderUsername,
        senderEffectivePremiumStatus: isSenderEffectivelyPremium, 
        recipientId: recipientUser.id,
        recipientUsername: recipientUsername,
        recipientEffectivePremiumStatus: isRecipientEffectivelyPremium,
        text,
        timestamp: new Date().toISOString(),
        read: false,
        category: 'Inbox', // Default category, can be adjusted by recipient's view
        systemMessage: false, // Flag for system messages
        // replyEligibility, expiration can be added
      };
      let savedDoc = null;
      if (mongoose.connection.readyState === 1 && getMessageModel()) {
        savedDoc = await getMessageModel().create(newMessage);
      } else {
        messages.push(newMessage);
      }

      if (!isSenderEffectivelyPremium) {
        senderUser.activityMetadata.messageCountToday += 1;
        // Persist activity metadata to MongoDB so daily limits survive restarts
        if (mongoose.connection.readyState === 1 && getUserModel()) {
          try {
            await getUserModel().updateOne(
              { _id: senderUser.id },
              { $set: {
                'activityMetadata.messageCountToday': senderUser.activityMetadata.messageCountToday,
                'activityMetadata.lastMessageDate': senderUser.activityMetadata.lastMessageDate,
              } }
            );
          } catch (metaErr) {
            logger.error('Failed to persist activityMetadata', { error: metaErr, requestId: req.requestId });
          }
        }
      }

      securityEvent('Direct message sent', {
        requestId: req.requestId,
        fromUserId: senderUser.id,
        toUserId: recipientUser.id,
        toUsername: recipientUser.username,
      });
      logger.debug('Message queue size', { count: messages.length });
      if (notify) {
        notify({
          userId: recipientUser.id,
          type: 'message',
          text: `${senderUsername} sent you a message`,
          link: '/messages',
          actorId: senderUser.id || req.user.id,
        });
      }
      res.status(201).json({ message: 'Message sent successfully', data: savedDoc ? { ...newMessage, id: savedDoc._id.toString(), _id: savedDoc._id } : newMessage });
    } catch (error) {
      logger.error('Send message error', { error, requestId: req.requestId, recipient: req.body?.recipientUsername });
      res.status(500).json({ message: 'Error sending message' });
    }
  });

  // Helper function to calculate distance between two geo-coordinates (Haversine formula)
  function getDistanceInMiles(lat1, lon1, lat2, lon2) {
    const R = 3959; // Radius of the Earth in miles
    const dLat = (lat2 - lat1) * Math.PI / 180;
    const dLon = (lon2 - lon1) * Math.PI / 180;
    const a =
      Math.sin(dLat / 2) * Math.sin(dLat / 2) +
      Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) *
      Math.sin(dLon / 2) * Math.sin(dLon / 2);
    const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
    return R * c;
  }


  router.patch('/messages/:messageId/read', authenticateToken, requireWritableStore, async (req, res) => {
    try {
      const messageId = req.params.messageId;
      const readStatus = Boolean(req.body.read);
      const userId = String(req.user.id || req.user.userId);

      // Update in-memory if present — only the recipient may toggle read state;
      // a sender flipping it would inject unread badges into someone's inbox.
      const memIdx = messages.findIndex(m => String(m.id) === messageId || String(m._id) === messageId);
      if (memIdx !== -1) {
        if (messages[memIdx].recipientId !== userId) {
          return res.status(403).json({ message: 'Forbidden' });
        }
        messages[memIdx].read = readStatus;
      }

      // Update in MongoDB if connected
      if (mongoose.connection.readyState === 1 && getMessageModel()) {
        if (!isObjectIdLike(messageId)) return res.status(404).json({ message: 'Message not found' });
        const msg = await getMessageModel().findById(messageId);
        if (!msg) return res.status(404).json({ message: 'Message not found' });
        if (String(msg.recipientId) !== userId) {
          return res.status(403).json({ message: 'Forbidden' });
        }
        msg.read = readStatus;
        await msg.save();
      }

      res.json({ ok: true, read: readStatus });
    } catch (e) {
      logger.error('Mark message read error', { error: e, requestId: req.requestId });
      res.status(500).json({ message: 'Error updating message' });
    }
  });

  // Inbox endpoint to fetch messages for the logged-in user
  router.get('/messages/inbox', authenticateToken, async (req, res) => {
    try {
      const loggedInUser = req.user; 
      const isUserEffectivelyPremium = loggedInUser.premiumStatus || loggedInUser.developerOverride;

      let allUserRelatedMessages = [];
      if (mongoose.connection.readyState === 1 && getMessageModel()) {
        allUserRelatedMessages = await getMessageModel().find({ $or: [ { recipientId: loggedInUser.id }, { senderId: loggedInUser.id } ] }).lean();
      } else {
        allUserRelatedMessages = messages.filter(msg => msg.recipientId === loggedInUser.id || msg.senderId === loggedInUser.id);
      }

      // Apply premium visibility rules and categorize messages
      let processedMessages = [];
      for (const msg of allUserRelatedMessages) {
        let displayMessage = { ...msg }; // Create a copy to modify for display
        displayMessage.id = (msg._id && msg._id.toString()) || msg.id;

        // Determine effective premium status of the other party in the conversation
        const otherPartyIsPremium = (msg.senderId === loggedInUser.id) ? msg.recipientEffectivePremiumStatus : msg.senderEffectivePremiumStatus;

        displayMessage.category = 'Inbox'; // Default
        if (msg.senderId === loggedInUser.id) {
          displayMessage.category = 'Sent';
        } else if (msg.recipientId === loggedInUser.id && !msg.read) {
          displayMessage.category = 'Unread'; // Also Inbox, but specifically unread
        }


        // Rule: Free users see blurred/truncated content from premium members if they are the recipient
        if (msg.recipientId === loggedInUser.id && !isUserEffectivelyPremium && otherPartyIsPremium) {
          displayMessage.text = msg.text.substring(0, 20) + "... (Upgrade to premium to read full message)";
          displayMessage.category = 'Locked'; 
          displayMessage.isLocked = true; // Flag for UI
        } else {
          displayMessage.isLocked = false;
        }
      
        // Mark as read if recipient is viewing and it's unread (persisting the change)
        if (msg.recipientId === loggedInUser.id && !msg.read) {
          const originalMessageIndex = messages.findIndex(m => m.id === msg.id);
          if (originalMessageIndex !== -1) messages[originalMessageIndex].read = true;
          if (mongoose.connection.readyState === 1 && getMessageModel() && msg._id) {
            await getMessageModel().updateOne({ _id: msg._id }, { $set: { read: true } });
          }
          displayMessage.read = true; // Reflect in the copy being sent
        }
        processedMessages.push(displayMessage);
      }
    
      // Filtering by category query parameter
      const queryCategory = req.query.category;
      const filterGender = req.query.filterGender; // e.g., ?filterGender=male
      const filterRadius = req.query.filterRadius ? parseInt(req.query.filterRadius, 10) : null; // e.g., ?filterRadius=10 (in miles)

      if (queryCategory) {
        // Category filtering logic (as before)
        switch (queryCategory.toLowerCase()) {
          case 'inbox': 
            processedMessages = processedMessages.filter(msg => msg.recipientId === loggedInUser.id);
            break;
          case 'unread':
            processedMessages = processedMessages.filter(msg => msg.recipientId === loggedInUser.id && !msg.read && !msg.isLocked);
            break;
          case 'sent':
            processedMessages = processedMessages.filter(msg => msg.senderId === loggedInUser.id);
            break;
          case 'locked': 
            processedMessages = processedMessages.filter(msg => msg.recipientId === loggedInUser.id && msg.isLocked);
            break;
          default:
            break;
        }
      }

      // Apply premium filters only if the user is effectively premium
      if (isUserEffectivelyPremium) {
        // Cache for sender details looked up from DB (avoids repeated queries)
        const senderDetailCache = new Map();
        const getSenderDetails = async (senderId) => {
          const key = String(senderId);
          if (senderDetailCache.has(key)) return senderDetailCache.get(key);
          let sender = null;
          if (mongoose.connection.readyState === 1 && getUserModel()) {
            try {
              const dbSender = await getUserModel().findById(key).lean();
              if (dbSender) {
                sender = {
                  id: dbSender._id ? dbSender._id.toString() : key,
                  gender: dbSender.gender,
                  location: dbSender.location,
                };
              }
            } catch (dbErr) {
              logger.warn('Sender DB lookup failed', { error: dbErr, requestId: req.requestId, senderId: key });
            }
          }
          if (!sender) sender = users.find(u => String(u.id) === key);
          senderDetailCache.set(key, sender || null);
          return sender || null;
        };

        if (filterGender) {
          const keepIds = new Set();
          for (const msg of processedMessages) {
            const sender = await getSenderDetails(msg.senderId);
            if (sender && sender.gender && String(sender.gender).toLowerCase() === String(filterGender).toLowerCase()) {
              keepIds.add(msg.id);
            }
          }
          processedMessages = processedMessages.filter(msg => keepIds.has(msg.id));
        }

        if (filterRadius && loggedInUser.location && loggedInUser.location.geoCoordinates) {
          const userLat = loggedInUser.location.geoCoordinates.lat;
          const userLon = loggedInUser.location.geoCoordinates.lon;
        
          const keepIds = new Set();
          for (const msg of processedMessages) {
            const sender = await getSenderDetails(msg.senderId);
            if (sender && sender.location && sender.location.geoCoordinates) {
              const senderLat = sender.location.geoCoordinates.lat;
              const senderLon = sender.location.geoCoordinates.lon;
              const distance = getDistanceInMiles(userLat, userLon, senderLat, senderLon);
              if (distance <= filterRadius) keepIds.add(msg.id);
            }
            // Don't include if sender location is missing
          }
          processedMessages = processedMessages.filter(msg => keepIds.has(msg.id));
        }
      } else {
        // Optionally, if a non-premium user tries to use these filters, inform them.
        if (filterGender || filterRadius) {
           // Could add a header or a field in the response indicating filters were ignored.
           // For now, filters are silently ignored for non-premium.
        }
      }

      // Sort messages by timestamp, newest first (or by proximity if requested and premium)
      const sortBy = req.query.sortBy;
      if (isUserEffectivelyPremium && sortBy === 'proximity' && loggedInUser.location && loggedInUser.location.geoCoordinates) {
          const userLat = loggedInUser.location.geoCoordinates.lat;
          const userLon = loggedInUser.location.geoCoordinates.lon;
          // Cache sender details for sort (avoids repeated queries)
          const sortSenderCache = new Map();
          const getSortSender = async (senderId) => {
            const key = String(senderId);
            if (sortSenderCache.has(key)) return sortSenderCache.get(key);
            let sender = null;
            if (mongoose.connection.readyState === 1 && getUserModel()) {
              try {
                const dbSender = await getUserModel().findById(key).lean();
                if (dbSender) {
                  sender = {
                    id: dbSender._id ? dbSender._id.toString() : key,
                    location: dbSender.location,
                  };
                }
              } catch (dbErr) {
                logger.warn('Sender DB lookup (sort) failed', { error: dbErr, requestId: req.requestId, senderId: key });
              }
            }
            if (!sender) sender = users.find(u => String(u.id) === key);
            sortSenderCache.set(key, sender || null);
            return sender || null;
          };
          // Pre-fetch senders for all messages to sort synchronously
          const senderMap = new Map();
          for (const msg of processedMessages) {
            const s = await getSortSender(msg.senderId);
            senderMap.set(String(msg.senderId), s);
          }
          processedMessages.sort((a, b) => {
              const senderA = senderMap.get(String(a.senderId));
              const senderB = senderMap.get(String(b.senderId));
              if (senderA && senderA.location && senderA.location.geoCoordinates && senderB && senderB.location && senderB.location.geoCoordinates) {
                  const distA = getDistanceInMiles(userLat, userLon, senderA.location.geoCoordinates.lat, senderA.location.geoCoordinates.lon);
                  const distB = getDistanceInMiles(userLat, userLon, senderB.location.geoCoordinates.lat, senderB.location.geoCoordinates.lon);
                  return distA - distB;
              }
              return 0; // Default if location data is missing for sorting
          });
      } else {
          processedMessages.sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp)); // Default sort
      }
    
      res.json(processedMessages);
    } catch (error) {
      logger.error('Inbox error', { error: error, requestId: req.requestId });
      res.status(500).json({ message: 'Error fetching messages' });
    }
  });

  return router;
};
