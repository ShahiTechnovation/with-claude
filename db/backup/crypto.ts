/**
 * ENCRYPTING A BACKUP SO THAT ONLY AN OFFLINE KEY CAN READ IT.
 *
 * The nightly job runs on Vercel and writes to a Blob store whose files are
 * served to anyone holding the URL. So the job gets a PUBLIC key only (it is
 * committed, in `recipients.ts`), and the private key that opens a backup is
 * kept offline by the operator. Nothing that runs in production, and nothing
 * in this repository, can decrypt a backup.
 *
 * Node's own crypto, no dependency: X25519 key agreement, HKDF-SHA256 and
 * AES-256-GCM.
 *
 *   data key     32 random bytes per backup; the body is AES-256-GCM under it
 *   per key      an ephemeral X25519 pair; the shared secret with the
 *                recipient's public key goes through HKDF (salt: ephemeral
 *                public key || recipient public key) to a key that wraps the
 *                data key with AES-256-GCM. More than one recipient is
 *                allowed, so a second custodian's key can be added later.
 *
 * The file, byte for byte:
 *
 *   "WCDBBAK1"   8 bytes, format and version
 *   N            4 bytes, big-endian length of the header
 *   header       N bytes of JSON: { alg, nonce, recipients: [{ keyId,
 *                ephemeral, nonce, wrapped }] }, base64 values
 *   body         ciphertext then the 16-byte GCM tag
 *
 * The first 12 + N bytes are the body's additional authenticated data, so a
 * changed header fails decryption like a changed body does.
 *
 * A key id is the first 16 hex characters of SHA-256 over the raw 32-byte
 * public key. It names a key; it is not a secret.
 */
import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createPrivateKey,
  createPublicKey,
  diffieHellman,
  generateKeyPairSync,
  hkdfSync,
  randomBytes,
  type KeyObject,
} from 'node:crypto';

export const MAGIC = Buffer.from('WCDBBAK1', 'ascii');
export const ALGORITHM = 'X25519-HKDF-SHA256+A256GCM';
const WRAP_INFO = Buffer.from('with-claude db backup v1: key wrap', 'utf8');
const TAG_BYTES = 16;

interface RecipientStanza {
  keyId: string;
  ephemeral: string;
  nonce: string;
  wrapped: string;
}

export interface EnvelopeHeader {
  alg: typeof ALGORITHM;
  nonce: string;
  recipients: RecipientStanza[];
}

function rawPublicKey(key: KeyObject): Buffer {
  const jwk = key.export({ format: 'jwk' });
  if (jwk.kty !== 'OKP' || jwk.crv !== 'X25519' || !jwk.x) {
    throw new Error('Backup keys are X25519 keys.');
  }
  return Buffer.from(jwk.x, 'base64url');
}

function idOf(raw: Buffer): string {
  return createHash('sha256').update(raw).digest('hex').slice(0, 16);
}

function wrappingKey(shared: Buffer, ephemeral: Buffer, recipient: Buffer): Buffer {
  return Buffer.from(
    hkdfSync('sha256', shared, Buffer.concat([ephemeral, recipient]), WRAP_INFO, 32),
  );
}

function seal(key: Buffer, nonce: Buffer, plaintext: Buffer, aad?: Buffer): Buffer {
  const cipher = createCipheriv('aes-256-gcm', key, nonce);
  if (aad) cipher.setAAD(aad);
  return Buffer.concat([cipher.update(plaintext), cipher.final(), cipher.getAuthTag()]);
}

function open(key: Buffer, nonce: Buffer, sealed: Buffer, aad?: Buffer): Buffer {
  if (sealed.length < TAG_BYTES) throw new Error('The backup is truncated.');
  const decipher = createDecipheriv('aes-256-gcm', key, nonce);
  if (aad) decipher.setAAD(aad);
  decipher.setAuthTag(sealed.subarray(sealed.length - TAG_BYTES));
  try {
    return Buffer.concat([
      decipher.update(sealed.subarray(0, sealed.length - TAG_BYTES)),
      decipher.final(),
    ]);
  } catch {
    throw new Error(
      'The backup failed its integrity check: it was changed or damaged after it was written.',
    );
  }
}

/** An X25519 public key from PEM. Anything else is refused. */
export function publicKeyFromPem(pem: string): KeyObject {
  const key = createPublicKey(pem);
  if (key.asymmetricKeyType !== 'x25519') throw new Error('Backup keys are X25519 keys.');
  return key;
}

