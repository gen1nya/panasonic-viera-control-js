/**
 * Demo server for Panasonic Viera TV Control
 * Provides REST API and web interface for TV control
 */

const express = require('express');
const path = require('path');
const fs = require('fs');
const { VieraClient, VieraKeys } = require('../lib/viera');
const { Viera } = require('node-panasonic-viera');

const app = express();
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

// Configuration
const CONFIG_FILE = path.join(__dirname, 'config.json');
const TV_IP = process.env.TV_IP || '192.168.1.100';

let vieraClient = new VieraClient(TV_IP);
let viera = null; // node-panasonic-viera instance for commands
let config = loadConfig();

function loadConfig() {
  try {
    if (fs.existsSync(CONFIG_FILE)) {
      return JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8'));
    }
  } catch (e) {
    console.error('Error loading config:', e.message);
  }
  return { appId: null, encKey: null };
}

function saveConfig(appId, encKey) {
  config = { appId, encKey };
  fs.writeFileSync(CONFIG_FILE, JSON.stringify(config, null, 2));
}

// API: Get status
app.get('/api/status', (req, res) => {
  res.json({
    configured: !!(config.appId && config.encKey),
    tvIp: TV_IP
  });
});

// API: Request PIN code display on TV
app.post('/api/pair/request', async (req, res) => {
  try {
    const deviceName = req.body.name || 'VieraRemote';
    const result = await vieraClient.requestPinCode(deviceName);
    res.json({ success: true, challengeKey: result.challengeKey });
  } catch (error) {
    res.json({ success: false, error: error.message });
  }
});

// API: Authorize with PIN
app.post('/api/pair/authorize', async (req, res) => {
  try {
    const { pinCode, challengeKey } = req.body;
    const result = await vieraClient.authorize(pinCode, challengeKey);
    saveConfig(result.appId, result.encKey);
    res.json({ success: true, appId: result.appId, message: 'Pairing successful!' });
  } catch (error) {
    res.json({ success: false, error: error.message });
  }
});

// API: Connect to TV
app.post('/api/connect', async (req, res) => {
  try {
    if (!config.appId || !config.encKey) {
      return res.json({ success: false, error: 'Not paired. Please pair first.' });
    }
    viera = new Viera();
    await viera.connect(TV_IP, config.appId, config.encKey);
    res.json({ success: true });
  } catch (error) {
    res.json({ success: false, error: error.message });
  }
});

// API: Send key
app.post('/api/key/:key', async (req, res) => {
  try {
    if (!viera) {
      viera = new Viera();
      await viera.connect(TV_IP, config.appId, config.encKey);
    }
    const keyName = req.params.key;
    const keyCode = VieraKeys[keyName];
    if (!keyCode) {
      return res.json({ success: false, error: `Unknown key: ${keyName}` });
    }
    await viera.sendKey(keyCode);
    res.json({ success: true });
  } catch (error) {
    viera = null;
    res.json({ success: false, error: error.message });
  }
});

// API: Get volume
app.get('/api/volume', async (req, res) => {
  try {
    if (!viera) {
      viera = new Viera();
      await viera.connect(TV_IP, config.appId, config.encKey);
    }
    const volume = await viera.getVolume();
    res.json({ success: true, volume });
  } catch (error) {
    res.json({ success: false, error: error.message });
  }
});

// API: Set volume
app.post('/api/volume/:level', async (req, res) => {
  try {
    if (!viera) {
      viera = new Viera();
      await viera.connect(TV_IP, config.appId, config.encKey);
    }
    const level = parseInt(req.params.level);
    await viera.setVolume(level);
    res.json({ success: true });
  } catch (error) {
    res.json({ success: false, error: error.message });
  }
});

// API: Get mute status
app.get('/api/mute', async (req, res) => {
  try {
    if (!viera) {
      viera = new Viera();
      await viera.connect(TV_IP, config.appId, config.encKey);
    }
    const muted = await viera.getMute();
    res.json({ success: true, muted });
  } catch (error) {
    res.json({ success: false, error: error.message });
  }
});

// API: List available keys
app.get('/api/keys', (req, res) => {
  res.json(Object.keys(VieraKeys));
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log(`Viera Remote Demo running on http://localhost:${PORT}`);
  console.log(`TV IP: ${TV_IP}`);
  console.log(`Configured: ${!!(config.appId && config.encKey)}`);
  console.log(`\nSet TV_IP environment variable to change target TV`);
});
