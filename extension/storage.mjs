function storageCall(method, argument) {
  return new Promise((resolve, reject) => {
    chrome.storage.local[method](argument, (result) => {
      const error = chrome.runtime.lastError;
      if (error) reject(new Error(error.message));
      else resolve(result);
    });
  });
}

export function getAccounts() {
  return storageCall('get', null);
}

export function saveAccounts(records) {
  return storageCall('set', records);
}

export function removeAccount(key) {
  return storageCall('remove', key);
}

export function createAccountId() {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join('-');
}
