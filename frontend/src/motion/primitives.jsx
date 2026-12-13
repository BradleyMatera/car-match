import { motion, useReducedMotion } from 'motion/react';

// Motion primitives for the v2 system. House rules (carried from the art
// bible): mechanical UI motion — punch-in, slide, rise — no scroll-jacking,
// no ambient drift. prefers-reduced-motion renders content instantly.

// Reveal — content rises into place when it enters the viewport (once).
export const Reveal = ({ children, delay = 0, y = 26, as = 'div', className, style, ...rest }) => {
  const reduce = useReducedMotion();
  const As = motion[as] || motion.div;
  if (reduce) return <As className={className} style={style} {...rest}>{children}</As>;
  return (
    <As className={className} style={style}
      initial={{ opacity: 0, y }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, margin: '-60px' }}
      transition={{ type: 'spring', stiffness: 260, damping: 30, delay }}
      {...rest}>
      {children}
    </As>
  );
};

// Stagger — children (StaggerItem) cascade in with a fixed beat.
export const staggerParent = {
  hidden: {},
  show: { transition: { staggerChildren: 0.06, delayChildren: 0.05 } },
};
export const staggerChild = {
  hidden: { opacity: 0, y: 20 },
  show: { opacity: 1, y: 0, transition: { type: 'spring', stiffness: 280, damping: 32 } },
};

export const Stagger = ({ children, className, style }) => {
  const reduce = useReducedMotion();
  if (reduce) return <motion.div className={className} style={style}>{children}</motion.div>;
  return (
    <motion.div className={className} style={style}
      variants={staggerParent} initial="hidden" whileInView="show" viewport={{ once: true, margin: '-40px' }}>
      {children}
    </motion.div>
  );
};

export const StaggerItem = ({ children, className, style }) => {
  const reduce = useReducedMotion();
  if (reduce) return <div className={className} style={style}>{children}</div>;
  return <motion.div className={className} style={style} variants={staggerChild}>{children}</motion.div>;
};

// Route transition — short crossfade+rise keyed on pathname. App-level.
export const pageVariants = {
  initial: { opacity: 0, y: 14 },
  enter: { opacity: 1, y: 0, transition: { type: 'spring', stiffness: 300, damping: 34 } },
  exit: { opacity: 0, transition: { duration: 0.12 } },
};
