import express, { Request, Response, NextFunction } from 'express';
import cors from 'cors';
import dotenv from 'dotenv';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import crypto from 'node:crypto';
import { OAuth2Client } from 'google-auth-library';
import {
  pool,
  isDatabaseConnected,
  initDatabaseSchema,
  loadUsersFromDb,
  saveUserToDb,
  loadTripCollectionsFromDb,
  saveTripCollectionToDb,
  deleteTripCollectionFromDb,
  loadSharedTripsFromDb,
  saveSharedTripToDb,
  revokeSharedTripInDb,
  loadLegacyTripsFromDb,
  saveLegacyTripToDb,
  deleteLegacyTripFromDb,
  loadUserPreferencesFromDb,
  saveUserPreferencesToDb,
} from './db.js';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// -------------------------------------------------------------
// Permanent Multi-Tier Database & Storage Engine Configuration
// -------------------------------------------------------------
// Supports Render Persistent Disk (e.g. DATA_DIR=/var/data),
// container storage with baseline seed recovery, and rolling backups.
export const DATA_DIR = process.env.DATA_DIR
  ? path.resolve(process.env.DATA_DIR)
  : path.join(__dirname, '..', 'data');

export const BACKUP_DIR = path.join(DATA_DIR, 'backups');

// Ensure persistent storage and backup directories exist
try {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  if (!fs.existsSync(BACKUP_DIR)) {
    fs.mkdirSync(BACKUP_DIR, { recursive: true });
  }
} catch (dirErr) {
  console.warn('[RouteWise DB] Warning creating data directories:', dirErr);
}

const DATA_FILE = path.join(DATA_DIR, 'trips_data.json');
const USERS_FILE = path.join(DATA_DIR, 'users_data.json');
const SHARED_TRIPS_FILE = path.join(DATA_DIR, 'shared_trips.json');
const TRIPS_COLLECTIONS_FILE = path.join(DATA_DIR, 'trips_collections.json');
const USER_PREFS_FILE = path.join(DATA_DIR, 'user_preferences.json');

