import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import { EventEmitter } from 'events';
import AdminPage from './page';

jest.mock('@/lib/api', () => ({
  getApiBase: () => '',
}));

const mockSocket = new EventEmitter();
jest.mock('@/contexts/WebSocketContext', () => ({
  useWebSocket: () => ({ socket: mockSocket }),
}));

const mockContacts = [
  {
    id: 'guest-1',
    name: 'Sarah',
    location: { ipAddress: '192.0.2.10', matchesViewerIp: true },
    contactEmail: 'sarah@example.com',
    createdAt: '2026-03-27T10:00:00Z',
    hasConversation: true,
    totalMessages: 3,
    unreadCount: 2,
    firstMessage: { content: 'Hi, I need help with billing', createdAt: '2026-03-27T10:01:00Z' },
  },
  {
    id: 'guest-2',
    name: 'Anonymous',
    location: { ipAddress: '192.0.2.11', matchesViewerIp: false },
    widgetPanels: { 'guest-2': false, 'older-session': false },
    contactEmail: null,
    createdAt: '2026-03-27T11:00:00Z',
    hasConversation: false,
    totalMessages: 0,
    firstMessage: null,
  },
];

const mockMessages = {
  guest: { id: 'guest-1', displayName: 'Sarah', contactEmail: 'sarah@example.com' },
  messages: [
    {
      id: 'msg-1', content: 'Hi, I need help', type: 'text',
      senderId: 'guest-1', recipientId: 'support-1',
      createdAt: '2026-03-27T10:01:00Z',
      sender: { displayName: 'Sarah', isGuest: true, isSupport: false },
    },
    {
      id: 'msg-2', content: 'Sure, how can I assist?', type: 'text',
      senderId: 'support-1', recipientId: 'guest-1',
      createdAt: '2026-03-27T10:02:00Z',
      sender: { displayName: 'Agent', isGuest: false, isSupport: true },
    },
  ],
};

function mockResponse(body: unknown, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
    text: async () => JSON.stringify(body),
  };
}

beforeEach(() => {
  jest.clearAllMocks();
  window.history.replaceState({}, '', '/');

  Storage.prototype.getItem = jest.fn((key: string) => {
    if (key === 'token') return 'test-token';
    return null;
  });

  global.fetch = jest.fn(async (url: string | URL | Request) => {
    const u = String(url);
    if (u.includes('/messages')) {
      return mockResponse(mockMessages);
    }
    if (u.includes('/widget-contacts')) {
      return mockResponse(mockContacts);
    }
    return mockResponse({});
  }) as unknown as typeof fetch;
});

