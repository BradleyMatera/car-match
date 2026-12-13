import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';

// Mock the api client so AuthProvider hydration doesn't hit the network.
vi.mock('./api/client', async () => ({
  __esModule: true,
  default: {
    getCurrentUser: vi.fn().mockRejectedValue(new Error('Not authenticated')),
    getEvents: vi.fn().mockResolvedValue([]),
    getSiteStats: vi.fn().mockResolvedValue({ users: 0, threads: 0, posts: 0, events: 0 }),
    getForumStats: vi.fn().mockResolvedValue([]),
    getForumCategories: vi.fn().mockResolvedValue([]),
    getThreadsByCategory: vi.fn().mockResolvedValue([]),
    getMyRsvps: vi.fn().mockResolvedValue([]),
    getUserEvents: vi.fn().mockResolvedValue([]),
    fetchMessages: vi.fn().mockResolvedValue([]),
    getBusinesses: vi.fn().mockResolvedValue([]),
    getListings: vi.fn().mockResolvedValue([]),
    decodeVin: vi.fn().mockResolvedValue({ decoded: {} }),
  },
}));

// Mock analytics so trackPageView is a no-op.
vi.mock('./utils/analytics', async () => ({
  trackPageView: vi.fn(),
}));

// Mutable auth value so individual tests can control auth state.
let mockAuthValue = {
  currentUser: null,
  token: null,
  login: vi.fn(),
  logout: vi.fn(),
  updateCurrentUser: vi.fn(),
  loadingAuth: false,
};

vi.mock('./context/AuthContext', async () => {
  const React = await import('react');
  const ctx = React.createContext(null);
  return {
    __esModule: true,
    default: ctx,
    AuthProvider: ({ children }) => React.createElement(ctx.Provider, { value: mockAuthValue }, children),
  };
});

// Import App AFTER mocks are set up.
import App from './App';

describe('App routing', () => {
  beforeEach(() => {
    localStorage.setItem('cm_design', 'v1');
  });

  afterEach(() => {
    localStorage.removeItem('cm_design');
    mockAuthValue = {
      currentUser: null,
      token: null,
      login: vi.fn(),
      logout: vi.fn(),
      updateCurrentUser: vi.fn(),
      loadingAuth: false,
    };
  });

  test('guests can browse Discover with sign-in links in nav', async () => {
    window.history.pushState({}, '', '/');
    render(<App />);
    await waitFor(() => expect(screen.getByRole('heading', { name: /home of automotive culture/i })).toBeInTheDocument());
    expect(screen.getByRole('link', { name: /sign in/i })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /^join$/i })).toBeInTheDocument();
    window.history.pushState({}, '', '/');
  });

  test('login page renders at /login when not authenticated', async () => {
    window.history.pushState({}, '', '/login');
    render(<App />);
    await waitFor(() => expect(screen.getByRole('heading', { name: /welcome back/i })).toBeInTheDocument());
    expect(screen.getByRole('button', { name: /sign in/i })).toBeInTheDocument();
    window.history.pushState({}, '', '/');
  });

  test('renders signup page at /signup when not authenticated', async () => {
    window.history.pushState({}, '', '/signup');
    render(<App />);
    await waitFor(() => expect(screen.getByRole('heading', { name: /create your account/i })).toBeInTheDocument());
    window.history.pushState({}, '', '/');
  });

  test('shows nav links when authenticated', async () => {
    mockAuthValue = {
      ...mockAuthValue,
      currentUser: { id: '1', username: 'tester', name: 'Tester', role: 'user' },
      token: 'fake-token',
    };
    render(<App />);
    await waitFor(() => expect(screen.getByText('Discover')).toBeInTheDocument());
    expect(screen.getAllByText('Events').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Forums').length).toBeGreaterThan(0);
    expect(screen.getByText('Logout')).toBeInTheDocument();
  });
});
