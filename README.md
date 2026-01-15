# Panasonic Viera Control

Control Panasonic Viera Smart TVs (2019+ models) via network. Supports encrypted pairing protocol required by newer models.

## Features

- Encrypted pairing with PIN code authentication
- Full remote control (power, navigation, volume, channels, playback)
- Web-based remote control interface
- REST API for integration

## Requirements

- Node.js 14+
- Panasonic Viera TV (2019 or newer with network control enabled)
- TV and controller on the same network

## Installation

```bash
npm install
```

## Quick Start

1. Enable network control on your TV:
   - Menu → Network → Network Control Settings → Enable

2. Start the demo server:
```bash
TV_IP=192.168.1.100 npm run demo
```

3. Open http://localhost:3000 in your browser

4. Click "Request PIN Code" - a PIN will appear on your TV

5. Enter the PIN and click "Pair"

6. Use the remote control interface

## Library Usage

```javascript
const { VieraClient, VieraKeys } = require('./lib/viera');

const client = new VieraClient('192.168.1.100');

// Pairing (one-time setup)
async function pair() {
  // Step 1: Request PIN (displays on TV)
  const { challengeKey } = await client.requestPinCode('MyApp');

  // Step 2: User reads PIN from TV screen
  const pinCode = '1234'; // PIN shown on TV

  // Step 3: Authorize
  const { appId, encKey } = await client.authorize(pinCode, challengeKey);

  // Save appId and encKey for future use
  console.log('Credentials:', { appId, encKey });
}

// After pairing, use node-panasonic-viera for commands
const { Viera } = require('node-panasonic-viera');

async function control() {
  const viera = new Viera();
  await viera.connect('192.168.1.100', appId, encKey);

  // Send commands
  await viera.sendKey(VieraKeys.POWER);
  await viera.sendKey(VieraKeys.VOL_UP);
  await viera.setVolume(15);
}
```

## API Endpoints

| Endpoint | Method | Description |
|----------|--------|-------------|
| `/api/status` | GET | Check connection status |
| `/api/pair/request` | POST | Request PIN code (shows on TV) |
| `/api/pair/authorize` | POST | Authorize with PIN code |
| `/api/key/:key` | POST | Send remote key |
| `/api/volume` | GET | Get current volume |
| `/api/volume/:level` | POST | Set volume (0-100) |
| `/api/mute` | GET | Get mute status |
| `/api/keys` | GET | List available keys |

## Available Keys

```
POWER, INPUT, HDMI1-4
NUM_0-9, VOL_UP, VOL_DOWN, MUTE
CH_UP, CH_DOWN, UP, DOWN, LEFT, RIGHT, OK
BACK, EXIT, HOME, MENU, APPS, GUIDE, INFO
RED, GREEN, YELLOW, BLUE
PLAY, PAUSE, STOP, REW, FF, REC
NETFLIX, SUBTITLE, TEXT, 3D
```

## Project Structure

```
panasonic-viera-control/
├── lib/
│   └── viera.js          # Core library with pairing logic
├── demo/
│   ├── server.js         # Express demo server
│   └── public/
│       └── index.html    # Web remote UI
├── package.json
└── README.md
```

## How Pairing Works

Panasonic Viera TVs (2019+) use encrypted authentication:

1. Client sends `X_DisplayPinCode` request with device name
2. TV displays PIN and returns `X_ChallengeKey` (IV for encryption)
3. Client derives AES-128 key and HMAC-SHA256 key from challenge
4. Client encrypts PIN code and sends `X_RequestAuth`
5. TV returns encrypted `appId` and `encKey` for future requests

The key derivation algorithm was reverse-engineered from the homebridge-vieramatic project.

## Credits

- Key derivation based on [homebridge-vieramatic](https://github.com/AntonioMeireles/homebridge-vieramatic)
- Uses [node-panasonic-viera](https://www.npmjs.com/package/node-panasonic-viera) for command execution

## License

MIT
