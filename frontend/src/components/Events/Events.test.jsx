import AuthCtx from '../../context/AuthContext';
import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import Events from './index';

// Mock AuthContext.
vi.mock('../../context/AuthContext', async () => {
  const React = await import('react');
  const ctx = React.createContext(null);
  return {
    __esModule: true,
    default: ctx,
  };
});

const mockAuthValue = {
  currentUser: { id: '1', username: 'tester', name: 'Tester', role: 'user' },
  token: 'fake-token',
  login: vi.fn(),
  logout: vi.fn(),
  updateCurrentUser: vi.fn(),
  loadingAuth: false,
};

// Mock the api client.
vi.mock('../../api/client', async () => ({
  __esModule: true,
  default: {
    getEvents: vi.fn().mockResolvedValue([
      { id: 'e1', title: 'Summer Car Meet', date: '2025-07-15', location: 'Chicago, IL', rsvpCount: 12, image: '' },
      { id: 'e2', title: 'Track Day', date: '2025-08-20', location: 'Road America, WI', rsvpCount: 5, image: '' },
    ]),
    getMyRsvps: vi.fn().mockResolvedValue([]),
    getEvent: vi.fn().mockResolvedValue(null),
  },
}));

const renderEvents = () => {
  const ctx = AuthCtx;
  return render(
    <ctx.Provider value={mockAuthValue}>
      <MemoryRouter>
        <Events />
      </MemoryRouter>
    </ctx.Provider>
  );
};

describe('Events component', () => {
  test('renders events page header', () => {
    renderEvents();
    expect(screen.getByRole('heading', { name: /car community events/i })).toBeInTheDocument();
  });

  test('renders calendar view', () => {
    renderEvents();
    expect(document.querySelector('.react-calendar')).toBeInTheDocument();
  });

  test('renders search/filter input', () => {
    renderEvents();
    expect(screen.getByPlaceholderText(/search by title or location/i)).toBeInTheDocument();
  });

  test('renders date filter select', () => {
    renderEvents();
    expect(screen.getByLabelText(/filter events by date range/i)).toBeInTheDocument();
  });

  test('typing in search updates the input value', async () => {
    renderEvents();
    const searchInput = screen.getByPlaceholderText(/search by title or location/i);
    await userEvent.type(searchInput, 'Summer');
    expect(searchInput).toHaveValue('Summer');
  });

  test('renders New Event button', () => {
    renderEvents();
    expect(screen.getByRole('button', { name: /new event/i })).toBeInTheDocument();
  });
});
