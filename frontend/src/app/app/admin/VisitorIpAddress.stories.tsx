import type { Meta, StoryObj } from '@storybook/react-vite';
import VisitorIpAddress from './VisitorIpAddress';

const meta = { component: VisitorIpAddress } satisfies Meta<typeof VisitorIpAddress>;
export default meta;
type Story = StoryObj<typeof meta>;

export const SharedAddress: Story = { args: { address: '192.0.2.10', matchesViewerIp: true } };
export const DifferentAddress: Story = { args: { address: '192.0.2.11', matchesViewerIp: false } };

export const ChatListWarning: Story = { args: { matchesViewerIp: true } };
export const ChatListWithoutWarning: Story = { args: { matchesViewerIp: false } };
