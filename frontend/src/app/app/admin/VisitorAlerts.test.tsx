import { render, fireEvent, screen } from '@testing-library/react';
import VisitorAlerts from './VisitorAlerts';

jest.mock('@/lib/api', () => ({ getApiBase: () => '' }));

test('does not prompt on load, and registers and removes only the chosen device', async () => {
  const device = { endpoint: 'https://web.push.apple.com/device', unsubscribe: jest.fn().mockResolvedValue(true) };
  const pushManager = { getSubscription: jest.fn().mockResolvedValue(null), subscribe: jest.fn().mockResolvedValue(device) };
  const requestPermission = jest.fn().mockResolvedValue('granted');
  Object.defineProperty(navigator, 'serviceWorker', { configurable: true, value: {
    register: jest.fn(), ready: Promise.resolve({ pushManager }),
  } });
  Object.defineProperty(window, 'PushManager', { configurable: true, value: jest.fn() });
  Object.defineProperty(window, 'Notification', { configurable: true, value: { requestPermission } });
  global.fetch = jest.fn().mockResolvedValue({ ok: true, json: async () => ({ publicKey: 'key' }) });

  render(<VisitorAlerts token="support" />);
  const enable = await screen.findByText('Enable visitor notifications');
  expect(requestPermission).not.toHaveBeenCalled();
  fireEvent.click(enable);
  const disable = await screen.findByText('Turn off visitor notifications');
  expect(pushManager.subscribe).toHaveBeenCalledWith({ userVisibleOnly: true, applicationServerKey: 'key' });
  expect(fetch).toHaveBeenCalledWith('/api/admin/visitor-alerts', expect.objectContaining({ method: 'POST', body: JSON.stringify(device) }));
  fireEvent.click(disable);
  await screen.findByText('Enable visitor notifications');
  expect(fetch).toHaveBeenCalledWith('/api/admin/visitor-alerts', expect.objectContaining({ method: 'DELETE' }));
  expect(device.unsubscribe).toHaveBeenCalledTimes(1);
});

test('enables and disables native notifications with a single control', async () => {
  const bridge = jest.fn().mockResolvedValueOnce('undetermined').mockResolvedValueOnce('enabled')
    .mockResolvedValueOnce('disabled');
  window.chatrVisitorAlerts = bridge;
  global.fetch = jest.fn();
  try {
    render(<VisitorAlerts token="support" />);
    fireEvent.click(await screen.findByText('Enable notifications'));
    const disable = await screen.findByText('Turn off notifications');
    expect(screen.queryByRole('button', { name: 'Test notification' })).toBeNull();
    expect(screen.queryByText(/including with its window closed/)).toBeNull();
    fireEvent.click(disable);
    await screen.findByText('Enable notifications');
    expect(bridge.mock.calls.flat()).toEqual(['status', 'enable', 'disable']);
    expect(fetch).not.toHaveBeenCalled();
  } finally {
    delete window.chatrVisitorAlerts;
  }
});
