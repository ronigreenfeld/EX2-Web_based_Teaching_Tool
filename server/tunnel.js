const localtunnel = require('localtunnel');
const https = require('https');

const PORT = 3000;
let currentTunnel = null;
let reconnectTimer = null;
let pingTimer = null;

async function startTunnel() {
  if (currentTunnel) {
    try { currentTunnel.close(); } catch (e) {}
    currentTunnel = null;
  }
  if (pingTimer) clearInterval(pingTimer);

  try {
    console.log('Opening persistent tunnel for port ' + PORT + '...');
    const tunnel = await localtunnel({ port: PORT });
    currentTunnel = tunnel;
    console.log('TUNNEL_READY_URL: ' + tunnel.url);

    tunnel.on('close', () => {
      console.warn('Tunnel connection dropped. Reconnecting in 2 seconds...');
      scheduleReconnect();
    });

    tunnel.on('error', (err) => {
      console.warn('Tunnel encountered error:', err ? err.message : 'Unknown');
      scheduleReconnect();
    });

    // Send keep-alive request every 15s to keep the tunnel socket alive
    pingTimer = setInterval(() => {
      if (!currentTunnel || !currentTunnel.url) return;
      try {
        const req = https.get(currentTunnel.url + '/api/time', {
          headers: { 'Bypass-Tunnel-Reminder': 'true' }
        }, (res) => {
          res.resume();
        });
        req.on('error', () => {});
      } catch (e) {}
    }, 15000);

  } catch (err) {
    console.warn('Tunnel setup failed, retrying in 3 seconds:', err ? err.message : 'Unknown');
    scheduleReconnect();
  }
}

function scheduleReconnect() {
  if (reconnectTimer) clearTimeout(reconnectTimer);
  reconnectTimer = setTimeout(() => {
    startTunnel();
  }, 2000);
}

process.on('SIGINT', () => {
  if (currentTunnel) currentTunnel.close();
  process.exit(0);
});

process.on('SIGTERM', () => {
  if (currentTunnel) currentTunnel.close();
  process.exit(0);
});

startTunnel();

