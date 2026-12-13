import { createContext, useContext, useEffect, useState } from 'react';
import AuthContext from '../context/AuthContext';

// Reversible presentation switch. v2 is the default; ?design=v1 pins the
// legacy system to localStorage and ?design=v2 restores. For signed-in
// users the account preference (display.design: 'editorial'|'classic')
// wins and follows them across devices.
const KEY = 'cm_design';
const prefToMode = (p) => (p === 'classic' ? 'v1' : p === 'editorial' ? 'v2' : null);

const readMode = () => {
  try {
    const p = new URLSearchParams(window.location.search).get('design');
    if (p === 'v2') { localStorage.setItem(KEY, 'v2'); return 'v2'; }
    if (p === 'v1') { localStorage.setItem(KEY, 'v1'); return 'v1'; }
    return localStorage.getItem(KEY) === 'v1' ? 'v1' : 'v2';
  } catch {
    return 'v2';
  }
};

const DesignContext = createContext({ mode: 'v1', setMode: () => {} });

export const DesignProvider = ({ children }) => {
  const { currentUser } = useContext(AuthContext);
  const [mode, setModeState] = useState(readMode);
  const setMode = (m) => {
    try { localStorage.setItem(KEY, m); } catch { /* private mode */ }
    setModeState(m);
  };

  const accountDesign = currentUser?.preferences?.display?.design;
  useEffect(() => {
    const m = prefToMode(accountDesign);
    if (m) setMode(m);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [accountDesign]);

  return <DesignContext.Provider value={{ mode, setMode }}>{children}</DesignContext.Provider>;
};

export const useDesign = () => useContext(DesignContext);
export const useDesignV2 = () => useContext(DesignContext).mode === 'v2';
