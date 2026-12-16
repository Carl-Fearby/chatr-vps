import type { Meta, StoryObj } from '@storybook/react-vite';
import { ChatStatus } from './ChatStatus';

export default { component: ChatStatus } satisfies Meta<typeof ChatStatus>;
type Story = StoryObj<typeof ChatStatus>;
export const Sent: Story = { args: { status: 'sent' } };
export const Delivered: Story = { args: { status: 'delivered' } };
export const Read: Story = { args: { status: 'read' } };
export const VisitorTyping: Story = { args: { status: 'typing' } };
