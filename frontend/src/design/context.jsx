import { createContext, useContext, useEffect, useMemo, useState } from 'react';
import AuthContext from '../context/AuthContext';

// Presentation designs. 'editorial' = cream paper editorial (default v2),
// 'midnight' = the same editorial system on the dark ink palette, 'classic' =
// the legacy v1 look. ?design=v1|classic|v2|paper|editorial|midnight pins a
// choice to localStorage. For signed-in users the account preference
// (display.design) wins and follows them across devices.
const KEY = 'cm_design';
const DESIGNS = ['editorial', 'midnight', 'classic'];
const normalize = (d) => (d === 'v1' ? 'classic' : d === 'v2' || d === 'paper' ? 'editorial' : DESIGNS.includes(d) ? d : 'editorial');
const designToMode = (d) => (d === 'classic' ? 'v1' : 'v2');
const designToSkin = (d) => (d === 'midnight' ? 'midnight' : 'paper');
const prefToDesign = (p) => (DESIGNS.includes(p) ? p : null);

const readDesign = () => {
  try {
    const p = new URLSearchParams(window.location.search).get('design');
    if (p) { const d = normalize(p); localStorage.setItem(KEY, d); return d; }
    return normalize(localStorage.getItem(KEY));
  } catch {
    return 'editorial';
  }
};

const DesignContext = createContext({ mode: 'v2', skin: 'paper', design: 'editorial', setMode: () => {}, setDesign: () => {} });

export const DesignProvider = ({ children }) => {
  const { currentUser } = useContext(AuthContext);
  const [design, setDesignState] = useState(readDesign);
  const setDesign = (d) => {
    const n = normalize(d);
    try { localStorage.setItem(KEY, n); } catch { /* private mode */ }
    setDesignState(n);
  };
  const setMode = (m) => setDesign(m === 'v1' ? 'classic' : design === 'midnight' ? 'midnight' : 'editorial');

  const accountDesign = currentUser?.preferences?.display?.design;
  useEffect(() => {
    const d = prefToDesign(accountDesign);
    if (d && d !== design) setDesign(d);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [accountDesign]);

  const value = useMemo(() => ({ mode: designToMode(design), skin: designToSkin(design), design, setMode, setDesign }), [design]);
  return <DesignContext.Provider value={value}>{children}</DesignContext.Provider>;
};

export const useDesign = () => useContext(DesignContext);
export const useDesignV2 = () => useContext(DesignContext).mode === 'v2';