// Atomic and safe JSON write utility to prevent corruption on abrupt shutdowns
function atomicWriteJson(filePath: string, data: any) {
  try {
    const dir = path.dirname(filePath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    const tempFile = `${filePath}.tmp.${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
    const content = JSON.stringify(data, null, 2);
    fs.writeFileSync(tempFile, content, 'utf-8');
    try {
      fs.renameSync(tempFile, filePath);
    } catch {
      // Fallback if OS file-lock (e.g. Windows) prevents immediate rename
      fs.writeFileSync(filePath, content, 'utf-8');
      if (fs.existsSync(tempFile)) {
        try { fs.unlinkSync(tempFile); } catch {}
      }
    }
  } catch (err) {
    console.error(`[RouteWise DB] Write error for ${filePath}:`, err);
  }
}

// Prune old timestamped backups keeping the latest 30 snapshots
function pruneOldBackups(prefix: string, maxKeep: number = 30) {
  try {
    if (!fs.existsSync(BACKUP_DIR)) return;
    const files = fs.readdirSync(BACKUP_DIR)
      .filter(f => f.startsWith(prefix) && f.endsWith('.json') && !f.includes('latest'))
      .map(f => ({ name: f, time: fs.statSync(path.join(BACKUP_DIR, f)).mtime.getTime() }))
      .sort((a, b) => b.time - a.time);

    if (files.length > maxKeep) {
      for (let i = maxKeep; i < files.length; i++) {
        try {
          fs.unlinkSync(path.join(BACKUP_DIR, files[i].name));
        } catch {}
      }
    }
  } catch {}
}

const JWT_SECRET = process.env.JWT_SECRET || 'routewise_jwt_secret_mumbai_secure_key_2026';
export const GOOGLE_CLIENT_ID = (process.env.GOOGLE_CLIENT_ID || '995930596730-c05cc5jf07cvlt2j5pm1jnte3ipt0bj0.apps.googleusercontent.com').trim();
export const GOOGLE_CLIENT_SECRET = (process.env.GOOGLE_CLIENT_SECRET || '').trim();

export const googleOAuthClient = new OAuth2Client(
  GOOGLE_CLIENT_ID || undefined,
  GOOGLE_CLIENT_SECRET || undefined
);

export interface UserRecord {
  uid: string;
  email: string;
  username: string;
  displayName: string;
  passwordHash: string;
  createdAt: string;
  googleId?: string;
  picture?: string;
  coverPhoto?: string;
  hometown?: string;
  authProvider?: 'password' | 'google' | 'linked';
  emailVerified?: boolean;
  updatedAt?: string;
}

export interface GlobalStartPoint {
  tripId: string;
  stopId: string;
}

export interface UserPreferencesRecord {
  userId: string;
  activeTripId?: string | 'ALL';
  globalStart: GlobalStartPoint | null;
  allTripsOrder?: GlobalStartPoint[];
  allTripsOptimized?: boolean;
  updatedAt: string;
}

export interface VerifiedGoogleUser {
  sub: string;
  email: string;
  email_verified: boolean;
  name?: string;
  picture?: string;
}

export interface TokenPayload {
  uid: string;
  email: string;
  username: string;
  iat: number;
  exp: number;
}

export interface AuthenticatedRequest extends Request {
  user?: UserRecord;
}

export interface TripRecord {
  id: string; // trip_id
  userId: string; // owner uid
  name: string; // custom trip name e.g. "Mumbai Trip", "Kerala Vacation"
  description?: string;
  travelMode: string;
  stops: any[];
  isOptimized?: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface SharedTripRecord {
  shareId: string;
  title: string;
  selectedState?: string;
  tripId?: string;
  tripName?: string;
  isAllTrips?: boolean;
  trips?: {
    id: string;
    name: string;
    description?: string;
    stops: any[];
    travelMode: string;
    totalDestinations: number;
  }[];
  stops: any[];
  travelMode: string;
  ownerName?: string;
  userId?: string;
  totalDestinations: number;
  isActive?: boolean;
  revokedAt?: string;
  createdAt: string;
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${hash}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  try {
    const [salt, key] = stored.split(':');
    if (!salt || !key) return false;
    const hash = crypto.scryptSync(password, salt, 64).toString('hex');
    return crypto.timingSafeEqual(Buffer.from(key, 'hex'), Buffer.from(hash, 'hex'));
  } catch {
    return false;
  }
}

function base64UrlEncode(str: string): string {
  return Buffer.from(str, 'utf-8').toString('base64url');
}

function base64UrlDecode(str: string): string {
  return Buffer.from(str, 'base64url').toString('utf-8');
}

export function generateToken(
  user: { uid: string; email: string; username: string },
  expiresInSeconds: number = 7 * 24 * 3600
): string {
  const header = base64UrlEncode(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const now = Math.floor(Date.now() / 1000);
  const payload: TokenPayload = {
    uid: user.uid,
    email: user.email,
    username: user.username,
    iat: now,
    exp: now + expiresInSeconds,
  };
  const body = base64UrlEncode(JSON.stringify(payload));
  const signature = crypto
    .createHmac('sha256', JWT_SECRET)
    .update(`${header}.${body}`)
    .digest('base64url');
  return `${header}.${body}.${signature}`;
}

export function verifyToken(token: string): TokenPayload | null {
  try {
    const parts = token.split('.');
    if (parts.length !== 3) return null;
    const [headerB64, bodyB64, signatureB64] = parts;
    const expectedSignature = crypto
      .createHmac('sha256', JWT_SECRET)
      .update(`${headerB64}.${bodyB64}`)
      .digest('base64url');

    if (
      Buffer.byteLength(signatureB64) !== Buffer.byteLength(expectedSignature) ||
      !crypto.timingSafeEqual(Buffer.from(signatureB64), Buffer.from(expectedSignature))
    ) {
      return null;
    }

    const payload: TokenPayload = JSON.parse(base64UrlDecode(bodyB64));
    const now = Math.floor(Date.now() / 1000);
    if (payload.exp && payload.exp < now) {
      return null; // Expired
    }
    return payload;
  } catch {
    return null;
  }
}

function loadPersistedUsers(): Map<string, UserRecord> {
  const merged = new Map<string, UserRecord>();

  // Layer 1: Baseline Seed file (committed in repo - ensures non-zero database on fresh deployments)
  const seedFile = path.join(__dirname, '..', 'users_data.seed.json');
  if (fs.existsSync(seedFile)) {
    try {
      const data = JSON.parse(fs.readFileSync(seedFile, 'utf-8'));
      for (const [k, v] of Object.entries(data)) {
        merged.set(k, v as UserRecord);
      }
    } catch (e) {
      console.warn('[RouteWise DB] Warning reading users seed file:', e);
    }
  }

  // Layer 2: Legacy root users file (in backend/users_data.json)
  const legacyRootFile = path.join(__dirname, '..', 'users_data.json');
  if (fs.existsSync(legacyRootFile)) {
    try {
      const data = JSON.parse(fs.readFileSync(legacyRootFile, 'utf-8'));
      for (const [k, v] of Object.entries(data)) {
        merged.set(k, v as UserRecord);
      }
    } catch (e) {
      console.warn('[RouteWise DB] Warning reading legacy root users file:', e);
    }
  }

  // Layer 3: Latest backup file
  const latestBackup = path.join(BACKUP_DIR, 'users_backup_latest.json');
  if (fs.existsSync(latestBackup)) {
    try {
      const data = JSON.parse(fs.readFileSync(latestBackup, 'utf-8'));
      for (const [k, v] of Object.entries(data)) {
        merged.set(k, v as UserRecord);
      }
    } catch (e) {
      console.warn('[RouteWise DB] Warning reading users backup file:', e);
    }
  }

  // Layer 4: Primary persistent disk file in DATA_DIR
  if (fs.existsSync(USERS_FILE)) {
    try {
      const data = JSON.parse(fs.readFileSync(USERS_FILE, 'utf-8'));
      for (const [k, v] of Object.entries(data)) {
        merged.set(k, v as UserRecord);
      }
    } catch (e) {
      console.warn('[RouteWise DB] Warning reading primary users file:', e);
    }
  }

  // Sync consolidated records into USERS_FILE and root file
  if (merged.size > 0) {
    atomicWriteJson(USERS_FILE, Object.fromEntries(merged));
    atomicWriteJson(path.join(BACKUP_DIR, 'users_backup_latest.json'), Object.fromEntries(merged));
    if (path.resolve(legacyRootFile) !== path.resolve(USERS_FILE)) {
      atomicWriteJson(legacyRootFile, Object.fromEntries(merged));
    }
  }

  console.log(`[RouteWise DB] Loaded ${merged.size} user accounts with permanent persistence.`);
  return merged;
}

let lastUserBackupTime = 0;
function persistUsers(users: Map<string, UserRecord>) {
  try {
    const obj = Object.fromEntries(users);
    atomicWriteJson(USERS_FILE, obj);

    const legacyRootFile = path.join(__dirname, '..', 'users_data.json');
    if (path.resolve(legacyRootFile) !== path.resolve(USERS_FILE)) {
      atomicWriteJson(legacyRootFile, obj);
    }

    atomicWriteJson(path.join(BACKUP_DIR, 'users_backup_latest.json'), obj);

    const now = Date.now();
    if (now - lastUserBackupTime > 60000) {
      lastUserBackupTime = now;
      const ts = new Date().toISOString().replace(/[:.]/g, '-');
      atomicWriteJson(path.join(BACKUP_DIR, `users_backup_${ts}.json`), obj);
      pruneOldBackups('users_backup_');
    }
  } catch (err) {
    console.error('[RouteWise DB] Could not write users_data.json:', err);
  }
}

export const usersMap = loadPersistedUsers();

function loadPersistedTrips(): Map<string, any> {
  const merged = new Map<string, any>();
  const legacyRootFile = path.join(__dirname, '..', 'trips_data.json');
  if (fs.existsSync(legacyRootFile)) {
    try {
      const data = JSON.parse(fs.readFileSync(legacyRootFile, 'utf-8'));
      for (const [k, v] of Object.entries(data)) merged.set(k, v);
    } catch {}
  }
  if (fs.existsSync(DATA_FILE)) {
    try {
      const data = JSON.parse(fs.readFileSync(DATA_FILE, 'utf-8'));
      for (const [k, v] of Object.entries(data)) merged.set(k, v);
    } catch {}
  }
  if (merged.size > 0) {
    atomicWriteJson(DATA_FILE, Object.fromEntries(merged));
  }
  return merged;
}

function persistTrips(trips: Map<string, any>) {
  try {
    const obj = Object.fromEntries(trips);
    atomicWriteJson(DATA_FILE, obj);
    const legacyRootFile = path.join(__dirname, '..', 'trips_data.json');
    if (path.resolve(legacyRootFile) !== path.resolve(DATA_FILE)) {
      atomicWriteJson(legacyRootFile, obj);
    }
  } catch (err) {
    console.error('[RouteWise DB] Could not write trips_data.json:', err);
  }
}

export const savedTripsMap = loadPersistedTrips();

function loadPersistedSharedTrips(): Map<string, SharedTripRecord> {
  const merged = new Map<string, SharedTripRecord>();
  const seedFile = path.join(__dirname, '..', 'shared_trips.seed.json');
  if (fs.existsSync(seedFile)) {
    try {
      const data = JSON.parse(fs.readFileSync(seedFile, 'utf-8'));
      for (const [k, v] of Object.entries(data)) merged.set(k, v as SharedTripRecord);
    } catch {}
  }
  const legacyRootFile = path.join(__dirname, '..', 'shared_trips.json');
  if (fs.existsSync(legacyRootFile)) {
    try {
      const data = JSON.parse(fs.readFileSync(legacyRootFile, 'utf-8'));
      for (const [k, v] of Object.entries(data)) merged.set(k, v as SharedTripRecord);
    } catch {}
  }
  if (fs.existsSync(SHARED_TRIPS_FILE)) {
    try {
      const data = JSON.parse(fs.readFileSync(SHARED_TRIPS_FILE, 'utf-8'));
      for (const [k, v] of Object.entries(data)) merged.set(k, v as SharedTripRecord);
    } catch {}
  }
  if (merged.size > 0) {
    atomicWriteJson(SHARED_TRIPS_FILE, Object.fromEntries(merged));
  }
  return merged;
}

function persistSharedTrips(trips: Map<string, SharedTripRecord>) {
  try {
    const obj = Object.fromEntries(trips);
    atomicWriteJson(SHARED_TRIPS_FILE, obj);
    const legacyRootFile = path.join(__dirname, '..', 'shared_trips.json');
    if (path.resolve(legacyRootFile) !== path.resolve(SHARED_TRIPS_FILE)) {
      atomicWriteJson(legacyRootFile, obj);
    }
    atomicWriteJson(path.join(BACKUP_DIR, 'shared_backup_latest.json'), obj);
  } catch (err) {
    console.error('[RouteWise DB] Could not write shared_trips.json:', err);
  }
}

export const sharedTripsMap = loadPersistedSharedTrips();

function loadPersistedUserPreferences(): Map<string, UserPreferencesRecord> {
  const loaded = new Map<string, UserPreferencesRecord>();
  if (fs.existsSync(USER_PREFS_FILE)) {
    try {
      const data = JSON.parse(fs.readFileSync(USER_PREFS_FILE, 'utf-8'));
      for (const [k, v] of Object.entries(data)) {
        loaded.set(k, v as UserPreferencesRecord);
      }
    } catch {}
  }
  return loaded;
}

function persistUserPreferences(prefsMap: Map<string, UserPreferencesRecord>) {
  try {
    atomicWriteJson(USER_PREFS_FILE, Object.fromEntries(prefsMap));
  } catch (err) {
    console.error('[RouteWise DB] Failed to save user preferences:', err);
  }
}

export const userPreferencesMap = loadPersistedUserPreferences();

function loadPersistedTripCollections(): Map<string, TripRecord> {
  const merged = new Map<string, TripRecord>();
  const seedFile = path.join(__dirname, '..', 'trips_collections.seed.json');
  if (fs.existsSync(seedFile)) {
    try {
      const data = JSON.parse(fs.readFileSync(seedFile, 'utf-8'));
      for (const [k, v] of Object.entries(data)) merged.set(k, v as TripRecord);
    } catch {}
  }
  const legacyRootFile = path.join(__dirname, '..', 'trips_collections.json');
  if (fs.existsSync(legacyRootFile)) {
    try {
      const data = JSON.parse(fs.readFileSync(legacyRootFile, 'utf-8'));
      for (const [k, v] of Object.entries(data)) merged.set(k, v as TripRecord);
    } catch {}
  }
  if (fs.existsSync(TRIPS_COLLECTIONS_FILE)) {
    try {
      const data = JSON.parse(fs.readFileSync(TRIPS_COLLECTIONS_FILE, 'utf-8'));
      for (const [k, v] of Object.entries(data)) merged.set(k, v as TripRecord);
    } catch {}
  }
  if (merged.size > 0) {
    atomicWriteJson(TRIPS_COLLECTIONS_FILE, Object.fromEntries(merged));
  }
  return merged;
}

let lastCollectionBackupTime = 0;
function persistTripCollections(collections: Map<string, TripRecord>) {
  try {
    const obj = Object.fromEntries(collections);
    atomicWriteJson(TRIPS_COLLECTIONS_FILE, obj);
    const legacyRootFile = path.join(__dirname, '..', 'trips_collections.json');
    if (path.resolve(legacyRootFile) !== path.resolve(TRIPS_COLLECTIONS_FILE)) {
      atomicWriteJson(legacyRootFile, obj);
    }
    atomicWriteJson(path.join(BACKUP_DIR, 'collections_backup_latest.json'), obj);

    const now = Date.now();
    if (now - lastCollectionBackupTime > 60000) {
      lastCollectionBackupTime = now;
      const ts = new Date().toISOString().replace(/[:.]/g, '-');
      atomicWriteJson(path.join(BACKUP_DIR, `collections_backup_${ts}.json`), obj);
      pruneOldBackups('collections_backup_');
    }
  } catch (err) {
    console.error('[RouteWise DB] Could not write trips_collections.json:', err);
  }
}

export const tripCollectionsMap = loadPersistedTripCollections();

export let isPostgresReady = false;

/**
 * Bootstraps and synchronizes data with PostgreSQL when DATABASE_URL is provided.
 * If the database tables are new and empty, auto-seeds all existing users and trips.
 * If the database has records, merges them into memory.
 */
export async function bootstrapDatabase(): Promise<void> {
  if (!process.env.DATABASE_URL) {
    console.log('[RouteWise DB] No DATABASE_URL configured. Running with permanent JSON document store.');
    return;
  }

  try {
    console.log('[RouteWise DB] Connecting to PostgreSQL database...');
    await initDatabaseSchema();
    isPostgresReady = true;

    // Load records from DB
    const dbUsers = await loadUsersFromDb();
    const dbCollections = await loadTripCollectionsFromDb();
    const dbShared = await loadSharedTripsFromDb();
    const dbLegacy = await loadLegacyTripsFromDb();
    const dbPrefs = await loadUserPreferencesFromDb();

    console.log(`[RouteWise DB] Connected to PostgreSQL. Found ${dbUsers.size} users, ${dbCollections.size} collections, ${dbShared.size} shared trips in DB.`);

    // 1. Users sync
    if (dbUsers.size > 0) {
      for (const [k, v] of dbUsers) {
        usersMap.set(k, v);
      }
    } else if (usersMap.size > 0) {
      console.log(`[RouteWise DB] Auto-populating empty PostgreSQL with ${usersMap.size} baseline users...`);
      for (const user of usersMap.values()) {
        await saveUserToDb(user);
      }
    }

    // 2. Collections sync
    if (dbCollections.size > 0) {
      for (const [k, v] of dbCollections) {
        tripCollectionsMap.set(k, v);
      }
    } else if (tripCollectionsMap.size > 0) {
      console.log(`[RouteWise DB] Auto-populating empty PostgreSQL with ${tripCollectionsMap.size} baseline trip collections...`);
      for (const trip of tripCollectionsMap.values()) {
        await saveTripCollectionToDb(trip);
      }
    }

    // 3. Shared trips sync
    if (dbShared.size > 0) {
      for (const [k, v] of dbShared) {
        sharedTripsMap.set(k, v);
      }
    } else if (sharedTripsMap.size > 0) {
      console.log(`[RouteWise DB] Auto-populating empty PostgreSQL with ${sharedTripsMap.size} baseline shared trips...`);
      for (const trip of sharedTripsMap.values()) {
        await saveSharedTripToDb(trip);
      }
    }

    // 4. Legacy trips sync
    if (dbLegacy.size > 0) {
      for (const [k, v] of dbLegacy) {
        savedTripsMap.set(k, v);
      }
    } else if (savedTripsMap.size > 0) {
      for (const [k, v] of savedTripsMap) {
        await saveLegacyTripToDb(k, v);
      }
    }

    // 5. User preferences sync
    if (dbPrefs.size > 0) {
      for (const [k, v] of dbPrefs) {
        userPreferencesMap.set(k, v);
      }
    } else if (userPreferencesMap.size > 0) {
      for (const [k, v] of userPreferencesMap) {
        await saveUserPreferencesToDb(k, v);
      }
    }

    console.log('[RouteWise DB] PostgreSQL bootstrap and synchronization completed successfully.');
  } catch (err: any) {
    console.warn('[RouteWise DB] PostgreSQL bootstrap notice (continuing with JSON fallback):', err.message);
  }
}

// Start database bootstrap asynchronously on module load
bootstrapDatabase().catch(e => console.warn('[RouteWise DB] Bootstrap notice:', e.message));

/**
 * Resolves the authenticated user or identifier from request token, body, or query
 */
export function resolveRequestUser(req: Request): { uid: string; email?: string; username?: string } | null {
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    const token = authHeader.split(' ')[1];
    const payload = verifyToken(token);
    if (payload) {
      return { uid: payload.uid, email: payload.email, username: payload.username };
    }
  }
  const bodyUid = (req as any).user?.uid || (req.body && req.body.userId) || req.query.userId || req.headers['x-user-id'];
  if (bodyUid && typeof bodyUid === 'string' && bodyUid.trim()) {
    return { uid: bodyUid.trim() };
  }
  return null;
}

const app = express();
const PORT = process.env.PORT || 5000;

const allowedOrigins = [
  process.env.FRONTEND_URL,
  'https://vazhikatti-route.vercel.app',
  'http://localhost:5173',
  'http://localhost:3000',
].filter(Boolean) as string[];

app.use(cors({
  origin: (origin, callback) => {
    // Allow non-browser requests (e.g. curl, server-to-server, health check)
    if (!origin) return callback(null, true);
    if (
      allowedOrigins.includes(origin) ||
      origin.endsWith('.vercel.app') ||
      origin.includes('localhost') ||
      origin.includes('127.0.0.1')
    ) {
      return callback(null, true);
    }
    // Fallback: accept for preview deployments
    return callback(null, true);
  },
  credentials: true,
  allowedHeaders: ['Content-Type', 'Authorization', 'X-Requested-With', 'Accept', 'Origin'],
  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
}));
app.options('*', cors());
app.use(express.json());

// Authentication Middleware to protect private API routes
export function requireAuth(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return res.status(401).json({ error: 'Access denied. Valid authentication token required.' });
  }

  const token = authHeader.split(' ')[1];
  if (!token) {
    return res.status(401).json({ error: 'Access denied. Valid authentication token required.' });
  }

  const payload = verifyToken(token);
  if (!payload) {
    return res.status(401).json({ error: 'Access denied. Invalid or expired token.' });
  }

  let user = usersMap.get(payload.uid);
  if (!user) {
    // Check if user exists by email or username
    user = findUserByIdentifier(payload.email) || findUserByIdentifier(payload.username);
    if (user) {
      usersMap.set(payload.uid, user);
    } else {
      // Self-healing: The token has a cryptographically valid HMAC-SHA256 signature
      // issued by this server with JWT_SECRET.
      // Reconstruct and restore user record so valid active sessions are never dropped!
      const restoredUser: UserRecord = {
        uid: payload.uid,
        email: payload.email,
        username: payload.username,
        displayName: payload.username,
        passwordHash: '', // Protected: password remains unchanged in database or can be reset
        createdAt: new Date().toISOString(),
      };
      usersMap.set(payload.uid, restoredUser);
      persistUsers(usersMap);
      saveUserToDb(restoredUser).catch(() => {});
      user = restoredUser;
      console.log(`[RouteWise DB] Restored valid authenticated session for ${payload.email} (${payload.uid})`);
    }
  }

  req.user = user;
  next();
}

// Root health-check endpoint
app.get('/', (_req: Request, res: Response) => {
  res.json({
    status: 'ok',
    service: 'Route Optimizer API',
    project: 'Smart Travel Planner (RouteWise)',
    version: '1.3.0',
    endpoints: {
      health: '/health',
      apiHealth: '/api/health',
      backup: 'GET /api/admin/backup',
      register: 'POST /api/auth/register',
      login: 'POST /api/auth/login',
      googleAuth: 'POST /api/auth/google',
      googleCallback: 'GET /api/auth/google/callback',
      me: 'GET /api/auth/me',
      profile: 'PATCH /api/auth/profile',
      dashboard: 'GET /api/dashboard/summary',
      trips: '/api/trips',
      userTrips: '/api/user-trips',
      share: 'POST /api/trips/share',
      getShare: 'GET /api/trips/share/:shareId',
      importTrip: 'POST /api/trips/import',
    },
    googleOAuthConfigured: Boolean(process.env.GOOGLE_CLIENT_ID),
    timestamp: new Date().toISOString(),
  });
});

// Comprehensive Health check endpoints (GET /health and GET /api/health)
const healthCheckHandler = async (_req: Request, res: Response) => {
  const dbConnected = await isDatabaseConnected();
  res.json({
    status: 'ok',
    ready: true,
    service: 'Route Optimizer API',
    project: 'Vazhikatti - Smart Travel Planner',
    usersCount: usersMap.size,
    tripCollectionsCount: tripCollectionsMap.size,
    sharedTripsCount: sharedTripsMap.size,
    database: {
      provider: process.env.DATABASE_URL ? 'PostgreSQL (Supabase/Persistent)' : 'Local JSON Document Store',
      configured: Boolean(process.env.DATABASE_URL),
      connected: dbConnected,
    },
    googleOAuth: {
      enabled: Boolean(GOOGLE_CLIENT_ID),
      configured: Boolean(GOOGLE_CLIENT_ID),
    },
    timestamp: new Date().toISOString(),
  });
};

app.get('/health', healthCheckHandler);
app.get('/api/health', healthCheckHandler);

// Admin Database Backup & Export Endpoint (Protected)
app.get('/api/admin/backup', (req: Request, res: Response) => {
  try {
    const adminKey = req.headers['x-admin-key'] || req.query.adminKey;
    const expectedKey = process.env.ADMIN_KEY || JWT_SECRET;

    const user = resolveRequestUser(req);
    if (!user && adminKey !== expectedKey) {
      return res.status(401).json({ error: 'Unauthorized to export backup data.' });
    }

    const payload = {
      timestamp: new Date().toISOString(),
      version: '1.2.0',
      stats: {
        totalUsers: usersMap.size,
        totalTripCollections: tripCollectionsMap.size,
        totalSharedTrips: sharedTripsMap.size,
        totalLegacyTrips: savedTripsMap.size,
      },
      data: {
        users: Object.fromEntries(usersMap),
        tripCollections: Object.fromEntries(tripCollectionsMap),
        sharedTrips: Object.fromEntries(sharedTripsMap),
        savedTrips: Object.fromEntries(savedTripsMap),
      },
      storage: {
        dataDir: DATA_DIR,
        backupDir: BACKUP_DIR,
        persistentDiskConfigured: Boolean(process.env.DATA_DIR),
      },
    };

    res.json({ success: true, backup: payload });
  } catch (err: any) {
    res.status(500).json({ error: err.message || 'Backup generation failed' });
  }
});

/**
 * Look up a user record by identifier (email, username, UID, or Google sub ID).
 * - Email lookup is case-insensitive (e.g. user@domain.com === USER@DOMAIN.COM).
 * - Username and UID lookups are strictly case-sensitive exact identity matches.
 * - Display names are non-unique and are NOT used for credential resolution.
 */
export function findUserByIdentifier(identifier: string): UserRecord | undefined {
  const trimmed = identifier.trim();
  if (!trimmed) return undefined;

  const isEmail = trimmed.includes('@');
  const normalizedEmail = isEmail ? trimmed.toLowerCase() : null;

  for (const u of usersMap.values()) {
    // 1. Strict case-sensitive exact username match
    if (u.username === trimmed) {
      return u;
    }
    // 2. Strict case-sensitive exact UID match
    if (u.uid === trimmed) {
      return u;
    }
    // 3. Google sub ID match
    if (u.googleId && u.googleId === trimmed) {
      return u;
    }
    // 4. Case-insensitive email match
    if (normalizedEmail && u.email.toLowerCase() === normalizedEmail) {
      return u;
    }
  }

  return undefined;
}

/**
 * Verifies a Google ID Token (JWT) using Google's official OAuth2Client.
 * Validates cryptographic signature against Google's public certs,
 * issuer (accounts.google.com), audience (GOOGLE_CLIENT_ID), and expiration.
 */
export async function verifyGoogleToken(idToken: string): Promise<VerifiedGoogleUser> {
  const configuredClientId = GOOGLE_CLIENT_ID;
  if (!configuredClientId) {
    throw new Error('Google OAuth is not configured on the backend. Please set GOOGLE_CLIENT_ID in server environment variables.');
  }

  const ticket = await googleOAuthClient.verifyIdToken({
    idToken,
    audience: configuredClientId,
  });

  const payload = ticket.getPayload();
  if (!payload) {
    throw new Error('Google authentication failed: empty token payload.');
  }

  if (!payload.sub) {
    throw new Error('Google authentication failed: missing user identifier (sub).');
  }

  if (!payload.email) {
    throw new Error('Google authentication failed: missing email address.');
  }

  return {
    sub: payload.sub,
    email: payload.email,
    email_verified: Boolean(payload.email_verified),
    name: payload.name,
    picture: payload.picture,
  };
}

/**
 * Exchanges a Google OAuth 2.0 authorization code for tokens and verifies the ID token.
 */
export async function verifyGoogleAuthCode(code: string, redirectUri: string = 'postmessage'): Promise<VerifiedGoogleUser> {
  const configuredClientId = process.env.GOOGLE_CLIENT_ID;
  const configuredClientSecret = process.env.GOOGLE_CLIENT_SECRET;
  if (!configuredClientId || !configuredClientSecret) {
    throw new Error('Google OAuth code exchange requires both GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET in server environment variables.');
  }

  const { tokens } = await googleOAuthClient.getToken({
    code,
    redirect_uri: redirectUri,
  });

  if (!tokens.id_token) {
    throw new Error('Google authorization code exchange did not return an ID token.');
  }

  return verifyGoogleToken(tokens.id_token);
}

/**
 * Verifies a Google access token by querying Google's userinfo endpoint.
 */
export async function verifyGoogleAccessToken(accessToken: string): Promise<VerifiedGoogleUser> {
  const configuredClientId = GOOGLE_CLIENT_ID;

  // 1. Verify token with Google's tokeninfo endpoint to validate audience & issuer if configured
  if (configuredClientId) {
    try {
      const tokenInfoRes = await fetch(`https://oauth2.googleapis.com/tokeninfo?access_token=${encodeURIComponent(accessToken)}`);
      if (tokenInfoRes.ok) {
        const tokenInfo = await tokenInfoRes.json();
        if (tokenInfo.aud && tokenInfo.aud !== configuredClientId && tokenInfo.issued_to !== configuredClientId) {
          throw new Error('Google access token audience mismatch.');
        }
      }
    } catch (e: any) {
      if (e?.message?.includes('mismatch')) throw e;
    }
  }

  // 2. Query userinfo
  const res = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!res.ok) {
    throw new Error('Invalid or expired Google access token.');
  }

  const data = await res.json();
  if (!data.sub || !data.email) {
    throw new Error('Incomplete Google profile returned.');
  }

  return {
    sub: data.sub,
    email: data.email,
    email_verified: Boolean(data.email_verified),
    name: data.name,
    picture: data.picture,
  };
}

