// CarMatch icon set — hand-drawn automotive glyphs.
// 24px grid, 1.75px stroke, round caps/joins — one hand, one weight.
// Usage: <Icon name="gauge" size={20} />

const PATHS = {
  // Checkered flag — events, racing, finish
  flag: (
    <>
      <path d="M4 21V4" />
      <path d="M4 5c2-1.2 4-1.6 6-1.6 2.4 0 4.2 1.4 6 1.4 1.2 0 2.2-.4 4-1.4v9.5c-1.8 1-2.8 1.4-4 1.4-1.8 0-3.6-1.4-6-1.4-2 0-4 .4-6 1.6" />
      <path d="M6.8 4.6v4.9M11.2 3.9v4.9M6.8 9.5v4.9M11.2 8.8v4.9" strokeDasharray="0" opacity="0" />
    </>
  ),
  flagCheckered: (
    <>
      <path d="M4 21V4" />
      <path d="M4 5c2-1.2 4-1.6 6-1.6 2.4 0 4.2 1.4 6 1.4 1.2 0 2.2-.4 4-1.4v9.5c-1.8 1-2.8 1.4-4 1.4-1.8 0-3.6-1.4-6-1.4-2 0-4 .4-6 1.6" />
      <path d="M7.3 4.9l2-2M11.4 4.4l2-2M7.2 10l2-2M11.5 9.5l2-2" fill="none" />
      <rect x="6.8" y="4.2" width="2.4" height="2.4" fill="currentColor" stroke="none" />
      <rect x="11.4" y="5.6" width="2.4" height="2.4" fill="currentColor" stroke="none" />
      <rect x="6.9" y="9.4" width="2.4" height="2.4" fill="currentColor" stroke="none" />
      <rect x="11.6" y="10.6" width="2.4" height="2.4" fill="currentColor" stroke="none" />
    </>
  ),
  // Tachometer / gauge
  gauge: (
    <>
      <path d="M4.5 15.5a8 8 0 1 1 15 0" />
      <path d="M12 15.5l4-4.5" />
      <circle cx="12" cy="15.5" r="1.4" fill="currentColor" stroke="none" />
      <path d="M6.2 12h1.6M16.2 12h1.6M8 7.9l1.1 1.1M12 6.5v1.6" />
    </>
  ),
  // Wheel with spokes
  wheel: (
    <>
      <circle cx="12" cy="12" r="8.2" />
      <circle cx="12" cy="12" r="3" />
      <path d="M12 3.8v5.2M12 15v5.2M4.9 8.5l4.5 1.9M14.6 13.6l4.5 1.9M19.1 8.5l-4.5 1.9M9.4 13.6l-4.5 1.9" />
    </>
  ),
  // Wrench — shops, tools
  wrench: (
    <>
      <path d="M14.5 6.5a4.2 4.2 0 0 0-5.6 5.5L4 16.9 7.1 20l4.9-4.9a4.2 4.2 0 0 0 5.5-5.6l-2.9 2.9-2.7-2.7 2.6-3.2z" />
    </>
  ),
  // Price tag — marketplace
  tag: (
    <>
      <path d="M3.5 12.5V4.5a1 1 0 0 1 1-1h8l8 8a1.4 1.4 0 0 1 0 2l-6.5 6.5a1.4 1.4 0 0 1-2 0l-8.5-8.5z" />
      <circle cx="8" cy="8" r="1.3" fill="currentColor" stroke="none" />
    </>
  ),
  // Speech bubble — forums, messages
  message: (
    <>
      <path d="M4 6.5A2.5 2.5 0 0 1 6.5 4h11A2.5 2.5 0 0 1 20 6.5v7a2.5 2.5 0 0 1-2.5 2.5H9l-5 4.5V6.5z" />
      <path d="M8 9h8M8 12h5" />
    </>
  ),
  // Calendar — events, dates
  calendar: (
    <>
      <rect x="4" y="5.5" width="16" height="15" rx="1.8" />
      <path d="M4 10h16M8.5 3.5v4M15.5 3.5v4" />
      <path d="M8 14h2.5M13.5 14H16M8 17.5h2.5M13.5 17.5H16" />
    </>
  ),
  // Map pin — location
  pin: (
    <>
      <path d="M12 21s-6.5-5.5-6.5-10.5a6.5 6.5 0 0 1 13 0C18.5 15.5 12 21 12 21z" />
      <circle cx="12" cy="10.5" r="2.2" />
    </>
  ),
  // Person — profile, members
  user: (
    <>
      <circle cx="12" cy="8" r="3.6" />
      <path d="M4.5 20.5c1.2-4 4-6 7.5-6s6.3 2 7.5 6" />
    </>
  ),
  // Group — members, clubs
  users: (
    <>
      <circle cx="9" cy="8.5" r="3" />
      <path d="M3.5 20c1-3.4 3-5 5.5-5s4.5 1.6 5.5 5" />
      <path d="M15.5 6a3 3 0 0 1 0 5.6M17.5 15.4c1.6.7 2.6 2.3 3.1 4.6" />
    </>
  ),
  // Search
  search: (
    <>
      <circle cx="11" cy="11" r="6.5" />
      <path d="M20 20l-4.4-4.4" />
    </>
  ),
  // Arrow
  arrowRight: (
    <>
      <path d="M4 12h15M13.5 5.5L20 12l-6.5 6.5" />
    </>
  ),
  // Lightning — activity
  bolt: (
    <path d="M13.5 3L5.5 13.5H11l-1 7.5 8-10.5h-5.5l1-7.5z" />
  ),
  // Bell — notifications
  bell: (
    <>
      <path d="M6 16.5v-5.8a6 6 0 1 1 12 0v5.8" />
      <path d="M4.2 16.5h15.6" />
      <path d="M10.2 19.5a1.9 1.9 0 0 0 3.6 0" />
    </>
  ),
  // Car silhouette — garage, vehicles
  car: (
    <>
      <path d="M4 15.5l1.6-5.8A2 2 0 0 1 7.5 8.4h9a2 2 0 0 1 1.9 1.3L20 15.5" />
      <path d="M3.5 15.5h17a1 1 0 0 1 1 1v2.2a1 1 0 0 1-1 1h-1.2M3.5 15.5a1 1 0 0 0-1 1v2.2a1 1 0 0 0 1 1h1.4" />
      <circle cx="7.8" cy="18.5" r="1.9" />
      <circle cx="16.2" cy="18.5" r="1.9" />
      <path d="M9.7 18.5h4.6" />
    </>
  ),
  // Disc/pad — brakes, parts
  disc: (
    <>
      <circle cx="12" cy="12" r="8" />
      <circle cx="12" cy="12" r="2.4" />
      <circle cx="12" cy="7.2" r="0.9" fill="currentColor" stroke="none" />
      <circle cx="16.8" cy="12" r="0.9" fill="currentColor" stroke="none" />
      <circle cx="12" cy="16.8" r="0.9" fill="currentColor" stroke="none" />
      <circle cx="7.2" cy="12" r="0.9" fill="currentColor" stroke="none" />
    </>
  ),
  // Spark plug
  plug: (
    <>
      <path d="M10.5 3h3v3h-3z" />
      <path d="M9 6h6l-.8 7h-4.4L9 6z" />
      <path d="M10.2 13l-.8 4.4M12 13v5M13.8 13l.8 4.4M10 20.5c.8.7 3.2.7 4 0" />
    </>
  ),
  // Shield — verification, moderation
  shield: (
    <>
      <path d="M12 3l7 2.8v5.7c0 4.6-3 7.9-7 9.5-4-1.6-7-4.9-7-9.5V5.8L12 3z" />
      <path d="M9 12l2.2 2.2L15.5 10" />
    </>
  ),
  // Star — premium, featured
  star: (
    <path d="M12 3.5l2.6 5.4 5.9.8-4.3 4.1 1 5.9-5.2-2.8-5.2 2.8 1-5.9-4.3-4.1 5.9-.8L12 3.5z" />
  ),
  // Gear — settings
  gear: (
    <>
      <circle cx="12" cy="12" r="3.2" />
      <path d="M12 4v2.4M12 17.6V20M5.1 8l2.1 1.2M16.8 14.8l2.1 1.2M5.1 16l2.1-1.2M16.8 9.2l2.1-1.2M4 12h2.4M17.6 12H20" />
    </>
  ),
  // Exit/logout
  logout: (
    <>
      <path d="M14 4.5H6.5a1 1 0 0 0-1 1v13a1 1 0 0 0 1 1H14" />
      <path d="M10 12h10M16.5 8.5L20 12l-3.5 3.5" />
    </>
  ),
  // Envelope — messages
  mail: (
    <>
      <rect x="3.5" y="5.5" width="17" height="13" rx="1.8" />
      <path d="M4 7l8 6 8-6" />
    </>
  ),
  // Plus — create
  plus: (
    <path d="M12 5v14M5 12h14" />
  ),
  // Road — drives, routes
  road: (
    <>
      <path d="M5.5 20.5L9 3.5M18.5 20.5L15 3.5" />
      <path d="M12 4.5v3M12 10.5v3M12 16.5v3" />
    </>
  ),
  // Padlock — locked threads, premium gates
  lock: (
    <>
      <rect x="5" y="11" width="14" height="9.5" rx="1.8" />
      <path d="M8 11V7.5a4 4 0 0 1 8 0V11" />
      <circle cx="12" cy="15.7" r="1.2" fill="currentColor" stroke="none" />
    </>
  ),
  // Chain link — urls, attachments
  link: (
    <>
      <path d="M9.5 14.5l5-5" />
      <path d="M11 6.8l1.8-1.8a3.5 3.5 0 0 1 5 5L16 11.8" />
      <path d="M13 17.2l-1.8 1.8a3.5 3.5 0 0 1-5-5L8 12.2" />
    </>
  ),
  // Check — confirmed, RSVP'd
  check: (
    <path d="M4.5 12.5l5 5L19.5 7" />
  ),
  // Phone — contact
  phone: (
    <path d="M5.5 4h3.5l1.5 4-2 1.5a12 12 0 0 0 6 6l1.5-2 4 1.5v3.5a1.5 1.5 0 0 1-1.6 1.5C9 20 4 15 4 5.6A1.5 1.5 0 0 1 5.5 4z" />
  ),
  // Clock — times, schedules
  clock: (
    <>
      <circle cx="12" cy="12" r="8.2" />
      <path d="M12 7v5.2l3.4 2" />
    </>
  ),
  // Push pin — pinned threads
  pushpin: (
    <>
      <path d="M14.5 3.5l6 6-3 .5-3.5 4-.5 4.5-4-4-5 .5.5-5-4-4 4.5-.5 4-3.5z" />
      <path d="M9.5 14.5L4 20" />
    </>
  ),
  // Photo — image insert, avatar upload
  image: (
    <>
      <rect x="3.5" y="5" width="17" height="14" rx="1.8" />
      <circle cx="9" cy="10" r="1.6" />
      <path d="M4.5 17l4.5-4.5 3 3 3.5-3.5 5 5" />
    </>
  ),
  // Camera — photo upload affordance
  camera: (
    <>
      <path d="M4 8.5h3l1.8-2.5h6.4L17 8.5h3a1.5 1.5 0 0 1 1.5 1.5v8a1.5 1.5 0 0 1-1.5 1.5H4A1.5 1.5 0 0 1 2.5 18v-8A1.5 1.5 0 0 1 4 8.5z" />
      <circle cx="12" cy="13.5" r="3.4" />
    </>
  ),
  // Trash — delete
  trash: (
    <>
      <path d="M4.5 6.5h15M9.5 6V4.5a1 1 0 0 1 1-1h3a1 1 0 0 1 1 1V6" />
      <path d="M6.5 6.5l.8 12.2a1.8 1.8 0 0 0 1.8 1.7h5.8a1.8 1.8 0 0 0 1.8-1.7l.8-12.2" />
      <path d="M10 10.5v6M14 10.5v6" />
    </>
  ),
  // Smile — emoji picker
  smile: (
    <>
      <circle cx="12" cy="12" r="8.2" />
      <path d="M8.5 14.5a4.5 4.5 0 0 0 7 0" />
      <path d="M9 9.5h.01M15 9.5h.01" strokeWidth="2.4" />
    </>
  ),
  // ── Club annual set (original artwork, review A02–A07) ──
  // Sloped CM mark — brand lockup, replaces the checkered flag as logo
  clubMark: (
    <>
      <path d="M18 4.5H9.5C3.5 4.5 1 19 7 19h4l1.8-4.3H8c-2.4 0-1.2-7.8 2.4-7.8H16Z" fill="currentColor" stroke="none" />
      <path d="M9.6 15.6 12.4 11h4.2l1.8 3.6 4.8-4.8v-.2L18 15.6h-4.2l2.4-6-4.8 4.8-1.8-4.2-2.4 5.4Z" fill="var(--primary, #ff593d)" stroke="none" />
    </>
  ),
  // Pennant — events only
  clubFlag: (<path d="M4 22V4C10 0 14 8 21 4L19 9 21 14C14 18 10 10 4 14M2 22H7" />),
  // Thread bubble — discussions
  clubMessage: (<path d="M3 4H21V16H11L5 21V16H3ZM7 8H17M7 12H13" />),
  // Punched tag — parts/pricing
  clubTag: (<path d="M3 3H12L22 13 13 22 3 12ZM9 8A1 1 0 1 1 7 8 1 1 0 1 1 9 8M12 16L16 12" />),
  // Open-jaw wrench — service/shops
  clubWrench: (<path d="M14 4A6 6 0 0 0 10 11L3 18A2.2 2.2 0 0 0 6 21L13 14A6 6 0 0 0 21 7L17 10 14 7 17 3Z" />),
};

const Icon = ({ name, size = 20, strokeWidth = 1.75, className = '', 'aria-label': ariaLabel }) => {
  const path = PATHS[name];
  if (!path) return null;
  return (
    <svg
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={`cm-icon cm-icon-${name} ${className}`}
      aria-hidden={ariaLabel ? undefined : true}
      aria-label={ariaLabel}
      role={ariaLabel ? 'img' : undefined}
    >
      {path}
    </svg>
  );
};

export default Icon;
