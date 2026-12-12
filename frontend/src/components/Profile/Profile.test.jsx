import AuthCtx from '../../context/AuthContext';
import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import Profile from './index';

// Mock AuthContext.
vi.mock('../../context/AuthContext', async () => {
  const React = await import('react');
  const ctx = React.createContext(null);
  return {
    __esModule: true,
    default: ctx,
  };
});

const mockUser = {
  id: '1',
  username: 'tester',
  name: 'Test User',
  displayTag: 'TestUser',
  email: 'test@example.com',
  gender: 'male',
  bio: 'Car enthusiast',
  premiumStatus: false,
  role: 'user',
  location: { city: 'Chicago', state: 'IL' },
  carInterests: ['Muscle Cars'],
  cars: [],
  preferences: { notifications: {}, privacy: {}, display: {}, connections: {} },
};

const mockAuthValue = {
  currentUser: mockUser,
  token: 'fake-token',
  login: vi.fn(),
  logout: vi.fn(),
  updateCurrentUser: vi.fn().mockResolvedValue(mockUser),
  loadingAuth: false,
};

// Mock the api client — factory must not reference outer variables that aren't
// initialized at hoist time, so we use plain static return values.
vi.mock('../../api/client', async () => ({
  __esModule: true,
  default: {
    getUserEvents: vi.fn().mockResolvedValue([]),
    getMyRsvps: vi.fn().mockResolvedValue([]),
    fetchMessages: vi.fn().mockResolvedValue([]),
    updateUser: vi.fn().mockResolvedValue({ user: { id: '1', username: 'tester' } }),
    deleteUser: vi.fn().mockResolvedValue({}),
  },
}));

const renderProfile = () => {
  const ctx = AuthCtx;
  return render(
    <ctx.Provider value={mockAuthValue}>
      <MemoryRouter>
        <Profile />
      </MemoryRouter>
    </ctx.Provider>
  );
};

describe('Profile component', () => {
  test('renders profile page with tabs', async () => {
    renderProfile();
    await waitFor(() => expect(screen.getByRole('button', { name: /profile/i })).toBeInTheDocument());
    expect(screen.getByRole('button', { name: /garage/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /events/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /settings/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /messages/i })).toBeInTheDocument();
  });

  test('default tab shows profile info with user name', async () => {
    renderProfile();
    await waitFor(() => expect(screen.getByText(/test user/i)).toBeInTheDocument());
  });

  test('clicking Garage tab shows garage section', async () => {
    renderProfile();
    await waitFor(() => expect(screen.getByRole('button', { name: /garage/i })).toBeInTheDocument());
    await userEvent.click(screen.getByRole('button', { name: /^garage$/i }));
    await waitFor(() => expect(screen.getByRole('heading', { name: /my garage/i })).toBeInTheDocument());
  });

  test('garage section shows empty state when no vehicles', async () => {
    renderProfile();
    await waitFor(() => expect(screen.getByRole('button', { name: /garage/i })).toBeInTheDocument());
    await userEvent.click(screen.getByRole('button', { name: /^garage$/i }));
    await waitFor(() => expect(screen.getByText(/no vehicles in your garage/i)).toBeInTheDocument());
  });

  test('clicking Settings tab shows settings section', async () => {
    renderProfile();
    await waitFor(() => expect(screen.getByRole('button', { name: /settings/i })).toBeInTheDocument());
    await userEvent.click(screen.getByRole('button', { name: /^settings$/i }));
    await waitFor(() => expect(screen.getByText(/edit settings/i)).toBeInTheDocument());
  });

  test('settings tab shows preferences section', async () => {
    renderProfile();
    await waitFor(() => expect(screen.getByRole('button', { name: /settings/i })).toBeInTheDocument());
    await userEvent.click(screen.getByRole('button', { name: /^settings$/i }));
    await waitFor(() => expect(screen.getByRole('heading', { name: /preferences/i })).toBeInTheDocument());
  });
});
