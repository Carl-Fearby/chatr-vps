import { render, screen } from '@testing-library/react';

jest.mock('@/contexts/ThemeContext', () => ({
  useTheme: () => ({ theme: 'dark', toggleTheme: jest.fn() }),
}));
jest.mock('@/components/ThemeToggle/ThemeToggle', () => ({ __esModule: true, default: () => <div data-testid="theme-toggle" /> }));

import WidgetDemoPage from './page';

describe('WidgetDemoPage', () => {
  it('should render without crashing', () => {
    render(<WidgetDemoPage />);
    expect(screen.getAllByText(/widget/i).length).toBeGreaterThan(0);
  });

  it('loads the widget script from the API host outside development', () => {
    render(<WidgetDemoPage />);
    const script = document.getElementById('chatr-widget-script') as HTMLScriptElement | null;
    expect(script).not.toBeNull();
    expect(script?.src).toMatch(/^https?:\/\/.+\/widget\/chatr\.js\?t=\d+$/);
  });
});
