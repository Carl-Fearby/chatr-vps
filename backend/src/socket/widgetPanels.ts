import type { Server, Socket } from 'socket.io';

type PanelSocket = { data: { widgetGuestId?: string; widgetOpen?: boolean } };

export function panelStates(sockets: PanelSocket[]) {
  const states = new Map<string, boolean | null>();
  for (const { data } of sockets) {
    const id = data.widgetGuestId;
    if (!id || states.get(id) === true) continue;
    // An older widget can be connected without reporting its panel state.
    if (data.widgetOpen === true || !states.has(id) || data.widgetOpen === undefined) {
      states.set(id, data.widgetOpen ?? null);
    }
  }
  return states;
}

export function registerWidgetPanel(io: Server, socket: Socket, guestId: string) {
  socket.data.widgetGuestId = guestId;
  socket.join('widget:guests');

  async function publish() {
    try {
      const tabs = await io.in(`widget:guest:${guestId}`).fetchSockets();
      const open = tabs.length ? panelStates(tabs).get(guestId) ?? null : false;
      io.to('widget:support').emit('widget:panel', { guestId, open });
    } catch (error) {
      console.error('Widget panel update failed', error);
    }
  }
  socket.on('widget:panel', (open: boolean) => {
    if (typeof open !== 'boolean' || open === socket.data.widgetOpen) return;
    socket.data.widgetOpen = open;
    void publish();
  });
  socket.on('disconnect', publish);
}
