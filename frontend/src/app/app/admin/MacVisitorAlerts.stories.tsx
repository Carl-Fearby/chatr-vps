import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, fn } from 'storybook/test';
import type { MacAlertState } from '@/lib/macVisitorAlerts';
import MacVisitorAlerts from './MacVisitorAlerts';

const meta = { component: MacVisitorAlerts } satisfies Meta<typeof MacVisitorAlerts>;
export default meta;
type Story = StoryObj<typeof meta>;

const bridge = (state: MacAlertState) => fn(async (action: string): Promise<MacAlertState> =>
  action === 'enable' ? 'enabled' : action === 'disable' ? 'disabled' : state);

export const FirstUse: Story = {
  args: { bridge: bridge('undetermined') },
  play: async ({ canvas, userEvent, args }) => {
    await userEvent.click(await canvas.findByRole('button', { name: 'Enable notifications' }));
    await expect(args.bridge).toHaveBeenCalledWith('enable');
    await expect(await canvas.findByRole('button', { name: 'Turn off notifications' })).toBeVisible();
  },
};
export const Enabled: Story = { args: { bridge: bridge('enabled') } };
export const Disabled: Story = { args: { bridge: bridge('disabled') } };
export const Denied: Story = { args: { bridge: bridge('denied') } };
export const Quiet: Story = { args: { bridge: bridge('quiet') } };
