const mongoose = require('mongoose');

const ScheduleItemSchema = new mongoose.Schema({ time: String, activity: String }, { _id: false });
const CommentSchema = new mongoose.Schema({
  id: Number,
  user: String,
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  text: String,
  timestamp: String,
}, { _id: false });

const EventSchema = new mongoose.Schema({
  id: Number,
  title: String,
  name: String, // some mock items use name
  date: String, // keep as string (YYYY-MM-DD)
  location: String,
  description: String,
  organizerId: String,
  organizerUsername: String,
  rsvpCount: Number,
  tags: [String],
  image: String,
  thumbnail: String,
  schedule: [ScheduleItemSchema],
  testimonials: [{}],
  comments: [CommentSchema],
  createdByUserId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  createdByUsername: { type: String, required: true },
  rsvps: [{ type: mongoose.Schema.Types.ObjectId, ref: 'User' }], // user ids (string/number)
  remindedUserIds: [{ type: mongoose.Schema.Types.ObjectId, ref: 'User' }], // RSVP'd users already sent an event_reminder
  threadId: { type: mongoose.Schema.Types.ObjectId, ref: 'ForumThread' },
  sourceKey: { type: String, index: true, sparse: true }, // dedupe key for discovered events
  source: String, // 'google_events' | 'member' — where this listing came from
  sourceUrl: String, // original listing link (google events / ticket page / organizer site)
  ticketUrl: String, // paid-ticket or registration link when the source exposes one
  providers: [{ name: String, link: String }], // every outbound posting the source exposed (FB event, Eventbrite, venue site…)
  mapLink: String, // google maps venue link from the source payload
  eventToken: String, // upstream detail-fetch token (serpapi google_event_details)
  dateText: String, // human date/time string from the source ("Sat, Dec 20, 9 AM – 2 PM CST")
  venue: { // structured location — name + address parts + parsed city/state
    name: String,
    address: [String],
    city: String,
    state: String,
    link: String,
  },
  refreshedAt: Date, // last time an ingestion run saw this event
  archived: { type: Boolean, default: false, index: true }, // stale/withdrawn — hidden from lists, never hard-deleted
  archivedAt: Date,
}, { timestamps: true });

module.exports = mongoose.models.Event || mongoose.model('Event', EventSchema);
