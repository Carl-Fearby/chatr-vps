import type { Preview } from '@storybook/react-vite';
import '../src/app/globals.css';
import React from 'react';

// Load Font Awesome so icons render in all stories
const link = document.createElement('link');
link.rel = 'stylesheet';
link.href = '/assets/font-awesome/css/all.min.css';
document.head.appendChild(link);

// Storybook + Vite sometimes emit JSX that references React at runtime.
// Provide a global React to prevent "Can't find variable: React".
(globalThis as any).React = React;

const preview: Preview = {
  parameters: {
    controls: {
      matchers: {
        color: /(background|color)$/i,
        date: /Date$/i,
      },
    },
    backgrounds: {
      options: {
        dark: { name: 'dark', value: '#0f172a' },
        light: { name: 'light', value: '#f8fafc' },
        mid: { name: 'mid', value: '#1e293b' }
      }
    },
    layout: 'fullscreen',
  },

  globalTypes: {
    theme: {
      name: 'Theme',
      description: 'Global theme for components',
      toolbar: {
        icon: 'mirror',
        items: [
          { value: 'dark', title: 'Dark' },
          { value: 'light', title: 'Light' },
        ],
      },
    },
  },

  decorators: [
    (Story, context) => (
      <div data-theme={context.globals.theme} style={{ minHeight: '100vh' }}>
        <Story />
      </div>
    ),
  ],

  initialGlobals: {
    backgrounds: {
      value: 'dark'
    },
    theme: 'dark'
  }
};

export default preview;
