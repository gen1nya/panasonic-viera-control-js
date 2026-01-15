/**
 * Panasonic Viera TV Control Library
 * Handles pairing and encrypted communication with Viera TVs (2019+ models)
 */

const crypto = require('crypto');
const http = require('http');

// HMAC key mask for Panasonic Viera authentication
const HMAC_KEY_MASK = Buffer.from(
  '15C95AC2B08AA7EB4E228F811E34D04FA54BA7DCAC9879FA8ACDA3FC244F3854',
  'hex'
);

class VieraClient {
  constructor(ip, port = 55000) {
    this.ip = ip;
    this.port = port;
    this.appId = null;
    this.encKey = null;
  }

  /**
   * Send SOAP request to TV
   */
  soapRequest(action, params) {
    return new Promise((resolve, reject) => {
      const body = `<?xml version="1.0" encoding="utf-8"?>
<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" s:encodingStyle="http://schemas.xmlsoap.org/soap/encoding/">
<s:Body>
<u:${action} xmlns:u="urn:panasonic-com:service:p00NetworkControl:1">${params}</u:${action}>
</s:Body>
</s:Envelope>`;

      const req = http.request({
        host: this.ip,
        port: this.port,
        path: '/nrc/control_0',
        method: 'POST',
        headers: {
          'Content-Type': 'text/xml; charset="utf-8"',
          'Content-Length': Buffer.byteLength(body),
          'SOAPAction': `"urn:panasonic-com:service:p00NetworkControl:1#${action}"`
        }
      }, (res) => {
        let data = '';
        res.on('data', chunk => data += chunk);
        res.on('end', () => resolve(data));
      });

      req.on('error', reject);
      req.write(body);
      req.end();
    });
  }

  /**
   * Derive encryption keys from challenge (IV)
   * This is the key derivation algorithm for Panasonic Viera encrypted pairing
   */
  deriveKeys(challenge) {
    const iv = Buffer.from(challenge, 'base64');

    // Derive AES key with bitwise NOT and byte reordering
    const key = Buffer.alloc(16);
    for (let i = 0; i < 16; i += 4) {
      key[i] = (~iv[i + 3]) & 0xFF;
      key[i + 1] = (~iv[i + 2]) & 0xFF;
      key[i + 2] = (~iv[i + 1]) & 0xFF;
      key[i + 3] = (~iv[i]) & 0xFF;
    }

    // Derive HMAC key using mask XOR with IV (different offsets per 4-byte group)
    const hmacKey = Buffer.alloc(32);
    for (let j = 0; j < 32; j += 4) {
      hmacKey[j] = HMAC_KEY_MASK[j] ^ iv[(j + 2) & 0xF];
      hmacKey[j + 1] = HMAC_KEY_MASK[j + 1] ^ iv[(j + 3) & 0xF];
      hmacKey[j + 2] = HMAC_KEY_MASK[j + 2] ^ iv[j & 0xF];
      hmacKey[j + 3] = HMAC_KEY_MASK[j + 3] ^ iv[(j + 1) & 0xF];
    }

    return { key, iv, hmacKey };
  }

  /**
   * Encrypt payload for authentication request
   */
  encryptPayload(data, key, iv, hmacKey) {
    const dataBuffer = Buffer.from(data, 'utf8');
    const header = Buffer.alloc(16);
    crypto.randomFillSync(header, 0, 12);
    header.writeUInt32BE(dataBuffer.length, 12);

    const payload = Buffer.concat([header, dataBuffer]);

    const cipher = crypto.createCipheriv('aes-128-cbc', key, iv);
    let encrypted = cipher.update(payload);
    encrypted = Buffer.concat([encrypted, cipher.final()]);

    const sig = crypto.createHmac('sha256', hmacKey).update(encrypted).digest();

    return Buffer.concat([encrypted, sig]).toString('base64');
  }

  /**
   * Decrypt payload from authentication response
   */
  decryptPayload(data, key, iv) {
    const buffer = Buffer.from(data, 'base64');
    const encrypted = buffer.slice(0, buffer.length - 32);

    const decipher = crypto.createDecipheriv('aes-128-cbc', key, iv);
    decipher.setAutoPadding(false);
    let decrypted = decipher.update(encrypted);
    decrypted = Buffer.concat([decrypted, decipher.final()]);

    const nullIdx = decrypted.indexOf(0, 16);
    return decrypted.toString('utf8', 16, nullIdx > 16 ? nullIdx : decrypted.length);
  }

  /**
   * Request PIN code display on TV (Step 1 of pairing)
   * @param {string} deviceName - Name to display on TV
   * @returns {Promise<{challengeKey: string}>}
   */
  async requestPinCode(deviceName = 'VieraRemote') {
    const result = await this.soapRequest(
      'X_DisplayPinCode',
      `<X_DeviceName>${deviceName}</X_DeviceName>`
    );

    const match = result.match(/<X_ChallengeKey>([^<]+)<\/X_ChallengeKey>/);
    if (!match) {
      throw new Error('No challenge key received from TV');
    }

    return { challengeKey: match[1] };
  }

