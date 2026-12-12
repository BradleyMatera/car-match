const { logger } = require('../logger');

const geocodeLocation = async (city, state) => {
  try {
    const query = encodeURIComponent(`${city}, ${state}`);
    const url = `https://nominatim.openstreetmap.org/search?q=${query}&format=json&limit=1&countrycodes=us`;
    const resp = await fetch(url, { headers: { 'User-Agent': 'CarMatch/1.0 (car-match-community)' } });
    if (!resp.ok) return null;
    const data = await resp.json();
    if (data && data[0]) {
      return { lat: parseFloat(data[0].lat), lon: parseFloat(data[0].lon) };
    }
  } catch (e) {
    logger.warn('Geocoding failed', { error: e, city, state });
  }
  return null;
};

const isObjectIdLike = (v) => typeof v === 'string' && /^[a-fA-F0-9]{24}$/.test(v);

module.exports = { geocodeLocation, isObjectIdLike };
