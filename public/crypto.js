import { validVersion } from './records.js';

const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', { fatal: true });
export const randomBytes = size => crypto.getRandomValues(new Uint8Array(size));
export const b64 = bytes => btoa(Array.from(bytes, byte => String.fromCharCode(byte)).join(''))
  .replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
export const unb64 = text => Uint8Array.from(atob(text.replaceAll('-', '+').replaceAll('_', '/')),
  char => char.charCodeAt(0));
export const hash = async text => b64(new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(text))));
const importKey = bytes => crypto.subtle.importKey('raw', bytes, 'AES-GCM', false, ['encrypt', 'decrypt']);
const context = (...parts) => encoder.encode(JSON.stringify(['agenda-vault', 1, ...parts]));

async function passwordKey(password, salt) {
  const material = await crypto.subtle.importKey('raw', encoder.encode(password), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt: unb64(salt), iterations: 600000 },
    material, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

async function seal(key, clear, additionalData) {
  const iv = randomBytes(12);
  const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData }, key, clear);
  return { iv: b64(iv), data: b64(new Uint8Array(data)) };
}

function open(key, envelope, additionalData) {
  return crypto.subtle.decrypt({
    name: 'AES-GCM', iv: unb64(envelope.iv), additionalData,
  }, key, unb64(envelope.data));
}

export async function wrapPassword(owner, password, bundle) {
  const salt = b64(randomBytes(16));
  return { salt, ...await seal(await passwordKey(password, salt), bundle, context(owner, 'password')) };
}

export async function createVault(owner, password) {
  const bundle = randomBytes(64);
  const recovery = b64(randomBytes(32));
  try {
    return {
      recovery,
      passwordBox: await wrapPassword(owner, password, bundle),
      recoveryBox: await seal(await importKey(unb64(recovery)), bundle, context(owner, 'recovery')),
      proofHash: await hash(b64(bundle.slice(32))),
    };
  } finally {
    bundle.fill(0);
  }
}

export async function unlockVault(owner, credential, box, recovery = false, replacement) {
  const purpose = recovery ? 'recovery' : 'password';
  const wrappingKey = recovery ? await importKey(unb64(credential.trim())) : await passwordKey(credential, box.salt);
  const bundle = new Uint8Array(await open(wrappingKey, box, context(owner, purpose)));
  try {
    if (bundle.length !== 64) throw new Error('vault');
    return {
      key: await importKey(bundle.slice(0, 32)),
      proof: b64(bundle.slice(32)),
      passwordBox: replacement ? await wrapPassword(owner, replacement, bundle) : undefined,
    };
  } finally {
    bundle.fill(0);
  }
}

export async function encryptVersion(owner, key, version) {
  if (!validVersion(version)) throw new Error('record');
  return { id: version.id, v: 1,
    ...await seal(key, encoder.encode(JSON.stringify(version)), context(owner, 'revision', version.id)) };
}

export async function decryptVersion(owner, key, envelope) {
  if (envelope.v !== 1) throw new Error('record');
  const clear = await open(key, envelope, context(owner, 'revision', envelope.id));
  const version = JSON.parse(decoder.decode(clear));
  if (version.id !== envelope.id || !validVersion(version)) throw new Error('record');
  return version;
}