  /**
   * Authorize with PIN code (Step 2 of pairing)
   * @param {string} pinCode - PIN code shown on TV
   * @param {string} challengeKey - Challenge key from requestPinCode
   * @returns {Promise<{appId: string, encKey: string}>}
   */
  async authorize(pinCode, challengeKey) {
    const { key, iv, hmacKey } = this.deriveKeys(challengeKey);
    const encAuthInfo = this.encryptPayload(
      `<X_PinCode>${pinCode}</X_PinCode>`,
      key, iv, hmacKey
    );

    const result = await this.soapRequest(
      'X_RequestAuth',
      `<X_AuthInfo>${encAuthInfo}</X_AuthInfo>`
    );

    const authMatch = result.match(/<X_AuthResult>([^<]+)<\/X_AuthResult>/);
    if (!authMatch) {
      const errorMatch = result.match(/<errorCode>(\d+)<\/errorCode>/);
      if (errorMatch) {
        const errors = { '401': 'Invalid action', '500': 'Action failed', '501': 'Wrong PIN' };
        throw new Error(errors[errorMatch[1]] || `Error ${errorMatch[1]}`);
      }
      throw new Error('Authorization failed');
    }

    const decrypted = this.decryptPayload(authMatch[1], key, iv);
    const appIdMatch = decrypted.match(/<X_ApplicationId>([^<]+)<\/X_ApplicationId>/);
    const encKeyMatch = decrypted.match(/<X_Keyword>([^<]+)<\/X_Keyword>/);

    if (!appIdMatch || !encKeyMatch) {
      throw new Error('Failed to extract credentials from response');
    }

    this.appId = appIdMatch[1];
    this.encKey = encKeyMatch[1];

    return { appId: this.appId, encKey: this.encKey };
  }

  /**
   * Set credentials (if already paired)
   */
  setCredentials(appId, encKey) {
    this.appId = appId;
    this.encKey = encKey;
  }

  /**
   * Get credentials
   */
  getCredentials() {
    return { appId: this.appId, encKey: this.encKey };
  }
}

// Key codes for remote control
const VieraKeys = {
  POWER: 'NRC_POWER-ONOFF',
  POWER_ON: 'NRC_TV-ONOFF',
  INPUT: 'NRC_CHG_INPUT-ONOFF',
  HDMI1: 'NRC_HDMI1-ONOFF',
  HDMI2: 'NRC_HDMI2-ONOFF',
  HDMI3: 'NRC_HDMI3-ONOFF',
  HDMI4: 'NRC_HDMI4-ONOFF',
  NUM_0: 'NRC_D0-ONOFF',
  NUM_1: 'NRC_D1-ONOFF',
  NUM_2: 'NRC_D2-ONOFF',
  NUM_3: 'NRC_D3-ONOFF',
  NUM_4: 'NRC_D4-ONOFF',
  NUM_5: 'NRC_D5-ONOFF',
  NUM_6: 'NRC_D6-ONOFF',
  NUM_7: 'NRC_D7-ONOFF',
  NUM_8: 'NRC_D8-ONOFF',
  NUM_9: 'NRC_D9-ONOFF',
  VOL_UP: 'NRC_VOLUP-ONOFF',
  VOL_DOWN: 'NRC_VOLDOWN-ONOFF',
  MUTE: 'NRC_MUTE-ONOFF',
  CH_UP: 'NRC_CH_UP-ONOFF',
  CH_DOWN: 'NRC_CH_DOWN-ONOFF',
  UP: 'NRC_UP-ONOFF',
  DOWN: 'NRC_DOWN-ONOFF',
  LEFT: 'NRC_LEFT-ONOFF',
  RIGHT: 'NRC_RIGHT-ONOFF',
  OK: 'NRC_ENTER-ONOFF',
  BACK: 'NRC_RETURN-ONOFF',
  EXIT: 'NRC_CANCEL-ONOFF',
  HOME: 'NRC_HOME-ONOFF',
  MENU: 'NRC_MENU-ONOFF',
  APPS: 'NRC_APPS-ONOFF',
  GUIDE: 'NRC_EPG-ONOFF',
  INFO: 'NRC_INFO-ONOFF',
  RED: 'NRC_RED-ONOFF',
  GREEN: 'NRC_GREEN-ONOFF',
  YELLOW: 'NRC_YELLOW-ONOFF',
  BLUE: 'NRC_BLUE-ONOFF',
  PLAY: 'NRC_PLAY-ONOFF',
  PAUSE: 'NRC_PAUSE-ONOFF',
  STOP: 'NRC_STOP-ONOFF',
  REW: 'NRC_REW-ONOFF',
  FF: 'NRC_FF-ONOFF',
  SKIP_PREV: 'NRC_SKIP_PREV-ONOFF',
  SKIP_NEXT: 'NRC_SKIP_NEXT-ONOFF',
  REC: 'NRC_REC-ONOFF',
  SUBTITLE: 'NRC_STTL-ONOFF',
  TEXT: 'NRC_TEXT-ONOFF',
  '3D': 'NRC_3D-ONOFF',
  NETFLIX: 'NRC_NETFLIX-ONOFF'
};

module.exports = { VieraClient, VieraKeys };
