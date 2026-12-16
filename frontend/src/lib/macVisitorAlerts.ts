export type MacAlertState = 'undetermined' | 'enabled' | 'quiet' | 'denied' | 'disabled';
export type MacAlertBridge = (command: 'status' | 'enable' | 'disable' | 'arrival' | 'test') => Promise<MacAlertState>;

declare global {
  interface Window {
    chatrVisitorAlerts?: MacAlertBridge;
    chatrMessageAlert?: (notice: { id: string; guestId?: string }) => Promise<MacAlertState>;
  }
}
