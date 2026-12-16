import type { Meta, StoryObj } from '@storybook/react-vite';
import { WidgetPanelStatus } from './ChatStatus';

const meta = { component: WidgetPanelStatus } satisfies Meta<typeof WidgetPanelStatus>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Open: Story = { args: { panels: { visitor: true } } };
export const Closed: Story = { args: { panels: { visitor: false } } };
export const Unavailable: Story = { args: { panels: { visitor: null } } };