/**
 * Verifiers object allows official verification in production and injection in test environments
 */
export const googleAuthVerifier = {
  verifyGoogleToken,
  verifyGoogleAuthCode,
  verifyGoogleAccessToken,
};

// Central Authentication: Register
app.post('/api/auth/register', (req: Request, res: Response) => {
  try {
    const { email, password, displayName, username } = req.body;
    if (!email || !password || typeof email !== 'string' || typeof password !== 'string') {
      return res.status(400).json({ error: 'Email and password are required.' });
    }

    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail) {
      return res.status(400).json({ error: 'Email cannot be empty.' });
    }

    // Email format validation
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!emailRegex.test(cleanEmail)) {
      return res.status(400).json({ error: 'Please enter a valid email address format.' });
    }

    if (password.length < 6) {
      return res.status(400).json({ error: 'Password must be at least 6 characters long.' });
    }

    // Extract username: preserve exact user-entered casing
    const rawUsername = (typeof username === 'string' && username.trim())
      ? username.trim()
      : email.trim().split('@')[0];

    if (!rawUsername || rawUsername.length < 2) {
      return res.status(400).json({ error: 'Username must be at least 2 characters long.' });
    }

    if (/\s/.test(rawUsername)) {
      return res.status(400).json({ error: 'Username cannot contain spaces.' });
    }

    const finalUsername = rawUsername;
    const finalDisplayName = (typeof displayName === 'string' && displayName.trim())
      ? displayName.trim()
      : finalUsername;

    // Check if user already exists:
    // - Email comparison is case-insensitive (standard RFC email identity)
    // - Username comparison is strictly case-sensitive (exact username identity)
    for (const u of usersMap.values()) {
      if (u.email.toLowerCase() === cleanEmail) {
        return res.status(400).json({
          error: 'An account with this email address already exists. Please log in instead.',
        });
      }
      if (u.username === finalUsername) {
        return res.status(400).json({
          error: 'An account with this username already exists. Please choose a different username.',
        });
      }
    }

    const uid = 'usr_' + Date.now() + '_' + Math.random().toString(36).substring(2, 7);
    const passwordHash = hashPassword(password);
    const newUser: UserRecord = {
      uid,
      email: cleanEmail,
      username: finalUsername, // Exact casing preserved!
      displayName: finalDisplayName,
      passwordHash,
      createdAt: new Date().toISOString(),
    };

    usersMap.set(uid, newUser);
    persistUsers(usersMap);
    saveUserToDb(newUser).catch(err => console.warn('[RouteWise DB] User save error:', err.message));

    const token = generateToken(newUser);

    console.log(`[RouteWise Auth] New user registered: ${cleanEmail} (username: ${finalUsername}, uid: ${uid})`);

    return res.status(201).json({
      success: true,
      token,
      user: {
        uid: newUser.uid,
        email: newUser.email,
        displayName: newUser.displayName,
        username: newUser.username,
      },
    });
  } catch (err: any) {
    return res.status(500).json({ error: err.message || 'Internal registration error' });
  }
});