describe('AdminPage', () => {
  it('renders empty state when API returns empty array', async () => {
    global.fetch = jest.fn(async () =>
      mockResponse([], 200)
    ) as unknown as typeof fetch;

    await act(async () => { render(<AdminPage />); });
    await waitFor(() => {
      expect(screen.getByText('No live visitors yet')).toBeInTheDocument();
    });
  });

  it('renders error state when API returns 403', async () => {
    global.fetch = jest.fn(async () =>
      mockResponse({ error: 'Support access required' }, 403)
    ) as unknown as typeof fetch;

    await act(async () => { render(<AdminPage />); });
    await waitFor(() => {
      expect(screen.getByText(/Support access required/)).toBeInTheDocument();
    });
  });

  it('renders contact cards when API returns contacts', async () => {
    await act(async () => { render(<AdminPage />); });
    await waitFor(() => {
      expect(screen.getByText('Sarah')).toBeInTheDocument();
      expect(screen.getByText('Anonymous')).toBeInTheDocument();
    });
    expect(screen.getByText('sarah@example.com')).toBeInTheDocument();
    expect(screen.getByText('3 messages')).toBeInTheDocument();
    expect(screen.getByText('2 unread')).toBeInTheDocument();
    expect(screen.getByText('No conversation')).toBeInTheDocument();
    expect(screen.getByText('Hi, I need help with billing')).toBeInTheDocument();
  });

  it('highlights unread visitor cards and clears the cue after opening the chat', async () => {
    await act(async () => { render(<AdminPage />); });
    const badge = await screen.findByText('2 unread');
    const card = badge.closest('div[class*="cardMeta"]')?.parentElement;
    expect(card?.className).toMatch(/unread/);

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Open chat with Sarah' }));
    });

    await waitFor(() => {
      expect(screen.queryByText('2 unread')).toBeNull();
    });
  });

  it('increments unread count for a new message on an unselected visitor', async () => {
    await act(async () => { render(<AdminPage />); });
    expect(await screen.findByText('2 unread')).toBeVisible();
    act(() => {
      mockSocket.emit('widget:message:new', { id: 'msg-new', guestId: 'guest-1' });
    });
    expect(screen.getByText('3 unread')).toBeVisible();
  });

  it('marks a new visitor message as read while its chat is open', async () => {
    await act(async () => { render(<AdminPage />); });
    await waitFor(() => {
      expect(screen.getByText('Sarah')).toBeInTheDocument();
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Open chat with Sarah' }));
    });
    (global.fetch as jest.Mock).mockClear();
    act(() => {
      mockSocket.emit('message:received', {
        id: 'msg-live', senderId: 'guest-1', recipientId: 'support-1',
        content: 'New question', type: 'text', timestamp: '2026-03-27T10:05:00Z', senderIsGuest: true,
      });
    });
    await waitFor(() => {
      expect(global.fetch).toHaveBeenCalledWith(
        expect.stringContaining('/widget-contacts/guest-1/read'),
        expect.objectContaining({ method: 'POST' })
      );
    });
  });

  it('shows a grouped anonymous visitor typing before selection and keeps open panels across sessions', async () => {
    await act(async () => { render(<AdminPage />); });
    expect(await screen.findByText('Widget closed')).toBeVisible();
    act(() => {
      mockSocket.emit('widget:panel', { guestId: 'older-session', open: true });
      mockSocket.emit('widget:typing', { userId: 'older-session', isTyping: true });
    });
    expect(screen.getByText('Widget open')).toBeVisible();
    expect(screen.getByText('Visitor is typing…')).toBeVisible();

    await act(async () => { fireEvent.click(screen.getByText('Anonymous')); });
    expect(screen.getAllByText('Visitor is typing…')).toHaveLength(2);
    act(() => {
      mockSocket.emit('widget:panel', { guestId: 'guest-2', open: false });
      mockSocket.emit('widget:typing', { userId: 'older-session', isTyping: false });
    });
    expect(screen.getAllByText('Widget open')).toHaveLength(2);
    expect(screen.queryByText('Visitor is typing…')).toBeNull();
    act(() => { mockSocket.emit('widget:panel', { guestId: 'older-session', open: false }); });
    expect(screen.getAllByText('Widget closed')).toHaveLength(2);
  });

  it('shows live draft text from the widget and clears it when typing stops', async () => {
    await act(async () => { render(<AdminPage />); });
    await waitFor(() => {
      expect(screen.getByText('Anonymous')).toBeInTheDocument();
    });
    act(() => {
      mockSocket.emit('widget:typing', { userId: 'guest-2', isTyping: true, text: 'Can you help with my order' });
    });
    expect(screen.queryByText('Can you help with my order')).toBeNull();

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Open chat with Anonymous' }));
    });
    expect(await screen.findByText('Can you help with my order')).toBeVisible();
    expect(screen.getByText('Draft')).toBeVisible();

    act(() => {
      mockSocket.emit('widget:typing', { userId: 'guest-2', isTyping: true, text: 'Can you help with my order?' });
    });
    expect(screen.getByText('Can you help with my order?')).toBeVisible();
    expect(screen.queryByText('Can you help with my order')).toBeNull();

    act(() => {
      mockSocket.emit('widget:typing', { userId: 'guest-2', isTyping: false });
    });
    expect(screen.queryByText('Can you help with my order?')).toBeNull();
  });

  it('marks matching visitors in the list before selection and beside their IP in the details', async () => {
    const label = { name: 'This visitor shares your IP address' };
    await act(async () => { render(<AdminPage />); });
    const listWarning = await screen.findByRole('img', label);
    expect(listWarning.parentElement).toContainElement(screen.getByText('Sarah'));
    fireEvent.click(screen.getByRole('button', { name: 'Open chat with Sarah' }));
    expect(await screen.findByText('192.0.2.10')).toContainElement(screen.getAllByRole('img', label)[1]);
    fireEvent.click(screen.getByRole('button', { name: 'Open chat with Anonymous' }));
    expect(await screen.findByText('192.0.2.11')).toBeVisible();
    expect(screen.getAllByRole('img', label)).toEqual([listWarning]);
  });

  it('waits for the latest startup snapshot and keeps visitors during a failed refresh', async () => {
    const replies: ((value: ReturnType<typeof mockResponse>) => void)[] = [];
    const originalFetch = global.fetch;
    global.fetch = jest.fn((url: RequestInfo | URL, options?: RequestInit) => String(url).includes('/widget-contacts')
      ? new Promise<ReturnType<typeof mockResponse>>(resolve => replies.push(resolve))
      : originalFetch(url, options)) as unknown as typeof fetch;
    await act(async () => { render(<AdminPage />); });
    expect(global.fetch).toHaveBeenCalledWith('/api/admin/widget-contacts?view=summary', expect.anything());
    act(() => { mockSocket.emit('socket:ready'); });
    await act(async () => { replies[0](mockResponse([])); });
    expect(screen.getByText('Loading contacts…')).toBeVisible();
    expect(screen.queryByText('active')).toBeNull();
    expect(screen.queryByText('No live visitors yet')).toBeNull();
    await act(async () => { replies[1](mockResponse([{ ...mockContacts[0], online: true }])); });
    expect(screen.getByText('Sarah')).toBeVisible();
    expect(screen.getByText('active')).toHaveTextContent('1 active');
    act(() => { mockSocket.emit('widget:visitor:new'); });
    await act(async () => { replies[2](mockResponse({}, 503)); });
    expect(screen.getByText('Sarah')).toBeVisible();
  });

  it('clicking a contact calls the messages endpoint', async () => {
    await act(async () => { render(<AdminPage />); });
    await waitFor(() => {
      expect(screen.getByText('Sarah')).toBeInTheDocument();
    });

    await act(async () => {
      fireEvent.click(screen.getByText('Sarah'));
    });

    await waitFor(() => {
      expect(global.fetch).toHaveBeenCalledWith(
        expect.stringContaining('/widget-contacts/guest-1/messages'),
        expect.anything()
      );
      expect(window.location.search).toContain('guestId=guest-1');
    });
  });

  it('restores the open chat and shows an active draft after refresh', async () => {
    window.history.replaceState({}, '', '/app/admin?guestId=guest-1');
    const originalFetch = global.fetch;
    global.fetch = jest.fn(async (url: RequestInfo | URL, options?: RequestInit) => {
      if (String(url).includes('/messages')) {
        return mockResponse({ ...mockMessages, draft: 'Half typed message' });
      }
      return originalFetch(url, options);
    }) as unknown as typeof fetch;

    await act(async () => { render(<AdminPage />); });

    expect(await screen.findByText('Half typed message')).toBeVisible();
    expect(screen.getByText('Draft')).toBeVisible();
  });

  it('renders messages after selecting a contact', async () => {
    await act(async () => { render(<AdminPage />); });
    await waitFor(() => {
      expect(screen.getByText('Sarah')).toBeInTheDocument();
    });

    await act(async () => {
      fireEvent.click(screen.getByText('Sarah'));
    });

    await waitFor(() => {
      expect(screen.getByText('Hi, I need help')).toBeInTheDocument();
      expect(screen.getByText('Sure, how can I assist?')).toBeInTheDocument();
    });
  });

  it('opens the archive view and shows read-only conversation history', async () => {
    const originalFetch = global.fetch;
    global.fetch = jest.fn(async (url: RequestInfo | URL, options?: RequestInit) => {
      const u = String(url);
      if (u.includes('/messages')) {
        return mockResponse({ ...mockMessages, guest: { ...mockMessages.guest, widgetContext: { archivedAt: '2026-12-16T10:00:00.000Z' } } });
      }
      if (u.includes('archived=1')) {
        return mockResponse([{
          ...mockContacts[0],
          archived: true,
          archivedAt: '2026-12-16T10:00:00.000Z',
          unreadCount: 0,
        }]);
      }
      return originalFetch(url, options);
    }) as unknown as typeof fetch;

    await act(async () => { render(<AdminPage />); });
    expect(await screen.findByText('Sarah')).toBeVisible();

    await act(async () => {
      fireEvent.click(screen.getByRole('tab', { name: /archive/i }));
    });

    await waitFor(() => {
      expect(global.fetch).toHaveBeenCalledWith(
        expect.stringContaining('/widget-contacts?archived=1&view=summary'),
        expect.anything()
      );
    });
    expect(await screen.findByRole('tab', { name: /archive/i })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByText(/^Archived /)).toBeVisible();

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Open chat with Sarah' }));
    });
    expect(await screen.findByText('Archived conversation')).toBeVisible();
    expect(screen.getByText('Restore to live')).toBeVisible();
    expect(screen.queryByPlaceholderText('Type a reply…')).toBeNull();
    expect(screen.getByText('Hi, I need help')).toBeVisible();
  });

  it('archives a conversation from the live workspace', async () => {
    const originalFetch = global.fetch;
    global.fetch = jest.fn(async (url: RequestInfo | URL, options?: RequestInit) => {
      if (String(url).includes('/archive')) {
        return mockResponse({ success: true, archived: true, guestIds: ['guest-1'] });
      }
      return originalFetch(url, options);
    }) as unknown as typeof fetch;

    await act(async () => { render(<AdminPage />); });
    await waitFor(() => {
      expect(screen.getByText('Sarah')).toBeInTheDocument();
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Open chat with Sarah' }));
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /^Archive$/ }));
    });

    await waitFor(() => {
      expect(global.fetch).toHaveBeenCalledWith(
        expect.stringContaining('/widget-contacts/guest-1/archive'),
        expect.objectContaining({
          method: 'PATCH',
          body: JSON.stringify({ archived: true }),
        })
      );
    });
    expect(screen.queryByText('Sarah')).toBeNull();
  });

  it('filters archived conversations by search text', async () => {
    const originalFetch = global.fetch;
    global.fetch = jest.fn(async (url: RequestInfo | URL, options?: RequestInit) => {
      if (String(url).includes('archived=1')) {
        return mockResponse([
          { ...mockContacts[0], archived: true, archivedAt: '2026-12-16T10:00:00.000Z', unreadCount: 0 },
          { ...mockContacts[1], id: 'guest-9', name: 'Daniel', archived: true, archivedAt: '2026-12-16T09:00:00.000Z', unreadCount: 0 },
        ]);
      }
      return originalFetch(url, options);
    }) as unknown as typeof fetch;

    await act(async () => { render(<AdminPage />); });
    await screen.findByText('Sarah');
    await act(async () => {
      fireEvent.click(screen.getByRole('tab', { name: /archive/i }));
    });
    expect(await screen.findByText('Daniel')).toBeVisible();

    fireEvent.change(screen.getByLabelText('Search archived conversations'), { target: { value: 'dan' } });
    expect(screen.queryByText('Sarah')).toBeNull();
    expect(screen.getByText('Daniel')).toBeVisible();
  });

  it('opens and saves offline auto-reply settings', async () => {
    const originalFetch = global.fetch;
    global.fetch = jest.fn(async (url: RequestInfo | URL, options?: RequestInit) => {
      if (String(url).includes('/api/admin/auto-reply')) {
        if (options?.method === 'PUT') return mockResponse({ enabled: true, message: 'We will reply soon.' });
        return mockResponse({ enabled: true, message: 'Thanks, we are offline right now.' });
      }
      return originalFetch(url, options);
    }) as unknown as typeof fetch;

    await act(async () => { render(<AdminPage />); });
    await waitFor(() => expect(screen.getByText('Sarah')).toBeInTheDocument());
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Auto-reply settings' }));
    });
    expect(await screen.findByRole('dialog', { name: 'Offline auto-reply' })).toBeVisible();
    const textarea = screen.getByLabelText('Auto-reply message');
    expect(textarea).toHaveValue('Thanks, we are offline right now.');

    fireEvent.change(textarea, { target: { value: 'We will reply soon.' } });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Save auto-reply' }));
    });

    await waitFor(() => {
      expect(global.fetch).toHaveBeenCalledWith(
        expect.stringContaining('/api/admin/auto-reply'),
        expect.objectContaining({
          method: 'PUT',
          body: JSON.stringify({ enabled: true, message: 'We will reply soon.' }),
        })
      );
    });
    expect(await screen.findByText('Auto-reply settings saved.')).toBeVisible();
  });

  it('navigates between list, chat, and details panels on mobile', async () => {
    const { container } = await act(async () => render(<AdminPage />));
    const root = () => container.querySelector('[data-mobile-panel]');
    expect(root()).toHaveAttribute('data-mobile-panel', 'list');

    await waitFor(() => {
      expect(screen.getByText('Sarah')).toBeInTheDocument();
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Open chat with Sarah' }));
    });
    expect(root()).toHaveAttribute('data-mobile-panel', 'chat');

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Show visitor details' }));
    });
    expect(root()).toHaveAttribute('data-mobile-panel', 'details');

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Back to conversation' }));
    });
    expect(root()).toHaveAttribute('data-mobile-panel', 'chat');

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Back to visitors' }));
    });
    expect(root()).toHaveAttribute('data-mobile-panel', 'list');
  });

  it('delete button calls the delete endpoint', async () => {
    window.confirm = jest.fn(() => true);

    await act(async () => { render(<AdminPage />); });
    await waitFor(() => {
      expect(screen.getByText('Sarah')).toBeInTheDocument();
    });

    const deleteButtons = screen.getAllByTitle('Delete contact');
    await act(async () => {
      fireEvent.click(deleteButtons[0]);
    });

    expect(global.fetch).toHaveBeenCalledWith(
      expect.stringContaining('/widget-contacts/guest-1'),
      expect.objectContaining({ method: 'DELETE' })
    );
  });

  it('resize divider is present in the DOM', async () => {
    const { container } = await act(async () => render(<AdminPage />));
    await waitFor(() => {
      expect(screen.getByText('Sarah')).toBeInTheDocument();
    });
    const divider = container.querySelector('[class*="divider"]');
    expect(divider).toBeInTheDocument();
  });

  it('shows placeholder when no contact is selected', async () => {
    await act(async () => { render(<AdminPage />); });
    await waitFor(() => {
      expect(screen.getByText('Select a contact to open the live chat')).toBeInTheDocument();
    });
  });
});
