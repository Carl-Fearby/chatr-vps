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
  const enable = await screen.findByText('Enable visitor alerts');
  expect(requestPermission).not.toHaveBeenCalled();
  fireEvent.click(enable);
  const disable = await screen.findByText('Turn off visitor alerts');
  expect(pushManager.subscribe).toHaveBeenCalledWith({ userVisibleOnly: true, applicationServerKey: 'key' });
  expect(fetch).toHaveBeenCalledWith('/api/admin/visitor-alerts', expect.objectContaining({ method: 'POST', body: JSON.stringify(device) }));
  fireEvent.click(disable);
  await screen.findByText('Enable visitor alerts');
  expect(fetch).toHaveBeenCalledWith('/api/admin/visitor-alerts', expect.objectContaining({ method: 'DELETE' }));
  expect(device.unsubscribe).toHaveBeenCalledTimes(1);
});

test('uses macOS permissions, sends a test and disables native alerts without web push', async () => {
  const bridge = jest.fn().mockResolvedValueOnce('undetermined').mockResolvedValueOnce('enabled')
    .mockResolvedValueOnce('enabled').mockResolvedValueOnce('disabled');
  window.chatrVisitorAlerts = bridge;
  global.fetch = jest.fn();
  try {
    render(<VisitorAlerts token="support" />);
    fireEvent.click(await screen.findByText('Enable Mac visitor alerts'));
    fireEvent.click(await screen.findByText('Test notification'));
    await screen.findByText('Test notification sent to macOS.');
    fireEvent.click(screen.getByText('Turn off Mac visitor alerts'));
    await screen.findByText('Enable Mac visitor alerts');
    expect(bridge.mock.calls.flat()).toEqual(['status', 'enable', 'test', 'disable']);
    expect(fetch).not.toHaveBeenCalled();
  } finally {
    delete window.chatrVisitorAlerts;
  }
});
