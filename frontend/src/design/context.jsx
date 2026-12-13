import { createContext, useContext, useState } from 'react';

// Reversible presentation switch (mandate delivery step A).
// ?design=v2 pins the new system to localStorage; ?design=v1 restores the
// legacy rendering. Default stays v1 until review approval flips the default.
const KEY = 'cm_design';

const readMode = () => {
  try {
    const p = new URLSearchParams(window.location.search).get('design');
    if (p === 'v2') { localStorage.setItem(KEY, 'v2'); return 'v2'; }
    if (p === 'v1') { localStorage.setItem(KEY, 'v1'); return 'v1'; }
    return localStorage.getItem(KEY) === 'v2' ? 'v2' : 'v1';
  } catch {
    return 'v1';
  }
};

const DesignContext = createContext({ mode: 'v1', setMode: () => {} });

export const DesignProvider = ({ children }) => {
  const [mode, setModeState] = useState(readMode);
  const setMode = (m) => {
    try { localStorage.setItem(KEY, m); } catch { /* private mode */ }
    setModeState(m);
  };
  return <DesignContext.Provider value={{ mode, setMode }}>{children}</DesignContext.Provider>;
};

export const useDesign = () => useContext(DesignContext);
export const useDesignV2 = () => useContext(DesignContext).mode === 'v2';
