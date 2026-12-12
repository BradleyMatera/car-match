// Escape a string for safe use inside a RegExp.
module.exports = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