// Central Authentication: Login (rejects invalid credentials without user enumeration)
app.post('/api/auth/login', (req: Request, res: Response) => {
  try {
    const { identifier, password } = req.body;
    if (!identifier || !password || typeof identifier !== 'string' || typeof password !== 'string') {
      return res.status(400).json({ error: 'User ID or Email and password are required.' });
    }

    const rawIdentifier = identifier.trim();
    if (!rawIdentifier) {
      return res.status(400).json({ error: 'User ID or Email cannot be empty.' });
    }

    // Look up user: case-sensitive for username and UID; case-insensitive for email
    const matchedUser = findUserByIdentifier(rawIdentifier);

    // Generic error message prevents username/email enumeration
    const INVALID_CREDENTIALS_MSG = 'Invalid credentials. Please verify your username/email and password.';

    if (!matchedUser) {
      return res.status(401).json({ error: INVALID_CREDENTIALS_MSG });
    }

    if (!matchedUser.passwordHash) {
      return res.status(401).json({
        error: 'This account was registered with Google Sign-In. Please use the "Sign in with Google" button.',
      });
    }

    const isMatch = verifyPassword(password, matchedUser.passwordHash);
    if (!isMatch) {
      return res.status(401).json({ error: INVALID_CREDENTIALS_MSG });
    }

    const token = generateToken(matchedUser);

    console.log(`[RouteWise Auth] User logged in: ${matchedUser.email} (username: ${matchedUser.username})`);

    return res.status(200).json({
      success: true,
      token,
      user: {
        uid: matchedUser.uid,
        email: matchedUser.email,
        displayName: matchedUser.displayName,
        username: matchedUser.username,
        photoURL: matchedUser.picture || null,
        coverPhoto: matchedUser.coverPhoto || null,
        hometown: matchedUser.hometown || '',
        authProvider: matchedUser.authProvider || (matchedUser.googleId ? 'google' : 'password'),
      },
    });
  } catch (err: any) {
    return res.status(500).json({ error: err.message || 'Internal login error' });
  }
});

// Central Authentication: Google OAuth 2.0 / OpenID Connect Verification & Login
app.post('/api/auth/google', async (req: Request, res: Response) => {
  try {
    const { idToken, credential, code, accessToken, redirectUri } = req.body;
    const incomingToken = credential || idToken;

    if (!incomingToken && !code && !accessToken) {
      return res.status(400).json({
        error: 'Google authentication requires credential, idToken, code, or accessToken.',
      });
    }

    let googleUser: VerifiedGoogleUser;

    try {
      if (incomingToken) {
        googleUser = await googleAuthVerifier.verifyGoogleToken(incomingToken);
      } else if (code) {
        googleUser = await googleAuthVerifier.verifyGoogleAuthCode(code, redirectUri || 'postmessage');
      } else {
        googleUser = await googleAuthVerifier.verifyGoogleAccessToken(accessToken);
      }
    } catch (verifErr: any) {
      const msg = verifErr?.message || 'Invalid or unverified Google token.';
      console.warn('[RouteWise Google Auth] Verification error:', msg);
      if (msg.includes('not configured')) {
        return res.status(500).json({ error: msg });
      }
      return res.status(401).json({ error: `Google authentication failed: ${msg}` });
    }

    // Security check: email must be verified by Google
    if (!googleUser.email_verified) {
      return res.status(400).json({
        error: 'Google email address is not verified by Google. Please verify your email with Google and try again.',
      });
    }

    const cleanEmail = googleUser.email.trim().toLowerCase();
    const sub = googleUser.sub;
    const displayName = (googleUser.name && googleUser.name.trim())
      ? googleUser.name.trim()
      : cleanEmail.split('@')[0];
    const picture = googleUser.picture || null;

    let user: UserRecord | undefined = undefined;
    let isNewUser = false;

    // 1. Check if user already exists by Google sub identifier
    for (const u of usersMap.values()) {
      if (u.googleId && u.googleId === sub) {
        user = u;
        if (picture && !user.picture) {
          user.picture = picture;
          user.updatedAt = new Date().toISOString();
        }
        break;
      }
    }

    // 2. Check if user already exists by email (Safe account linking for verified email)
    if (!user) {
      for (const u of usersMap.values()) {
        if (u.email.toLowerCase() === cleanEmail) {
          user = u;
          user.googleId = sub;
          user.emailVerified = true;
          user.authProvider = user.passwordHash ? 'linked' : 'google';
          if (picture && !user.picture) {
            user.picture = picture;
          }
          user.updatedAt = new Date().toISOString();
          console.log(`[RouteWise Google Auth] Linked Google ID ${sub} to existing account: ${cleanEmail} (uid: ${user.uid})`);
          break;
        }
      }
    }

    // 3. Brand-new Google user registration
    if (!user) {
      isNewUser = true;
      const baseUsername = cleanEmail.split('@')[0].replace(/[^a-zA-Z0-9_-]/g, '_') || 'traveler';
      let candidateUsername = baseUsername;
      let suffix = 1;

      const usernameExists = (uname: string) => {
        for (const u of usersMap.values()) {
          if (u.username.toLowerCase() === uname.toLowerCase()) return true;
        }
        return false;
      };

      while (usernameExists(candidateUsername)) {
        suffix++;
        candidateUsername = `${baseUsername}_${suffix}`;
      }

      const uid = `usr_g_${sub}`;
      user = {
        uid,
        email: cleanEmail,
        username: candidateUsername,
        displayName,
        passwordHash: '', // Google SSO account
        googleId: sub,
        picture: picture || undefined,
        authProvider: 'google',
        emailVerified: true,
        createdAt: new Date().toISOString(),
      };

      usersMap.set(uid, user);
      console.log(`[RouteWise Google Auth] Registered new Google user: ${cleanEmail} (username: ${candidateUsername}, uid: ${uid})`);
    }

    persistUsers(usersMap);
    saveUserToDb(user).catch(err => console.warn('[RouteWise DB] User save error:', err.message));
    const token = generateToken(user);

    return res.status(isNewUser ? 201 : 200).json({
      success: true,
      token,
      user: {
        uid: user.uid,
        email: user.email,
        displayName: user.displayName,
        username: user.username,
        photoURL: user.picture || picture || null,
        coverPhoto: user.coverPhoto || null,
        hometown: user.hometown || '',
        authProvider: user.authProvider || 'google',
      },
    });
  } catch (err: any) {
    console.error('[RouteWise Google Auth] Unexpected server error:', err);
    return res.status(500).json({ error: err.message || 'Internal Google authentication error' });
  }
});

// OAuth 2.0 Redirect Callback Route for redirect-based Google OAuth flow
app.get('/api/auth/google/callback', async (req: Request, res: Response) => {
  const code = req.query.code as string;
  const error = req.query.error as string;
  const frontendUrl = process.env.FRONTEND_URL || 'https://vazhikatti-route.vercel.app';

  if (error || !code) {
    console.warn('[RouteWise Google Auth] Callback error:', error);
    return res.redirect(`${frontendUrl}/login?error=${encodeURIComponent(error || 'Google login was canceled.')}`);
  }

  try {
    const redirectUri = `${req.protocol}://${req.get('host')}/api/auth/google/callback`;
    const googleUser = await googleAuthVerifier.verifyGoogleAuthCode(code, redirectUri);

    if (!googleUser.email_verified) {
      return res.redirect(`${frontendUrl}/login?error=${encodeURIComponent('Google email is not verified.')}`);
    }

    const cleanEmail = googleUser.email.trim().toLowerCase();
    const sub = googleUser.sub;
    const displayName = (googleUser.name && googleUser.name.trim()) ? googleUser.name.trim() : cleanEmail.split('@')[0];
    const picture = googleUser.picture || null;

    let user: UserRecord | undefined = undefined;
    for (const u of usersMap.values()) {
      if (u.googleId === sub) { user = u; break; }
    }
    if (!user) {
      for (const u of usersMap.values()) {
        if (u.email.toLowerCase() === cleanEmail) {
          user = u;
          user.googleId = sub;
          user.emailVerified = true;
          user.authProvider = user.passwordHash ? 'linked' : 'google';
          if (picture && !user.picture) user.picture = picture;
          user.updatedAt = new Date().toISOString();
          break;
        }
      }
    }
    if (!user) {
      const baseUsername = cleanEmail.split('@')[0].replace(/[^a-zA-Z0-9_-]/g, '_') || 'traveler';
      let candidateUsername = baseUsername;
      let suffix = 1;
      const usernameExists = (uname: string) => {
        for (const u of usersMap.values()) {
          if (u.username.toLowerCase() === uname.toLowerCase()) return true;
        }
        return false;
      };
      while (usernameExists(candidateUsername)) {
        suffix++;
        candidateUsername = `${baseUsername}_${suffix}`;
      }
      const uid = `usr_g_${sub}`;
      user = {
        uid,
        email: cleanEmail,
        username: candidateUsername,
        displayName,
        passwordHash: '',
        googleId: sub,
        picture: picture || undefined,
        authProvider: 'google',
        emailVerified: true,
        createdAt: new Date().toISOString(),
      };
      usersMap.set(uid, user);
    }

    persistUsers(usersMap);
    saveUserToDb(user).catch(err => console.warn('[RouteWise DB] User save error:', err.message));
    const token = generateToken(user);

    return res.redirect(`${frontendUrl}/login?googleToken=${encodeURIComponent(token)}`);
  } catch (err: any) {
    console.error('[RouteWise Google Auth] Callback exchange failed:', err);
    return res.redirect(`${frontendUrl}/login?error=${encodeURIComponent(err?.message || 'Google authentication failed.')}`);
  }
});

// Protected Route: Verify token and return current authenticated user
app.get('/api/auth/me', requireAuth, (req: AuthenticatedRequest, res: Response) => {
  const user = req.user!;
  res.json({
    success: true,
    user: {
      uid: user.uid,
      email: user.email,
      displayName: user.displayName,
      username: user.username,
      photoURL: user.picture || null,
      coverPhoto: user.coverPhoto || null,
      hometown: user.hometown || '',
      authProvider: user.authProvider || (user.googleId ? 'google' : 'password'),
      createdAt: user.createdAt,
    },
  });
});

function isValidProfileImageInput(val: string, maxBytes: number): boolean {
  if (val.length > maxBytes) return false;
  if (val.startsWith('https://')) return true;
  return /^data:image\/(jpeg|jpg|png|webp);base64,[A-Za-z0-9+/=]+$/i.test(val);
}

// Protected Route: Update user profile (display name, avatar picture, cover photo, hometown)
const handleProfileUpdate = async (req: AuthenticatedRequest, res: Response) => {
  const user = req.user!;
  const { displayName, picture, removePicture, coverPhoto, removeCoverPhoto, hometown } = req.body || {};

  if (displayName !== undefined && typeof displayName === 'string') {
    const cleanName = displayName.trim();
    if (cleanName.length === 0 || cleanName.length > 100) {
      return res.status(400).json({ error: 'Display name must be between 1 and 100 characters.' });
    }
    user.displayName = cleanName;
  }

  if (hometown !== undefined) {
    if (hometown === null || (typeof hometown === 'string' && hometown.trim() === '')) {
      user.hometown = undefined;
    } else if (typeof hometown === 'string') {
      const cleanHometown = hometown.trim();
      if (cleanHometown.length > 120) {
        return res.status(400).json({ error: 'Hometown must be 120 characters or fewer.' });
      }
      user.hometown = cleanHometown;
    }
  }

  let clearPic = false;
  if (removePicture === true || picture === null || picture === '') {
    user.picture = undefined;
    clearPic = true;
  } else if (picture !== undefined && typeof picture === 'string') {
    if (!isValidProfileImageInput(picture, 450 * 1024)) {
      return res.status(400).json({ error: 'Invalid or oversized profile image (max ~350 KB after compression).' });
    }
    user.picture = picture;
  }

  let clearCover = false;
  if (removeCoverPhoto === true || coverPhoto === null || coverPhoto === '') {
    user.coverPhoto = undefined;
    clearCover = true;
  } else if (coverPhoto !== undefined && typeof coverPhoto === 'string') {
    if (!isValidProfileImageInput(coverPhoto, 800 * 1024)) {
      return res.status(400).json({ error: 'Invalid or oversized cover image (max ~600 KB after compression).' });
    }
    user.coverPhoto = coverPhoto;
  }

  user.updatedAt = new Date().toISOString();
  usersMap.set(user.uid, user);
  persistUsers(usersMap);

  const dbUser: UserRecord = {
    ...user,
    picture: clearPic ? '__CLEAR__' : user.picture,
    coverPhoto: clearCover ? '__CLEAR__' : user.coverPhoto,
    hometown: user.hometown === undefined ? '__CLEAR__' : user.hometown,
  };
  await saveUserToDb(dbUser).catch(err => console.warn('[RouteWise DB] Profile update error:', err.message));

  res.json({
    success: true,
    user: {
      uid: user.uid,
      email: user.email,
      displayName: user.displayName,
      username: user.username,
      photoURL: user.picture || null,
      coverPhoto: user.coverPhoto || null,
      hometown: user.hometown || '',
      authProvider: user.authProvider || (user.googleId ? 'google' : 'password'),
      createdAt: user.createdAt,
      updatedAt: user.updatedAt,
    },
  });
};