/** An X25519 private key from PEM, encrypted with a passphrase or not. */
export function privateKeyFromPem(pem: string, passphrase?: string): KeyObject {
  const key = createPrivateKey(passphrase === undefined ? pem : { key: pem, passphrase });
  if (key.asymmetricKeyType !== 'x25519') throw new Error('Backup keys are X25519 keys.');
  return key;
}

export function keyIdOf(key: KeyObject): string {
  return idOf(rawPublicKey(key.type === 'private' ? createPublicKey(key) : key));
}

/** A new key pair. The caller decides where the private half goes, and it is never this repository. */
export function generateBackupKeyPair(): {
  publicKeyPem: string;
  privateKey: KeyObject;
  keyId: string;
} {
  const { publicKey, privateKey } = generateKeyPairSync('x25519');
  return {
    publicKeyPem: publicKey.export({ type: 'spki', format: 'pem' }).toString(),
    privateKey,
    keyId: keyIdOf(publicKey),
  };
}

export function encryptBackup(plaintext: Buffer, recipients: readonly KeyObject[]): Buffer {
  if (recipients.length === 0) throw new Error('A backup needs at least one recipient key.');

  const dataKey = randomBytes(32);
  const stanzas = recipients.map((recipient): RecipientStanza => {
    const recipientRaw = rawPublicKey(recipient);
    const ephemeral = generateKeyPairSync('x25519');
    const ephemeralRaw = rawPublicKey(ephemeral.publicKey);
    const shared = diffieHellman({ privateKey: ephemeral.privateKey, publicKey: recipient });
    const nonce = randomBytes(12);
    const wrapped = seal(wrappingKey(shared, ephemeralRaw, recipientRaw), nonce, dataKey);
    return {
      keyId: idOf(recipientRaw),
      ephemeral: ephemeralRaw.toString('base64'),
      nonce: nonce.toString('base64'),
      wrapped: wrapped.toString('base64'),
    };
  });

  const nonce = randomBytes(12);
  const header: EnvelopeHeader = {
    alg: ALGORITHM,
    nonce: nonce.toString('base64'),
    recipients: stanzas,
  };
  const headerBytes = Buffer.from(JSON.stringify(header), 'utf8');
  const length = Buffer.alloc(4);
  length.writeUInt32BE(headerBytes.length);
  const prefix = Buffer.concat([MAGIC, length, headerBytes]);

  return Buffer.concat([prefix, seal(dataKey, nonce, plaintext, prefix)]);
}

/** The header of an encrypted backup, read without any key. */
export function readEnvelope(file: Buffer): {
  header: EnvelopeHeader;
  prefix: Buffer;
  body: Buffer;
} {
  if (file.length < MAGIC.length + 4 || !file.subarray(0, MAGIC.length).equals(MAGIC)) {
    throw new Error('Not an encrypted with-claude database backup.');
  }
  const length = file.readUInt32BE(MAGIC.length);
  const end = MAGIC.length + 4 + length;
  if (end > file.length) throw new Error('The backup is truncated.');
  const header = JSON.parse(
    file.subarray(MAGIC.length + 4, end).toString('utf8'),
  ) as EnvelopeHeader;
  if (header.alg !== ALGORITHM || !Array.isArray(header.recipients)) {
    throw new Error(`Unsupported backup encryption: ${String(header.alg)}.`);
  }
  return { header, prefix: file.subarray(0, end), body: file.subarray(end) };
}

export function decryptBackup(file: Buffer, privateKey: KeyObject): Buffer {
  const { header, prefix, body } = readEnvelope(file);
  const recipientRaw = rawPublicKey(createPublicKey(privateKey));
  const keyId = idOf(recipientRaw);
  const stanza = header.recipients.find((r) => r.keyId === keyId);
  if (!stanza) {
    throw new Error(
      `This backup was not encrypted to key ${keyId}. It was encrypted to: ` +
        header.recipients.map((r) => r.keyId).join(', '),
    );
  }

  const ephemeralRaw = Buffer.from(stanza.ephemeral, 'base64');
  const ephemeral = createPublicKey({
    key: { kty: 'OKP', crv: 'X25519', x: ephemeralRaw.toString('base64url') },
    format: 'jwk',
  });
  const shared = diffieHellman({ privateKey, publicKey: ephemeral });
  const dataKey = open(
    wrappingKey(shared, ephemeralRaw, recipientRaw),
    Buffer.from(stanza.nonce, 'base64'),
    Buffer.from(stanza.wrapped, 'base64'),
  );
  return open(dataKey, Buffer.from(header.nonce, 'base64'), body, prefix);
}
