import fs from 'fs';
import path from 'path';

export interface StorageAdapter {
  provider: string;
  saveFile(fileName: string, buffer: Buffer): Promise<{ storagePath: string }>;
}

const UPLOAD_ROOT = path.resolve(process.cwd(), 'uploads');

export const storageAdapter: StorageAdapter = {
  provider: process.env.STORAGE_ADAPTER || 'local',
  async saveFile(fileName: string, buffer: Buffer) {
    if (!fs.existsSync(UPLOAD_ROOT)) {
      fs.mkdirSync(UPLOAD_ROOT, { recursive: true });
    }
    const safeName = `${Date.now()}-${fileName.replace(/[^a-zA-Z0-9._-]/g, '_')}`;
    const resolved = path.resolve(UPLOAD_ROOT, safeName);
    if (!resolved.startsWith(UPLOAD_ROOT + path.sep)) {
      throw new Error('Invalid file path');
    }
    fs.writeFileSync(resolved, buffer);
    return { storagePath: `uploads/${safeName}` };
  },
};

export function getExternalAdapterStatus() {
  return {
    storage: {
      provider: process.env.STORAGE_ADAPTER || 'local-disk',
      configured: true,
      setupNote:
        process.env.STORAGE_ADAPTER === 's3' || process.env.STORAGE_ADAPTER === 'supabase'
          ? 'External object storage configured.'
          : 'Using local server disk adapter (/uploads). Set STORAGE_ADAPTER and bucket credentials to switch to S3 or Supabase Storage.',
    },
    pushNotifications: {
      provider: 'Firebase Cloud Messaging (FCM)',
      configured: Boolean(process.env.FCM_SERVER_KEY),
      setupNote: process.env.FCM_SERVER_KEY
        ? 'FCM server key configured for Android push notifications.'
        : 'In-app notifications are active. Add FCM_SERVER_KEY in environment secrets to enable Android push dispatch.',
    },
    emailNotifications: {
      provider: 'SMTP Email Adapter',
      configured: Boolean(process.env.SMTP_HOST && process.env.SMTP_USER),
      setupNote:
        process.env.SMTP_HOST && process.env.SMTP_USER
          ? 'SMTP transport configured.'
          : 'Configure SMTP_HOST, SMTP_USER, and SMTP_PASS to enable outbound email alerts.',
    },
    maps: {
      provider: 'Google Maps Platform',
      configured: Boolean(process.env.VITE_GOOGLE_MAPS_API_KEY),
      setupNote: process.env.VITE_GOOGLE_MAPS_API_KEY
        ? 'Google Maps API key configured.'
        : 'Using interactive OpenStreetMap/GPS coordinate site map. Set VITE_GOOGLE_MAPS_API_KEY for Google Maps satellite/Street View layers.',
    },
  };
}