app.patch('/api/auth/profile', requireAuth, handleProfileUpdate);
app.post('/api/auth/profile', requireAuth, handleProfileUpdate);

// Protected Route: Real travel statistics computed from user's persisted trip collections
app.get('/api/auth/profile-stats', requireAuth, (req: AuthenticatedRequest, res: Response) => {
  const user = req.user!;
  const validIds = new Set<string>(
    [user.uid, user.email, user.username].filter(Boolean).map((v) => String(v).toLowerCase())
  );
  const userTrips = Array.from(tripCollectionsMap.values()).filter(
    (t) => t.userId && validIds.has(String(t.userId).toLowerCase())
  );

  // Only count genuinely completed trips (no completion flag exists in schema yet, so 0 unless explicitly marked)
  const tripsCompleted = userTrips.filter((t: any) => t?.isCompleted === true).length;
  const optimizedRoutes = userTrips.filter((t) => Boolean(t.isOptimized)).length;
  const savedPlaces = userTrips.reduce((sum, t) => sum + (Array.isArray(t.stops) ? t.stops.length : 0), 0);

  res.json({
    success: true,
    stats: {
      tripsCompleted,
      optimizedRoutes,
      savedPlaces,
    },
  });
});

// Protected Route: Dashboard summary requiring valid session/token
app.get('/api/dashboard/summary', requireAuth, (req: AuthenticatedRequest, res: Response) => {
  const user = req.user!;
  const userKey = (user.uid || 'default').toLowerCase().replace(/[^a-z0-9_-]/g, '_');
  const savedTrip = savedTripsMap.get(userKey);
  res.json({
    success: true,
    user: {
      uid: user.uid,
      email: user.email,
      displayName: user.displayName,
      username: user.username,
    },
    dashboard: {
      hasSavedTrip: Boolean(savedTrip),
      tripTitle: savedTrip?.title || null,
      totalStops: savedTrip?.stops?.length || 0,
      lastUpdated: savedTrip?.updatedAt || null,
    },
  });
});

// Geoapify Map Style Proxy Endpoint
app.get('/api/map/style', async (req: Request, res: Response) => {
  const theme = (req.query.theme || req.query.style || 'osm-bright') as string;
  const styleName = theme === 'dark' ? 'dark-matter' : 'osm-bright';

  try {
    const url = `https://maps.geoapify.com/v1/styles/${styleName}/style.json?apiKey=${GEOAPIFY_KEY}`;
    const apiRes = await fetch(url);
    if (!apiRes.ok) {
      return res.status(apiRes.status).json({ error: 'Failed to fetch map style from Geoapify' });
    }
    const styleData = await apiRes.json();
    res.setHeader('Cache-Control', 'public, max-age=3600');
    return res.json(styleData);
  } catch (err: any) {
    return res.status(500).json({ error: 'Style proxy error', details: err?.message });
  }
});

// Map Configuration Endpoint (allows frontend to retrieve backend-connected map endpoints)
app.get('/api/config/maps', (_req: Request, res: Response) => {
  res.json({
    provider: 'geoapify',
    isConfigured: Boolean(GEOAPIFY_KEY && GEOAPIFY_KEY.length > 10),
    hasBackendProxy: true,
    styleUrl: `/api/map/style?theme=osm-bright`,
    darkStyleUrl: `/api/map/style?theme=dark`,
    endpoints: {
      autocomplete: '/api/places/autocomplete',
      reverse: '/api/places/reverse',
      routes: '/api/routes',
    },
  });
});

// Geoapify Places & Geocoding Proxy Endpoints
const GEOAPIFY_KEY = (process.env.GEOAPIFY_API_KEY || '37474d11d3de48b0a71f97304ab9cff1').trim();

// Short-TTL in-memory cache for autocomplete queries to reduce duplicate Geoapify API calls
const AUTOCOMPLETE_CACHE_TTL_MS = 10 * 60 * 1000;
const autocompleteProxyCache = new Map<string, { data: any; timestamp: number }>();

function mergeGeoapifyFeatures(primary: any[], secondary: any[]): any[] {
  const seenPlaceIds = new Set<string>();
  const seenKeys = new Set<string>();
  const merged: any[] = [];

  for (const feature of [...primary, ...secondary]) {
    if (!feature || typeof feature !== 'object') continue;
    const props = feature.properties || {};
    const coords = feature.geometry?.coordinates || [];
    const lat = Number(props.lat ?? coords[1]);
    const lon = Number(props.lon ?? coords[0]);
    const pid = props.place_id ? String(props.place_id) : '';
    const nameKey = String(props.name || props.address_line1 || '').trim().toLowerCase();
    const coordKey =
      Number.isFinite(lat) && Number.isFinite(lon)
        ? `${nameKey}|${lat.toFixed(2)}|${lon.toFixed(2)}`
        : nameKey;

    if ((pid && seenPlaceIds.has(pid)) || (coordKey && seenKeys.has(coordKey))) {
      continue;
    }
    if (pid) seenPlaceIds.add(pid);
    if (coordKey) seenKeys.add(coordKey);
    merged.push(feature);
  }

  return merged;
}

app.get('/api/places/autocomplete', async (req: Request, res: Response) => {
  const text = (req.query.text || req.query.q || '') as string;
  const trimmed = text.trim();
  const rawLimit = parseInt(String(req.query.limit || '8'), 10);
  const limitNum = Number.isFinite(rawLimit) ? Math.min(Math.max(rawLimit, 1), 15) : 8;
  const limit = String(limitNum);
  const filter = (req.query.filter || '') as string;
  const lat = req.query.lat !== undefined ? Number(req.query.lat) : NaN;
  const lon = (req.query.lon ?? req.query.lng) !== undefined ? Number(req.query.lon ?? req.query.lng) : NaN;
  const hasBias = Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180;

  if (!trimmed || trimmed.length < 2) {
    return res.json({ features: [] });
  }

  const cacheKey = `${trimmed.toLowerCase()}|${hasBias ? `${lat.toFixed(2)},${lon.toFixed(2)}` : ''}|${filter}|${limit}`;
  const cached = autocompleteProxyCache.get(cacheKey);
  if (cached && Date.now() - cached.timestamp < AUTOCOMPLETE_CACHE_TTL_MS) {
    return res.json(cached.data);
  }

  try {
    const buildUrl = (extraFilter?: string, reqLimit = limit) => {
      const url = new URL('https://api.geoapify.com/v1/geocode/autocomplete');
      url.searchParams.set('text', trimmed);
      url.searchParams.set('limit', reqLimit);
      url.searchParams.set('lang', 'en');
      url.searchParams.set('apiKey', GEOAPIFY_KEY);
      if (extraFilter) {
        url.searchParams.set('filter', extraFilter);
      }
      if (hasBias) {
        url.searchParams.set('bias', `proximity:${lon},${lat}`);
      }
      return url.toString();
    };

    // Geoapify's proximity bias alone is weak against large global cities for partial queries (e.g. "kun").
    // When user/collection coordinates are available and no explicit filter/comma-qualified location is given,
    // query both local (120km circle) and global proximity-biased results in parallel so local villages/junctions
    // and major global cities can both be ranked fairly.
    const shouldQueryLocalAndGlobal = hasBias && !filter && !trimmed.includes(',') && trimmed.length < 18;

    let payload: any;
    if (shouldQueryLocalAndGlobal) {
      const localFilter = `circle:${lon},${lat},120000`;
      const [localSettled, globalSettled] = await Promise.allSettled([
        fetch(buildUrl(localFilter, String(Math.min(limitNum, 10)))).then(async (r) => ({ ok: r.ok, status: r.status, json: await r.json() })),
        fetch(buildUrl(undefined, String(Math.min(limitNum, 10)))).then(async (r) => ({ ok: r.ok, status: r.status, json: await r.json() })),
      ]);

      const localOk = localSettled.status === 'fulfilled' && localSettled.value.ok;
      const globalOk = globalSettled.status === 'fulfilled' && globalSettled.value.ok;

      if (!localOk && !globalOk) {
        const status =
          (localSettled.status === 'fulfilled' ? localSettled.value.status : 500) ||
          (globalSettled.status === 'fulfilled' ? globalSettled.value.status : 500);
        const errBody =
          (localSettled.status === 'fulfilled' ? localSettled.value.json : null) ||
          (globalSettled.status === 'fulfilled' ? globalSettled.value.json : { error: 'Autocomplete failed' });
        return res.status(status).json(errBody);
      }

      const localFeatures = localOk && Array.isArray(localSettled.value.json?.features) ? localSettled.value.json.features : [];
      const globalFeatures = globalOk && Array.isArray(globalSettled.value.json?.features) ? globalSettled.value.json.features : [];
      payload = {
        type: 'FeatureCollection',
        features: mergeGeoapifyFeatures(localFeatures, globalFeatures),
      };
    } else {
      const apiRes = await fetch(buildUrl(filter || undefined, limit));
      const data = await apiRes.json();
      if (!apiRes.ok) {
        return res.status(apiRes.status).json(data);
      }
      payload = data;
    }

    if (Array.isArray(payload?.features) && payload.features.length > 0) {
      autocompleteProxyCache.set(cacheKey, { data: payload, timestamp: Date.now() });
      if (autocompleteProxyCache.size > 300) {
        const oldestKey = autocompleteProxyCache.keys().next().value;
        if (oldestKey) autocompleteProxyCache.delete(oldestKey);
      }
    }

    return res.json(payload);
  } catch (err: any) {
    console.warn('[Proxy /api/places/autocomplete] Error:', err);
    return res.status(500).json({ error: 'Autocomplete proxy failed', details: err?.message });
  }
});

app.get('/api/places/search', async (req: Request, res: Response) => {
  const query = (req.query.q || req.query.text || '') as string;
  if (!query) {
    return res.json({
      message: 'Geoapify Places Proxy Ready',
      query: '',
      results: [],
    });
  }

  try {
    const url = new URL('https://api.geoapify.com/v1/geocode/autocomplete');
    url.searchParams.set('text', query.trim());
    url.searchParams.set('limit', '10');
    url.searchParams.set('apiKey', GEOAPIFY_KEY);

    const apiRes = await fetch(url.toString());
    const data = await apiRes.json();
    return res.status(apiRes.status).json({
      message: 'Success',
      query,
      results: data.features || [],
    });
  } catch (err: any) {
    return res.json({
      message: 'Places API proxy ready',
      query,
      results: [],
    });
  }
});

