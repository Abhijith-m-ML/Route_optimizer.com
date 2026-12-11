import { Capacitor } from '@capacitor/core';

export const PRODUCTION_API_ORIGIN = 'https://vazhikatti-06we.onrender.com';
export const PUBLIC_WEB_ORIGIN = 'https://vazhikatti-route.vercel.app';

export function isNativeApp(): boolean {
  return Capacitor.isNativePlatform();
}
