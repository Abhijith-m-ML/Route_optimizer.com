import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '../../..');
const frontendDir = path.resolve(rootDir, 'frontend');

console.log('====================================================');
console.log('🧪 RUNNING VERCEL WEB ANALYTICS INTEGRATION AUDIT');
console.log('====================================================\n');

let passCount = 0;
let failCount = 0;

function assert(condition, message) {
  if (condition) {
    console.log(`  ✅ PASS: ${message}`);
    passCount++;
  } else {
    console.error(`  ❌ FAIL: ${message}`);
    failCount++;
  }
}

// 1. Package Dependency Audit
console.log('[1] Auditing Package Dependencies...');
const pkg = JSON.parse(fs.readFileSync(path.join(frontendDir, 'package.json'), 'utf-8'));
assert(pkg.dependencies && pkg.dependencies['@vercel/analytics'], '@vercel/analytics is listed in frontend/package.json');

// 2. Root Component Integration (App.tsx)
console.log('\n[2] Auditing Root Component Integration in App.tsx...');
const appCode = fs.readFileSync(path.join(frontendDir, 'src/App.tsx'), 'utf-8');
assert(appCode.includes("import { Analytics } from '@vercel/analytics/react';"), "App.tsx imports Analytics from '@vercel/analytics/react'");
assert(appCode.includes('<Analytics />'), 'App.tsx renders <Analytics /> component');
assert(appCode.includes('<BrowserRouter>'), 'App.tsx is wrapped in React Router for client-side navigation tracking');

// 3. Central Analytics Service Audit
console.log('\n[3] Auditing Central Analytics Service (analyticsService.ts)...');
const serviceCode = fs.readFileSync(path.join(frontendDir, 'src/services/analyticsService.ts'), 'utf-8');
const codeWithoutComments = serviceCode.replace(/\/\*[\s\S]*?\*\/|\/\/.*/g, '');
assert(serviceCode.includes("import { track } from '@vercel/analytics';"), "Imports track from '@vercel/analytics'");
assert(serviceCode.includes('export const trackUserLogin'), 'Exports trackUserLogin function');
assert(serviceCode.includes('export const trackUserSignup'), 'Exports trackUserSignup function');
assert(serviceCode.includes('export const trackTripCreated'), 'Exports trackTripCreated function');
assert(serviceCode.includes('export const trackPlaceSearch'), 'Exports trackPlaceSearch function');
assert(serviceCode.includes('export const trackRouteOptimized'), 'Exports trackRouteOptimized function');
assert(serviceCode.includes('export const trackTripShared'), 'Exports trackTripShared function');
assert(serviceCode.includes('export const trackPWAInstalled'), 'Exports trackPWAInstalled function');
assert(!codeWithoutComments.includes('password') && !codeWithoutComments.includes('token') && !codeWithoutComments.includes('email'), 'Zero sensitive data (passwords, tokens, emails) passed in payload');

// 4. Custom Event Trigger Points Audit
console.log('\n[4] Auditing Event Trigger Integration in Pages & Components...');
const loginCode = fs.readFileSync(path.join(frontendDir, 'src/pages/LoginPage.tsx'), 'utf-8');
assert(loginCode.includes("trackUserLogin('credentials')"), 'LoginPage tracks credential logins');
assert(loginCode.includes("trackUserLogin('google')"), 'LoginPage tracks Google logins');

const signupCode = fs.readFileSync(path.join(frontendDir, 'src/pages/SignupPage.tsx'), 'utf-8');
assert(signupCode.includes("trackUserSignup('credentials')"), 'SignupPage tracks credential signups');
assert(signupCode.includes("trackUserSignup('google')"), 'SignupPage tracks Google signups');

const dashboardCode = fs.readFileSync(path.join(frontendDir, 'src/pages/DashboardPage.tsx'), 'utf-8');
assert(dashboardCode.includes('trackTripCreated'), 'DashboardPage tracks trip creation');
assert(dashboardCode.includes('trackRouteOptimized'), 'DashboardPage tracks route optimization');

const searchBoxCode = fs.readFileSync(path.join(frontendDir, 'src/components/Sidebar/SearchBox.tsx'), 'utf-8');
assert(searchBoxCode.includes('trackPlaceSearch'), 'SearchBox tracks place search queries');

const searchPageCode = fs.readFileSync(path.join(frontendDir, 'src/pages/SearchPage.tsx'), 'utf-8');
assert(searchPageCode.includes('trackPlaceSearch'), 'SearchPage tracks worldwide place searches');

const shareDialogCode = fs.readFileSync(path.join(frontendDir, 'src/components/ShareDialog.tsx'), 'utf-8');
assert(shareDialogCode.includes("trackTripShared('copy_link')"), 'ShareDialog tracks copy_link share actions');
assert(shareDialogCode.includes("trackTripShared('native_share')"), 'ShareDialog tracks native_share share actions');

const pwaContextCode = fs.readFileSync(path.join(frontendDir, 'src/context/PWAContext.tsx'), 'utf-8');
assert(pwaContextCode.includes('trackPWAInstalled'), 'PWAContext tracks user-accepted PWA installation');

const pwaServiceCode = fs.readFileSync(path.join(frontendDir, 'src/services/pwaService.ts'), 'utf-8');
assert(pwaServiceCode.includes('trackPWAInstalled'), 'pwaService tracks native browser appinstalled events');

// 5. Service Worker Bypass Audit
console.log('\n[5] Auditing Service Worker Configuration...');
const swCode = fs.readFileSync(path.join(frontendDir, 'public/sw.js'), 'utf-8');
assert(swCode.includes("pathname.startsWith('/_vercel/')"), 'Service Worker explicitly bypasses /_vercel/ analytics endpoints');
assert(swCode.includes("hostname.includes('vercel-insights.com')"), 'Service Worker explicitly bypasses vercel-insights.com');

console.log('\n====================================================');
console.log(`SUMMARY: ${passCount} PASSED, ${failCount} FAILED`);
console.log('====================================================');

if (failCount > 0) {
  process.exit(1);
} else {
  console.log('🎉 All Vercel Web Analytics requirements verified successfully!');
}