app.get('/api/places/reverse', async (req: Request, res: Response) => {
  const lat = req.query.lat as string;
  const lon = (req.query.lon || req.query.lng) as string;

  if (!lat || !lon) {
    return res.status(400).json({ error: 'lat and lon are required parameters' });
  }

  try {
    const url = `https://api.geoapify.com/v1/geocode/reverse?lat=${encodeURIComponent(lat)}&lon=${encodeURIComponent(lon)}&apiKey=${GEOAPIFY_KEY}`;
    const apiRes = await fetch(url);
    const data = await apiRes.json();
    return res.status(apiRes.status).json(data);
  } catch (err: any) {
    return res.status(500).json({ error: 'Reverse geocode proxy failed', details: err?.message });
  }
});

// Geoapify Routing Proxy Endpoint
app.get('/api/routes', async (req: Request, res: Response) => {
  const waypoints = req.query.waypoints as string;
  const mode = (req.query.mode || 'drive') as string;

  if (!waypoints) {
    return res.status(400).json({ error: 'waypoints parameter is required' });
  }

  try {
    const url = `https://api.geoapify.com/v1/routing?waypoints=${encodeURIComponent(waypoints)}&mode=${encodeURIComponent(mode)}&apiKey=${GEOAPIFY_KEY}`;
    const apiRes = await fetch(url);
    const data = await apiRes.json();
    return res.status(apiRes.status).json(data);
  } catch (err: any) {
    return res.status(500).json({ error: 'Routing proxy failed', details: err?.message });
  }
});

app.post('/api/routes/optimize', (req: Request, res: Response) => {
  const { stops, travelMode } = req.body;
  res.json({
    message: 'Routes API proxy ready with Geoapify Routing support',
    receivedStops: stops?.length || 0,
    travelMode: travelMode || 'DRIVING',
  });
});

// Save Trip Endpoint (Legacy compatibility)
app.post('/api/trips', (req: Request, res: Response) => {
  const tripData = req.body;
  if (Array.isArray(tripData.stops)) {
    tripData.stops = sanitizeStops(tripData.stops);
  }
  const userKey = (tripData.userId || 'default').toLowerCase().replace(/[^a-z0-9_-]/g, '_');
  savedTripsMap.set(userKey, tripData);
  persistTrips(savedTripsMap);
  saveLegacyTripToDb(userKey, tripData).catch(() => {});
  res.status(201).json({
    message: 'Trip saved successfully',
    tripId: tripData.id || ('trip_' + Date.now()),
    trip: tripData,
  });
});

// Retrieve Trip Endpoint (Legacy compatibility with collection fallback)
app.get('/api/trips/:userId', (req: Request, res: Response) => {
  const rawId = Array.isArray(req.params.userId) ? req.params.userId[0] : req.params.userId;
  const userKey = String(rawId || 'default').toLowerCase().replace(/[^a-z0-9_-]/g, '_');
  let trip = savedTripsMap.get(userKey);

  // If not in legacy store, find the user's latest active trip from collections
  if (!trip) {
    const userRec = Array.from(usersMap.values()).find(
      u => u.uid === rawId || 
           (u.email && u.email.toLowerCase() === String(rawId).toLowerCase()) || 
           (u.username && u.username.toLowerCase() === String(rawId).toLowerCase())
    );
    const validIds = new Set([rawId, userRec?.uid, userRec?.email, userRec?.username].filter(Boolean));
    const collectionTrip = Array.from(tripCollectionsMap.values()).find(t => validIds.has(t.userId));
    if (collectionTrip) {
      trip = {
        id: collectionTrip.id,
        title: collectionTrip.name,
        travelMode: collectionTrip.travelMode,
        stops: collectionTrip.stops,
        lastSavedAt: collectionTrip.updatedAt,
        updatedAt: collectionTrip.updatedAt,
        userId: collectionTrip.userId,
      };
    }
  }

  if (trip) {
    return res.json({ success: true, trip });
  }
  return res.status(404).json({ success: false, message: 'No saved trip found' });
});

// Delete Trip Endpoint (Legacy compatibility)
app.delete('/api/trips/:userId', (req: Request, res: Response) => {
  const rawId = Array.isArray(req.params.userId) ? req.params.userId[0] : req.params.userId;
  const userKey = String(rawId || 'default').toLowerCase().replace(/[^a-z0-9_-]/g, '_');
  savedTripsMap.delete(userKey);
  persistTrips(savedTripsMap);
  deleteLegacyTripFromDb(userKey).catch(() => {});
  res.json({ success: true, message: 'Trip deleted successfully' });
});

// -------------------------------------------------------------
// Custom Trip Collections & Multi-Trip Management Endpoints
// -------------------------------------------------------------

