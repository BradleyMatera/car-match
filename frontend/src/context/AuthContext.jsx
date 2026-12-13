import React, { createContext, useState, useEffect, useCallback } from 'react';
import api from '../api/client';

const AuthContext = createContext(null);

// Session persistence honors the "stay signed in" choice: remember →
// localStorage (survives browser close); otherwise → sessionStorage.
const readStoredUser = () => {
  try {
    const raw = localStorage.getItem('currentUser') || sessionStorage.getItem('currentUser');
    return raw ? JSON.parse(raw) : null;
  } catch (error) {
    console.warn('Failed to parse stored user', error);
    localStorage.removeItem('currentUser');
    sessionStorage.removeItem('currentUser');
    return null;
  }
};

const storeSession = (sessionToken, user, remember = true) => {
  const target = remember ? localStorage : sessionStorage;
  const other = remember ? sessionStorage : localStorage;
  if (sessionToken) { target.setItem('authToken', sessionToken); other.removeItem('authToken'); }
  if (user) { target.setItem('currentUser', JSON.stringify(user)); other.removeItem('currentUser'); }
};

export const AuthProvider = ({ children }) => {
  const [currentUser, setCurrentUser] = useState(() => readStoredUser());
  const [token, setToken] = useState(() => localStorage.getItem('authToken') || sessionStorage.getItem('authToken'));
  const [loading, setLoading] = useState(true);

  const persistSession = useCallback((sessionToken, user, remember = true) => {
    storeSession(sessionToken, user, remember);
    if (sessionToken) setToken(sessionToken);
    if (user) setCurrentUser(user);
  }, []);

  useEffect(() => {
    let cancelled = false;
    const hydrate = async () => {
      try {
        const storedToken = localStorage.getItem('authToken') || sessionStorage.getItem('authToken');
        if (storedToken) {
          setToken(storedToken);
          const storedUser = readStoredUser();
          if (storedUser) setCurrentUser(storedUser);
          try {
            const refreshed = await api.getCurrentUser();
            if (!cancelled) persistSession(storedToken, refreshed);
          } catch (err) {
            // A 401/403 means the token is rejected by the server — the cached
            // session is invalid and must be dropped, not silently retained.
            if (!cancelled && (err.status === 401 || err.status === 403)) {
              localStorage.removeItem('authToken');
              localStorage.removeItem('currentUser');
              sessionStorage.removeItem('authToken');
              sessionStorage.removeItem('currentUser');
              setToken(null);
              setCurrentUser(null);
            } else {
              console.warn('Unable to refresh user session', err);
            }
          }
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    hydrate();
    return () => { cancelled = true; };
  }, [persistSession]);

  const login = async (username, password, { remember = true } = {}) => {
    const session = await api.loginUser(username, password);
    persistSession(session.token, session.user, remember);
    try {
      const refreshed = await api.getCurrentUser();
      persistSession(session.token, refreshed, remember);
      return refreshed;
    } catch (error) {
      console.warn('Failed to hydrate user after login', error);
      return session.user;
    }
  };

  const logout = () => {
    localStorage.removeItem('authToken');
    localStorage.removeItem('currentUser');
    sessionStorage.removeItem('authToken');
    sessionStorage.removeItem('currentUser');
    setToken(null);
    setCurrentUser(null);
  };

  const updateCurrentUser = async (updatedData) => {
    const nextUser = { ...(currentUser || {}), ...updatedData };
    storeSession(null, nextUser, !sessionStorage.getItem('authToken'));
    setCurrentUser(nextUser);
    return nextUser;
  };

  return (
    <AuthContext.Provider
      value={{
        currentUser,
        token,
        login,
        logout,
        updateCurrentUser,
        loadingAuth: loading,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export default AuthContext;
