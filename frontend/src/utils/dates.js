// Event dates are stored as date-only strings ('YYYY-MM-DD'). `new Date(s)`
// parses those as UTC midnight, which renders as the *previous* day for any
// viewer west of UTC. Parse date-only values as local civil dates instead.
export const parseEventDate = (value) => {
  if (!value) return null;
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)) {
    const [y, m, d] = value.split('-').map(Number);
    return new Date(y, m - 1, d);
  }
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
};

export const formatEventDate = (value, options = {}) => {
  const d = parseEventDate(value);
  return d ? d.toLocaleDateString('en-US', options) : 'Date TBA';
};