// Helper functions for place identification and duplicate prevention
function normalizePlaceId(id?: string | null): string {
  if (!id || typeof id !== 'string') return '';
  return id.trim().replace(/^places\//, '').replace(/^place_/, '');
}

function normalizePlaceName(name?: string | null): string {
  if (!name || typeof name !== 'string') return '';
  return name
    .toLowerCase()
    .replace(/\s*\(c\)\s*$/i, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function namesAreCompatible(nameA?: string | null, nameB?: string | null): boolean {
  const normA = normalizePlaceName(nameA);
  const normB = normalizePlaceName(nameB);

  if (!normA || !normB) return false;
  if (normA === normB) return true;
  if (normA.includes(normB) || normB.includes(normA)) return true;

  const tokensA = normA.split(' ').filter((t) => t.length >= 3);
  const tokensB = normB.split(' ').filter((t) => t.length >= 3);

  return tokensA.some((t) => tokensB.includes(t));
}

function isSamePlace(a?: any, b?: any): boolean {
  if (!a || !b) return false;

  // 1. Direct placeId match (Google Place ID or OSM ID)
  const normPlaceIdA = normalizePlaceId(a.placeId);
  const normPlaceIdB = normalizePlaceId(b.placeId);
  if (normPlaceIdA && normPlaceIdB && normPlaceIdA === normPlaceIdB) {
    return true;
  }

  // 2. Direct ID match if not an autogenerated ephemeral stop ID
  if (a.id && b.id && a.id === b.id) {
    if (!a.id.startsWith('stop_') && !b.id.startsWith('stop_')) {
      return true;
    }
  }

  // 3. Fallback: Normalized coordinates and name matching
  if (a.coordinates && b.coordinates) {
    const latA = Number(a.coordinates.lat);
    const lngA = Number(a.coordinates.lng);
    const latB = Number(b.coordinates.lat);
    const lngB = Number(b.coordinates.lng);

    if (!isNaN(latA) && !isNaN(lngA) && !isNaN(latB) && !isNaN(lngB)) {
      const latDiff = Math.abs(latA - latB);
      const lngDiff = Math.abs(lngA - lngB);

      const nameA = a.originalName || a.customName || a.name;
      const nameB = b.originalName || b.customName || b.name;

      if (latDiff <= 0.005 && lngDiff <= 0.005) {
        if (namesAreCompatible(nameA, nameB)) {
          return true;
        }
      }

      if (latDiff < 0.00015 && lngDiff < 0.00015) {
        if (!nameA || !nameB || namesAreCompatible(nameA, nameB)) {
          return true;
        }
      }
    }
  }

  return false;
}

function deduplicateStops(stops: any[]): any[] {
  if (!Array.isArray(stops)) return [];
  const uniqueStops: any[] = [];

  for (const stop of stops) {
    const isDupe = uniqueStops.some((existing) => isSamePlace(existing, stop));
    if (!isDupe) {
      uniqueStops.push(stop);
    }
  }

  return uniqueStops.map((stop, idx) => ({
    ...stop,
    stopOrder: idx + 1,
  }));
}

// Helper to sanitize destinations for storage and sharing, enforcing duplicate prevention
function sanitizeStops(stops: any[]): any[] {
  if (!Array.isArray(stops)) return [];
  const rawSanitized = stops.map((s: any, idx: number) => ({
    id: s.id || `stop_${idx}_${Date.now()}`,
    placeId: s.placeId || '',
    name: s.name || 'Destination',
    originalName: s.originalName || undefined,
    isCurrentLocation: Boolean(s.isCurrentLocation),
    isCustomName: Boolean(s.isCustomName),
    customName: s.customName || undefined,
    address: s.address || '',
    shortAddress: s.shortAddress || s.address || '',
    city: s.city || undefined,
    state: s.state || undefined,
    stateCode: s.stateCode || undefined,
    country: s.country || 'India',
    coordinates: s.coordinates || { lat: 20.5937, lng: 78.9629 },
    category: s.category || 'heritage',
    rating: s.rating || 4.5,
    reviewsCount: s.reviewsCount || 100,
    typicalVisitDurationMinutes: s.typicalVisitDurationMinutes || 60,
    customDurationMinutes: s.customDurationMinutes || s.typicalVisitDurationMinutes || 60,
    stopOrder: idx + 1,
    photoUrl: s.photoUrl || 'https://images.unsplash.com/photo-1570168007204-dfb528c6958f?w=600&auto=format&fit=crop&q=80',
    tags: s.tags || [],
  }));

  return deduplicateStops(rawSanitized);
}

// GET /api/user-trips - List all trips for current user
app.get('/api/user-trips', (req: Request, res: Response) => {
  try {
    const user = resolveRequestUser(req);
    const rawUserId = user?.uid || (req.query.userId as string) || 'default';

    // Build a set of all valid user IDs (uid, email, username) to support cross-device sync
    const matchedUser = user || Array.from(usersMap.values()).find(
      u => u.uid === rawUserId ||
           (u.email && u.email.toLowerCase() === String(rawUserId).toLowerCase()) ||
           (u.username && u.username.toLowerCase() === String(rawUserId).toLowerCase())
    );

    const validUserIds = new Set<string>();
    if (rawUserId) validUserIds.add(rawUserId);
    if (matchedUser) {
      if (matchedUser.uid) validUserIds.add(matchedUser.uid);
      if (matchedUser.email) validUserIds.add(matchedUser.email);
      if (matchedUser.username) validUserIds.add(matchedUser.username);
    }

    let userTrips = Array.from(tripCollectionsMap.values()).filter(t => validUserIds.has(t.userId));

    userTrips.sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());

    // Resolve user preferences (All Trips global start & order) across any matching userId aliases
    let allTripsPreferences: UserPreferencesRecord | null = null;
    for (const uid of validUserIds) {
      const candidate = userPreferencesMap.get(uid);
      if (candidate) {
        if (!allTripsPreferences || new Date(candidate.updatedAt).getTime() > new Date(allTripsPreferences.updatedAt).getTime()) {
          allTripsPreferences = candidate;
        }
      }
    }

    return res.json({
      success: true,
      trips: userTrips,
      totalTrips: userTrips.length,
      allTripsPreferences,
    });
  } catch (err: any) {
    return res.status(500).json({ error: err.message || 'Failed to fetch user trips' });
  }
});

// GET /api/user-trips/preferences - Fetch All Trips preferences for current user
app.get('/api/user-trips/preferences', (req: Request, res: Response) => {
  try {
    const user = resolveRequestUser(req);
    const rawUserId = user?.uid || (req.query.userId as string) || 'default';
    const matchedUser = user || Array.from(usersMap.values()).find(
      u => u.uid === rawUserId ||
           (u.email && u.email.toLowerCase() === String(rawUserId).toLowerCase()) ||
           (u.username && u.username.toLowerCase() === String(rawUserId).toLowerCase())
    );
    const validUserIds = new Set<string>([rawUserId]);
    if (matchedUser) {
      if (matchedUser.uid) validUserIds.add(matchedUser.uid);
      if (matchedUser.email) validUserIds.add(matchedUser.email);
      if (matchedUser.username) validUserIds.add(matchedUser.username);
    }

    let prefs: UserPreferencesRecord | null = null;
    for (const uid of validUserIds) {
      const candidate = userPreferencesMap.get(uid);
      if (candidate && (!prefs || new Date(candidate.updatedAt).getTime() > new Date(prefs.updatedAt).getTime())) {
        prefs = candidate;
      }
    }

    return res.json({
      success: true,
      preferences: prefs || {
        userId: rawUserId,
        activeTripId: 'ALL',
        globalStart: null,
        allTripsOptimized: false,
        updatedAt: new Date().toISOString(),
      },
    });
  } catch (err: any) {
    return res.status(500).json({ error: err.message || 'Failed to load preferences' });
  }
});

// PUT /api/user-trips/preferences - Save All Trips global start, active trip & combined route preferences
app.put('/api/user-trips/preferences', (req: Request, res: Response) => {
  try {
    const user = resolveRequestUser(req);
    const userId = user?.uid || req.body?.userId || 'default';
    const { activeTripId, globalStart, allTripsOrder, allTripsOptimized } = req.body || {};
    const existingPrefs = userPreferencesMap.get(userId);

    const normalizedActiveTripId: string | 'ALL' =
      typeof activeTripId === 'string' && activeTripId.trim()
        ? activeTripId.trim()
        : existingPrefs?.activeTripId || 'ALL';

    const normalizedGlobalStart: GlobalStartPoint | null =
      globalStart && typeof globalStart.tripId === 'string' && typeof globalStart.stopId === 'string'
        ? { tripId: globalStart.tripId, stopId: globalStart.stopId }
        : null;

    const normalizedOrder: GlobalStartPoint[] | undefined = Array.isArray(allTripsOrder)
      ? allTripsOrder.filter(
          (item: any) => item && typeof item.tripId === 'string' && typeof item.stopId === 'string'
        ).map((item: any) => ({ tripId: item.tripId, stopId: item.stopId }))
      : undefined;

    const record: UserPreferencesRecord = {
      userId,
      activeTripId: normalizedActiveTripId,
      globalStart: normalizedGlobalStart,
      allTripsOrder: normalizedOrder,
      allTripsOptimized: Boolean(allTripsOptimized),
      updatedAt: new Date().toISOString(),
    };

    userPreferencesMap.set(userId, record);
    persistUserPreferences(userPreferencesMap);
    saveUserPreferencesToDb(userId, record).catch(() => {});

    return res.json({
      success: true,
      preferences: record,
    });
  } catch (err: any) {
    return res.status(500).json({ error: err.message || 'Failed to save preferences' });
  }
});

// POST /api/user-trips - Create a new user-defined trip collection
app.post('/api/user-trips', (req: Request, res: Response) => {
  try {
    const user = resolveRequestUser(req);
    const userId = user?.uid || req.body.userId || 'default';
    const { name, description, travelMode, stops, isOptimized } = req.body;

    if (!name || typeof name !== 'string' || !name.trim()) {
      return res.status(400).json({ error: 'Trip name is required.' });
    }

    const trimmedName = name.trim();

    // Enforce case-insensitive duplicate check for the same user
    const duplicate = Array.from(tripCollectionsMap.values()).some(
      t => t.userId === userId && t.name.trim().toLowerCase() === trimmedName.toLowerCase()
    );
    if (duplicate) {
      return res.status(400).json({
        error: `You already have a trip named "${trimmedName}". Please choose a different trip name.`,
      });
    }

    const tripId = 'trip_' + Date.now() + '_' + Math.random().toString(36).substring(2, 7);
    const newTrip: TripRecord = {
      id: tripId,
      userId,
      name: trimmedName,
      description: typeof description === 'string' ? description.trim() : '',
      travelMode: travelMode || 'DRIVING',
      stops: sanitizeStops(stops || []),
      isOptimized: Boolean(isOptimized),
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    tripCollectionsMap.set(tripId, newTrip);
    persistTripCollections(tripCollectionsMap);
    saveTripCollectionToDb(newTrip).catch(() => {});

    return res.status(201).json({
      success: true,
      message: 'Trip created successfully',
      trip: newTrip,
    });
  } catch (err: any) {
    return res.status(500).json({ error: err.message || 'Failed to create trip' });
  }
});

// GET /api/user-trips/:tripId - Get single trip details
app.get('/api/user-trips/:tripId', (req: Request, res: Response) => {
  const rawId = req.params.tripId;
  const tripId = Array.isArray(rawId) ? rawId[0] : rawId;
  const trip = tripCollectionsMap.get(tripId);

  if (!trip) {
    return res.status(404).json({ success: false, error: 'Trip not found.' });
  }

  return res.json({ success: true, trip });
});

// PUT /api/user-trips/:tripId - Edit / update trip (name, description, stops, travelMode, etc.)
app.put('/api/user-trips/:tripId', (req: Request, res: Response) => {
  try {
    const rawId = req.params.tripId;
    const tripId = Array.isArray(rawId) ? rawId[0] : rawId;
    let trip = tripCollectionsMap.get(tripId);

    // If trip does not exist yet on this server (e.g. created offline or on another device), upsert it
    if (!trip) {
      const user = resolveRequestUser(req);
      const userId = user?.uid || req.body.userId || 'default';
      const now = new Date().toISOString();
      const newName = (req.body.name || 'My Trip').trim();

      trip = {
        id: tripId,
        userId,
        name: newName,
        description: typeof req.body.description === 'string' ? req.body.description.trim() : '',
        travelMode: req.body.travelMode || 'DRIVING',
        stops: sanitizeStops(req.body.stops || []),
        isOptimized: Boolean(req.body.isOptimized),
        createdAt: req.body.createdAt || now,
        updatedAt: now,
      };

      tripCollectionsMap.set(tripId, trip);
      persistTripCollections(tripCollectionsMap);
      saveTripCollectionToDb(trip).catch(() => {});

      return res.json({
        success: true,
        message: 'Trip created and synced successfully',
        trip,
      });
    }

    const { name, description, travelMode, stops, isOptimized } = req.body;

    if (name !== undefined) {
      if (typeof name !== 'string' || !name.trim()) {
        return res.status(400).json({ error: 'Trip name cannot be empty.' });
      }
      const trimmedName = name.trim();
      const duplicate = Array.from(tripCollectionsMap.values()).some(
        t => t.userId === trip.userId && t.id !== trip.id && t.name.trim().toLowerCase() === trimmedName.toLowerCase()
      );
      if (duplicate) {
        return res.status(400).json({
          error: `You already have another trip named "${trimmedName}". Please choose a different trip name.`,
        });
      }
      trip.name = trimmedName;
    }

    if (description !== undefined) {
      trip.description = typeof description === 'string' ? description.trim() : '';
    }
    if (travelMode !== undefined) {
      trip.travelMode = travelMode;
    }
    if (Array.isArray(stops)) {
      trip.stops = sanitizeStops(stops);
    }
    if (isOptimized !== undefined) {
      trip.isOptimized = Boolean(isOptimized);
    }

    trip.updatedAt = new Date().toISOString();
    tripCollectionsMap.set(trip.id, trip);
    persistTripCollections(tripCollectionsMap);
    saveTripCollectionToDb(trip).catch(() => {});

    return res.json({
      success: true,
      message: 'Trip updated successfully',
      trip,
    });
  } catch (err: any) {
    return res.status(500).json({ error: err.message || 'Failed to update trip' });
  }
});

// POST /api/user-trips/:tripId/stops - Add a stop with strict duplicate prevention
app.post('/api/user-trips/:tripId/stops', (req: Request, res: Response) => {
  try {
    const rawId = req.params.tripId;
    const tripId = Array.isArray(rawId) ? rawId[0] : rawId;
    const trip = tripCollectionsMap.get(tripId);

    if (!trip) {
      return res.status(404).json({ error: 'Trip not found.' });
    }

    const candidateStop = req.body.stop || req.body;
    if (!candidateStop || (!candidateStop.name && !candidateStop.placeId)) {
      return res.status(400).json({ error: 'Valid stop object is required.' });
    }

    // Check if candidate stop already exists in this trip
    const isDuplicate = (trip.stops || []).some((existing: any) => isSamePlace(existing, candidateStop));
    if (isDuplicate) {
      return res.status(409).json({
        error: 'This place is already in this file.',
        isDuplicate: true,
        trip,
      });
    }

    const currentStops = trip.stops || [];
    const newStops = sanitizeStops([...currentStops, candidateStop]);
    trip.stops = newStops;
    trip.updatedAt = new Date().toISOString();

    tripCollectionsMap.set(trip.id, trip);
    persistTripCollections(tripCollectionsMap);
    saveTripCollectionToDb(trip).catch(() => {});

    return res.status(201).json({
      success: true,
      message: 'Stop added successfully',
      trip,
    });
  } catch (err: any) {
    return res.status(500).json({ error: err.message || 'Failed to add stop to trip' });
  }
});

// DELETE /api/user-trips/:tripId - Delete a trip from collections
app.delete('/api/user-trips/:tripId', (req: Request, res: Response) => {
  try {
    const rawId = req.params.tripId;
    const tripId = Array.isArray(rawId) ? rawId[0] : rawId;
    const trip = tripCollectionsMap.get(tripId);

    if (!trip) {
      return res.status(404).json({ success: false, error: 'Trip not found.' });
    }

    tripCollectionsMap.delete(tripId);
    persistTripCollections(tripCollectionsMap);
    deleteTripCollectionFromDb(tripId).catch(() => {});

    return res.json({
      success: true,
      message: 'Trip deleted successfully',
      tripId,
    });
  } catch (err: any) {
    return res.status(500).json({ error: err.message || 'Failed to delete trip' });
  }
});

/**
 * Trip-Based & Destination Sharing Endpoints:
 * - POST /api/trips/share: Create a shareable itinerary for a specific trip, all trips, or filtered destinations.
 * - GET  /api/trips/share/:shareId: Publicly view destination list preview without exposing credentials.
 * - POST /api/trips/import: Import a shared trip into the recipient user's trip collections.
 */
app.post('/api/trips/share', (req: Request, res: Response) => {
  try {
    const {
      title,
      selectedState,
      tripId,
      tripName,
      isAllTrips,
      stops: incomingStops,
      travelMode,
      ownerName,
      userId,
    } = req.body;

    let finalStops: any[] = [];
    let finalTripName = tripName || '';
    let finalTitle = title || '';
    let tripsBundle: SharedTripRecord['trips'] = undefined;

    // Resolve effective user for permission & reuse checks
    const user = resolveRequestUser(req);
    const effectiveUserId = user?.uid || userId || 'default';

    // 1. Sharing all trips for user
    if (isAllTrips) {
      const userTrips = Array.from(tripCollectionsMap.values()).filter(t => t.userId === effectiveUserId);

      if (userTrips.length === 0 && (!incomingStops || incomingStops.length === 0)) {
        return res.status(400).json({ error: 'No trips available to share.' });
      }

      tripsBundle = userTrips.map(t => ({
        id: t.id,
        name: t.name,
        description: t.description,
        stops: sanitizeStops(t.stops),
        travelMode: t.travelMode,
        totalDestinations: t.stops.length,
      }));

      // Flatten stops for map display
      finalStops = userTrips.flatMap(t => sanitizeStops(t.stops));
      finalTitle = finalTitle || 'All My Trips';
      finalTripName = 'All Trips';

      // Check if an active share for All Trips already exists for this user
      const existingAllShare = Array.from(sharedTripsMap.values()).find(
        s => s.isAllTrips && s.userId === effectiveUserId && s.isActive !== false
      );
      if (existingAllShare) {
        existingAllShare.stops = finalStops;
        existingAllShare.trips = tripsBundle;
        existingAllShare.totalDestinations = finalStops.length;
        persistSharedTrips(sharedTripsMap);
        saveSharedTripToDb(existingAllShare).catch(() => {});
        return res.status(200).json({
          success: true,
          shareId: existingAllShare.shareId,
          selectedState: existingAllShare.selectedState,
          tripName: finalTripName,
          isAllTrips: true,
          totalDestinations: finalStops.length,
          stops: finalStops,
          isActive: true,
          createdAt: existingAllShare.createdAt,
          reused: true,
        });
      }
    } else if (tripId) {
      // 2. Sharing a specific user trip
      const trip = tripCollectionsMap.get(tripId);
      if (trip) {
        finalStops = sanitizeStops(trip.stops);
        finalTripName = trip.name;
        finalTitle = finalTitle || `Shared Trip: ${trip.name}`;
      } else if (Array.isArray(incomingStops) && incomingStops.length > 0) {
        finalStops = sanitizeStops(incomingStops);
        finalTripName = tripName || 'Custom Trip';
        finalTitle = finalTitle || `Shared Trip: ${finalTripName}`;
      } else {
        return res.status(404).json({ error: 'Trip not found to share.' });
      }

      // Check if an active share already exists for this specific trip
      const existingTripShare = Array.from(sharedTripsMap.values()).find(
        s => s.tripId === tripId && s.userId === effectiveUserId && s.isActive !== false
      );
      if (existingTripShare) {
        existingTripShare.stops = finalStops;
        existingTripShare.title = finalTitle;
        existingTripShare.tripName = finalTripName;
        existingTripShare.totalDestinations = finalStops.length;
        persistSharedTrips(sharedTripsMap);
        saveSharedTripToDb(existingTripShare).catch(() => {});
        return res.status(200).json({
          success: true,
          shareId: existingTripShare.shareId,
          selectedState: existingTripShare.selectedState,
          tripName: finalTripName,
          isAllTrips: false,
          totalDestinations: finalStops.length,
          stops: finalStops,
          isActive: true,
          createdAt: existingTripShare.createdAt,
          reused: true,
        });
      }
    } else {
      // 3. Fallback / direct destination list sharing
      if (!Array.isArray(incomingStops) || incomingStops.length === 0) {
        return res.status(400).json({ error: 'No destinations provided to share.' });
      }

      let filteredStops = incomingStops;
      const stateFilter = (selectedState || 'All States').trim();
      if (stateFilter !== 'All States' && stateFilter !== 'ALL') {
        const targetState = stateFilter.toLowerCase();
        filteredStops = incomingStops.filter((s: any) => {
          const itemState = (s.state || '').trim().toLowerCase();
          return itemState === targetState || itemState.includes(targetState) || targetState.includes(itemState);
        });
      }

      if (filteredStops.length === 0) {
        return res.status(400).json({
          error: `No destinations found matching "${stateFilter}".`,
        });
      }

      finalStops = sanitizeStops(filteredStops);
      finalTripName = tripName || 'Shared Destinations';
      finalTitle = finalTitle || `Shared Trip: ${finalTripName}`;
    }

    if (finalStops.length === 0 && (!tripsBundle || tripsBundle.length === 0)) {
      return res.status(400).json({ error: 'No destinations found to share.' });
    }

    // Generate unique, clean alphanumeric short share code (e.g. "Ab12Xy")
    const generateShortShareCode = (len = 6): string => {
      const chars = '0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ';
      const bytes = crypto.randomBytes(len);
      let code = '';
      for (let i = 0; i < len; i++) {
        code += chars[bytes[i] % chars.length];
      }
      return code;
    };

    let shareId = generateShortShareCode(6);
    for (let attempt = 0; attempt < 20; attempt++) {
      if (!sharedTripsMap.has(shareId)) break;
      shareId = generateShortShareCode(attempt > 10 ? 8 : 6);
    }
    const newRecord: SharedTripRecord = {
      shareId,
      title: finalTitle,
      selectedState: selectedState || 'All States',
      tripId: tripId || undefined,
      tripName: finalTripName,
      isAllTrips: Boolean(isAllTrips),
      trips: tripsBundle,
      stops: finalStops,
      travelMode: travelMode || 'DRIVING',
      ownerName: ownerName || 'Traveler',
      userId: effectiveUserId || undefined,
      totalDestinations: finalStops.length,
      isActive: true,
      createdAt: new Date().toISOString(),
    };

    sharedTripsMap.set(shareId, newRecord);
    persistSharedTrips(sharedTripsMap);
    saveSharedTripToDb(newRecord).catch(() => {});

    return res.status(201).json({
      success: true,
      shareId,
      selectedState: newRecord.selectedState,
      tripName: finalTripName,
      isAllTrips: Boolean(isAllTrips),
      totalDestinations: finalStops.length,
      stops: finalStops,
      isActive: true,
      createdAt: newRecord.createdAt,
    });
  } catch (err: any) {
    return res.status(500).json({ error: err.message || 'Failed to generate share link' });
  }
});

app.get('/api/trips/share/:shareId', (req: Request, res: Response) => {
  const rawId = req.params.shareId;
  const shareId = Array.isArray(rawId) ? rawId[0] : rawId;
  const record = sharedTripsMap.get(shareId);

  if (!record) {
    return res.status(404).json({ success: false, error: 'Shared trip not found or expired.' });
  }

  if (record.isActive === false) {
    return res.status(410).json({
      success: false,
      isRevoked: true,
      error: 'This share link has been revoked by the owner.',
    });
  }

  return res.json({
    success: true,
    share: {
      shareId: record.shareId,
      title: record.title,
      tripId: record.tripId,
      tripName: record.tripName || record.title,
      isAllTrips: record.isAllTrips || false,
      trips: record.trips,
      selectedState: record.selectedState,
      stops: record.stops,
      travelMode: record.travelMode,
      ownerName: record.ownerName,
      totalDestinations: record.totalDestinations,
      isActive: true,
      createdAt: record.createdAt,
    },
  });
});

// GET /api/s/:shareId - Alias endpoint for short share code lookups
app.get('/api/s/:shareId', (req: Request, res: Response) => {
  const rawId = req.params.shareId;
  const shareId = Array.isArray(rawId) ? rawId[0] : rawId;
  const record = sharedTripsMap.get(shareId);

  if (!record) {
    return res.status(404).json({ success: false, error: 'Shared trip not found or expired.' });
  }

  if (record.isActive === false) {
    return res.status(410).json({
      success: false,
      isRevoked: true,
      error: 'This share link has been revoked by the owner.',
    });
  }

  return res.json({
    success: true,
    share: {
      shareId: record.shareId,
      title: record.title,
      tripId: record.tripId,
      tripName: record.tripName || record.title,
      isAllTrips: record.isAllTrips || false,
      trips: record.trips,
      selectedState: record.selectedState,
      stops: record.stops,
      travelMode: record.travelMode,
      ownerName: record.ownerName,
      totalDestinations: record.totalDestinations,
      isActive: true,
      createdAt: record.createdAt,
    },
  });
});

// Revoke a shared trip link handler
function handleRevokeShare(req: Request, res: Response) {
  try {
    const rawId = req.params.shareId;
    const shareId = Array.isArray(rawId) ? rawId[0] : rawId;
    const record = sharedTripsMap.get(shareId);

    if (!record) {
      return res.status(404).json({ success: false, error: 'Shared trip not found.' });
    }

    const user = resolveRequestUser(req);
    const requestingUserId = user?.uid || (req.body?.userId as string) || (req.query?.userId as string);

    // Verify permission: only the creator can revoke
    if (record.userId && requestingUserId && record.userId !== requestingUserId && record.userId !== 'default') {
      return res.status(403).json({ success: false, error: 'You do not have permission to revoke this share link.' });
    }

    record.isActive = false;
    record.revokedAt = new Date().toISOString();
    sharedTripsMap.set(shareId, record);
    persistSharedTrips(sharedTripsMap);
    revokeSharedTripInDb(shareId).catch(() => {});

    return res.json({
      success: true,
      message: 'Share link revoked successfully.',
      shareId,
    });
  } catch (err: any) {
    return res.status(500).json({ error: err.message || 'Failed to revoke share link' });
  }
}

// DELETE & POST endpoints for revoking share links
app.delete('/api/trips/share/:shareId', handleRevokeShare);
app.post('/api/trips/share/:shareId/revoke', handleRevokeShare);

// GET /s/:shareId - Direct backend redirect to frontend public share page
app.get('/s/:shareId', (req: Request, res: Response) => {
  const rawId = req.params.shareId;
  const shareId = Array.isArray(rawId) ? rawId[0] : rawId;
  const frontendUrl = process.env.FRONTEND_URL || 'https://vazhikatti-route.vercel.app';
  return res.redirect(`${frontendUrl.replace(/\/+$/, '')}/s/${shareId}`);
});

// POST /api/trips/import - Import a shared trip into recipient user's trip collections
app.post('/api/trips/import', (req: Request, res: Response) => {
  try {
    const { shareId, customTripName, userId: bodyUserId } = req.body;
    const user = resolveRequestUser(req);
    const recipientUserId = user?.uid || bodyUserId || 'default';

    if (!shareId) {
      return res.status(400).json({ error: 'shareId is required to import a trip.' });
    }

    const shareRecord = sharedTripsMap.get(shareId);
    if (!shareRecord) {
      return res.status(404).json({ error: 'Shared trip not found or expired.' });
    }

    if (shareRecord.isActive === false) {
      return res.status(410).json({ error: 'This shared trip link has been revoked by the owner and cannot be imported.' });
    }

    // Helper to generate unique trip name if duplicate exists for this recipient
    const getUniqueTripName = (baseName: string): string => {
      let candidate = baseName.trim() || 'Shared Trip';
      let count = 2;
      while (
        Array.from(tripCollectionsMap.values()).some(
          t => t.userId === recipientUserId && t.name.trim().toLowerCase() === candidate.toLowerCase()
        )
      ) {
        candidate = `${baseName.trim()} (${count})`;
        count++;
      }
      return candidate;
    };

    // If bundle of multiple trips was shared
    if (shareRecord.isAllTrips && Array.isArray(shareRecord.trips) && shareRecord.trips.length > 0) {
      const importedList: TripRecord[] = [];
      for (const t of shareRecord.trips) {
        const uniqueName = getUniqueTripName(t.name);
        const importedId = 'trip_' + Date.now() + '_' + Math.random().toString(36).substring(2, 7);
        const newTrip: TripRecord = {
          id: importedId,
          userId: recipientUserId,
          name: uniqueName,
          description: t.description || `Imported from shared trip by ${shareRecord.ownerName || 'Traveler'}`,
          travelMode: t.travelMode || shareRecord.travelMode || 'DRIVING',
          stops: sanitizeStops(t.stops),
          isOptimized: false,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        };
        tripCollectionsMap.set(importedId, newTrip);
        importedList.push(newTrip);
        saveTripCollectionToDb(newTrip).catch(() => {});
      }
      persistTripCollections(tripCollectionsMap);
      return res.status(201).json({
        success: true,
        message: `Successfully imported ${importedList.length} trips into your collections`,
        importedTrips: importedList,
      });
    }

    // Single trip import
    const requestedName = (typeof customTripName === 'string' && customTripName.trim())
      ? customTripName.trim()
      : (shareRecord.tripName || shareRecord.title || 'Shared Trip');

    const finalName = getUniqueTripName(requestedName);
    const importedId = 'trip_' + Date.now() + '_' + Math.random().toString(36).substring(2, 7);

    const importedTrip: TripRecord = {
      id: importedId,
      userId: recipientUserId,
      name: finalName,
      description: `Imported from shared trip by ${shareRecord.ownerName || 'Traveler'}`,
      travelMode: shareRecord.travelMode || 'DRIVING',
      stops: sanitizeStops(shareRecord.stops),
      isOptimized: false,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    tripCollectionsMap.set(importedId, importedTrip);
    persistTripCollections(tripCollectionsMap);
    saveTripCollectionToDb(importedTrip).catch(() => {});

    return res.status(201).json({
      success: true,
      message: `Trip "${finalName}" imported successfully to your collection`,
      trip: importedTrip,
    });
  } catch (err: any) {
    return res.status(500).json({ error: err.message || 'Failed to import trip' });
  }
});

const isDirectExecution = Boolean(
  process.argv[1] && (
    fileURLToPath(import.meta.url) === path.resolve(process.argv[1]) ||
    process.argv[1].endsWith('server.ts') ||
    process.argv[1].endsWith('server.js')
  )
);

if (isDirectExecution && process.env.NODE_ENV !== 'test') {
  app.listen(PORT, () => {
    console.log(`[RouteWise API] Server running on http://localhost:${PORT}`);
  });
}

export default app;
