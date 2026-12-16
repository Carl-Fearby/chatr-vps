const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { JSDOM } = require('jsdom');

for (const host of ['app.chatr-app.online', 'example.org']) {
  test('Mac visitor alert bridge on ' + host, async () => {
    const { window } = new JSDOM('', { url: 'https://' + host, runScripts: 'outside-only' });
    const calls = [];
    window.webkit = { messageHandlers: { visitors: { postMessage: async command => {
      calls.push(command);
      return 'enabled';
    } } } };
    window.eval(readFileSync(__dirname + '/visitor-alerts.js', 'utf8'));
    if (host === 'app.chatr-app.online') {
      assert.equal(await window.chatrVisitorAlerts('status'), 'enabled');
      await window.chatrVisitorAlerts('arrival');
      await window.chatrMessageAlert({ id: 'm1', guestId: 'g1', content: 'private' });
      assert.deepEqual(JSON.parse(JSON.stringify(calls)), ['status', 'arrival', { command: 'message', id: 'm1', guestId: 'g1' }]);
    } else {
      assert.equal(window.chatrVisitorAlerts, undefined);
    }
    window.close();
  });
}
