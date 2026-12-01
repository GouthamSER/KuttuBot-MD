/**
 * Simple JSON-based Database for Group Settings
 */

const fs = require('fs');
const path = require('path');
const config = require('./config');

const DB_PATH = path.join(__dirname, 'database');
const GROUPS_DB = path.join(DB_PATH, 'groups.json');
const USERS_DB = path.join(DB_PATH, 'users.json');
const WARNINGS_DB = path.join(DB_PATH, 'warnings.json');
const MODS_DB = path.join(DB_PATH, 'mods.json');
const ANTIGROUP_DB = path.join(DB_PATH, 'antigroup.json');

// ==========================================
// Storage layer
//  - No MONGODB_URI: JSON files in ./database (old behavior)
//  - MONGODB_URI set: MongoDB is source of truth. Shared by every host
//    (Koyeb, Render, Heroku...) so blocked groups, settings, mods, warnings
//    and users are the same everywhere.
// Public API stays synchronous: data lives in an in-memory cache,
// writes are pushed to Mongo in the background, other hosts' changes are
// pulled every MONGO_SYNC_INTERVAL seconds.
// ==========================================

if (!fs.existsSync(DB_PATH)) {
  fs.mkdirSync(DB_PATH, { recursive: true });
}

const DEFAULTS = {
  groups: {},
  users: {},
  warnings: {},
  mods: { moderators: [] },
  antigroup: { blockedGroups: {} }
};
const FILES = {
  groups: GROUPS_DB,
  users: USERS_DB,
  warnings: WARNINGS_DB,
  mods: MODS_DB,
  antigroup: ANTIGROUP_DB
};
const nameOf = (filePath) => Object.keys(FILES).find(k => FILES[k] === filePath);

const MONGO_URI = process.env.MONGODB_URI || process.env.MONGO_URI || config.mongoUri || '';
const MONGO_DB_NAME = process.env.MONGODB_DB || config.mongoDbName || 'kuttubot';
const SYNC_MS = Math.max(5, Number(process.env.MONGO_SYNC_INTERVAL || 30)) * 1000;

const cache = {};          // name -> live object (same shape as the old JSON file)
const snapshot = {};       // name -> { key: JSON string } last known state in Mongo
let mongoDb = null;
let pendingWrites = 0;
let writeChain = Promise.resolve();

const clone = (o) => JSON.parse(JSON.stringify(o));

// cache object <-> flat { key: value } entries (one Mongo doc per key)
const toEntries = (name, data) => {
  if (name === 'mods') {
    const out = {};
    (data?.moderators || []).forEach(id => { out[id] = true; });
    return out;
  }
  if (name === 'antigroup') return { ...(data?.blockedGroups || {}) };
  return { ...(data || {}) };
};
const fromEntries = (name, entries) => {
  if (name === 'mods') return { moderators: Object.keys(entries) };
  if (name === 'antigroup') return { blockedGroups: entries };
  return entries;
};

const readFileDB = (filePath, fallback) => {
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf-8'));
  } catch {
    return clone(fallback);
  }
};
const writeFileDB = (filePath, data) => {
  try {
    fs.writeFileSync(filePath, JSON.stringify(data, null, 2));
    return true;
  } catch (error) {
    console.error(`Error writing database: ${error.message}`);
    return false;
  }
};

// Load JSON files into cache (always, also used as Mongo seed / offline fallback)
for (const name of Object.keys(FILES)) {
  if (!fs.existsSync(FILES[name])) writeFileDB(FILES[name], DEFAULTS[name]);
  cache[name] = readFileDB(FILES[name], DEFAULTS[name]);
}

const pullFromMongo = async (name) => {
  const docs = await mongoDb.collection(name).find({}).toArray();
  const entries = {};
  const snap = {};
  for (const d of docs) {
    entries[d._id] = d.v;
    snap[d._id] = JSON.stringify(d.v);
  }
  return { entries, snap };
};

const pushToMongo = (name, data) => {
  const entries = toEntries(name, data);
  const prev = snapshot[name] || {};
  const ops = [];
  const nextSnap = {};
  for (const [k, v] of Object.entries(entries)) {
    const str = JSON.stringify(v);
    nextSnap[k] = str;
    if (prev[k] !== str) {
      ops.push({ updateOne: { filter: { _id: k }, update: { $set: { v } }, upsert: true } });
    }
  }
  for (const k of Object.keys(prev)) {
    if (!(k in entries)) ops.push({ deleteOne: { filter: { _id: k } } });
  }
  if (!ops.length) return;
  snapshot[name] = nextSnap;
  pendingWrites++;
  writeChain = writeChain
    .then(() => mongoDb.collection(name).bulkWrite(ops, { ordered: false }))
    .catch(err => console.error(`[mongo] write ${name} failed:`, err.message))
    .finally(() => { pendingWrites--; });
};

const refreshFromMongo = async () => {
  if (!mongoDb || pendingWrites > 0) return; // never clobber unsent local writes
  for (const name of Object.keys(FILES)) {
    try {
      const { entries, snap } = await pullFromMongo(name);
      if (pendingWrites > 0) return;
      cache[name] = fromEntries(name, entries);
      snapshot[name] = snap;
      writeFileDB(FILES[name], cache[name]); // local copy = offline backup
    } catch (err) {
      console.error(`[mongo] refresh ${name} failed:`, err.message);
    }
  }
};

let initPromise = null;
/**
 * Call once at startup and await it before handling messages.
 * Safe without MongoDB (no-op).
 */
const init = () => {
  if (initPromise) return initPromise;
  initPromise = (async () => {
    if (!MONGO_URI) {
      console.log('🗄️  Database: local JSON files (set MONGODB_URI to share data across hosts)');
      return false;
    }
    try {
      const { MongoClient } = require('mongodb');
      const client = new MongoClient(MONGO_URI, { serverSelectionTimeoutMS: 15000 });
      await client.connect();
      mongoDb = client.db(MONGO_DB_NAME);

      for (const name of Object.keys(FILES)) {
        const { entries, snap } = await pullFromMongo(name);
        if (Object.keys(entries).length === 0) {
          // First run on this DB: seed from local JSON (migration)
          cache[name] = readFileDB(FILES[name], DEFAULTS[name]);
          snapshot[name] = {};
          pushToMongo(name, cache[name]);
        } else {
          cache[name] = fromEntries(name, entries);
          snapshot[name] = snap;
        }
      }
      await writeChain;

      const timer = setInterval(refreshFromMongo, SYNC_MS);
      if (timer.unref) timer.unref();
      console.log(`🗄️  Database: MongoDB connected (${MONGO_DB_NAME}), sync every ${SYNC_MS / 1000}s`);
      return true;
    } catch (err) {
      mongoDb = null;
      console.error('🗄️  MongoDB failed, using local JSON files:', err.message);
      return false;
    }
  })();
  return initPromise;
};

// Read database (live cache object, mutate then writeDB like before)
const readDB = (filePath) => cache[nameOf(filePath)] || {};

// Write database
const writeDB = (filePath, data) => {
  const name = nameOf(filePath);
  if (!name) return false;
  cache[name] = data;
  const ok = writeFileDB(filePath, data);
  if (mongoDb) pushToMongo(name, data);
  return ok;
};

// Group Settings
const getGroupSettings = (groupId) => {
  const groups = readDB(GROUPS_DB);
  if (!groups[groupId]) {
    groups[groupId] = { ...config.defaultGroupSettings };
    writeDB(GROUPS_DB, groups);
  }
  return groups[groupId];
};

const updateGroupSettings = (groupId, settings) => {
  const groups = readDB(GROUPS_DB);
  groups[groupId] = { ...groups[groupId], ...settings };
  return writeDB(GROUPS_DB, groups);
};

// User Data
const getUser = (userId) => {
  const users = readDB(USERS_DB);
  if (!users[userId]) {
    users[userId] = {
      registered: Date.now(),
      premium: false,
      banned: false
    };
    writeDB(USERS_DB, users);
  }
  return users[userId];
};

const updateUser = (userId, data) => {
  const users = readDB(USERS_DB);
  users[userId] = { ...users[userId], ...data };
  return writeDB(USERS_DB, users);
};

// Warnings System
const getWarnings = (groupId, userId) => {
  const warnings = readDB(WARNINGS_DB);
  const key = `${groupId}_${userId}`;
  return warnings[key] || { count: 0, warnings: [] };
};

const addWarning = (groupId, userId, reason) => {
  const warnings = readDB(WARNINGS_DB);
  const key = `${groupId}_${userId}`;
  
  if (!warnings[key]) {
    warnings[key] = { count: 0, warnings: [] };
  }
  
  warnings[key].count++;
  warnings[key].warnings.push({
    reason,
    date: Date.now()
  });
  
  writeDB(WARNINGS_DB, warnings);
  return warnings[key];
};

const removeWarning = (groupId, userId) => {
  const warnings = readDB(WARNINGS_DB);
  const key = `${groupId}_${userId}`;
  
  if (warnings[key] && warnings[key].count > 0) {
    warnings[key].count--;
    warnings[key].warnings.pop();
    writeDB(WARNINGS_DB, warnings);
    return true;
  }
  return false;
};

const clearWarnings = (groupId, userId) => {
  const warnings = readDB(WARNINGS_DB);
  const key = `${groupId}_${userId}`;
  delete warnings[key];
  return writeDB(WARNINGS_DB, warnings);
};

// Moderators System
const getModerators = () => {
  const mods = readDB(MODS_DB);
  return mods.moderators || [];
};

const addModerator = (userId) => {
  const mods = readDB(MODS_DB);
  if (!mods.moderators) mods.moderators = [];
  if (!mods.moderators.includes(userId)) {
    mods.moderators.push(userId);
    return writeDB(MODS_DB, mods);
  }
  return false;
};

const removeModerator = (userId) => {
  const mods = readDB(MODS_DB);
  if (mods.moderators) {
    mods.moderators = mods.moderators.filter(id => id !== userId);
    return writeDB(MODS_DB, mods);
  }
  return false;
};

const isModerator = (userId) => {
  const mods = getModerators();
  return mods.includes(userId);
};

// ==========================================
// Antigroup / Blocked Groups System
// ==========================================

const normalizeGroupJid = (groupId) => {
  if (!groupId) return null;
  let id = String(groupId).trim();
  if (!id.includes('@')) {
    id = `${id}@g.us`;
  }
  return id;
};

const getBlockedGroups = () => {
  const data = readDB(ANTIGROUP_DB);
  let map = {};

  if (Array.isArray(data)) {
    data.forEach(item => {
      if (typeof item === 'string') {
        const jid = normalizeGroupJid(item);
        if (jid) map[jid] = { jid, name: '', reason: 'Manual entry', blockedAt: Date.now(), blockedBy: 'config' };
      } else if (item && item.jid) {
        const jid = normalizeGroupJid(item.jid);
        if (jid) map[jid] = { ...item, jid };
      }
    });
  } else if (data && typeof data === 'object') {
    if (data.blockedGroups && typeof data.blockedGroups === 'object' && !Array.isArray(data.blockedGroups)) {
      map = { ...data.blockedGroups };
    } else if (data.blockedGroups && Array.isArray(data.blockedGroups)) {
      data.blockedGroups.forEach(item => {
        if (typeof item === 'string') {
          const jid = normalizeGroupJid(item);
          if (jid) map[jid] = { jid, name: '', reason: 'Manual entry', blockedAt: Date.now(), blockedBy: 'config' };
        } else if (item && item.jid) {
          const jid = normalizeGroupJid(item.jid);
          if (jid) map[jid] = { ...item, jid };
        }
      });
    } else {
      Object.entries(data).forEach(([key, val]) => {
        if (key.endsWith('@g.us') || /^\d+$/.test(key)) {
          const jid = normalizeGroupJid(key);
          if (jid) {
            map[jid] = (typeof val === 'object' && val !== null)
              ? { ...val, jid }
              : { jid, name: '', reason: 'Manual entry', blockedAt: Date.now(), blockedBy: 'config' };
          }
        }
      });
    }
  }

  // Also include any hardcoded blocked groups from config.js
  try {
    delete require.cache[require.resolve('./config')];
    const liveConfig = require('./config');
    if (Array.isArray(liveConfig.blockedGroups)) {
      liveConfig.blockedGroups.forEach(bg => {
        const jid = normalizeGroupJid(bg);
        if (jid && !map[jid]) {
          map[jid] = { jid, name: '', reason: 'Config blacklist', blockedAt: Date.now(), blockedBy: 'config' };
        }
      });
    }
  } catch (e) {
    // Continue if config cannot be read
  }

  return map;
};

const isGroupBlocked = (groupId) => {
  if (!groupId) return false;
  const jid = normalizeGroupJid(groupId);
  if (!jid) return false;

  const blockedMap = getBlockedGroups();
  return Boolean(blockedMap[jid]);
};

const blockGroup = (groupId, options = {}) => {
  const jid = normalizeGroupJid(groupId);
  if (!jid) return false;

  let rawData = readDB(ANTIGROUP_DB);
  if (!rawData || typeof rawData !== 'object' || Array.isArray(rawData)) {
    rawData = { blockedGroups: {} };
  }
  if (!rawData.blockedGroups || typeof rawData.blockedGroups !== 'object' || Array.isArray(rawData.blockedGroups)) {
    rawData.blockedGroups = {};
  }

  rawData.blockedGroups[jid] = {
    jid,
    name: options.name || '',
    reason: options.reason || 'Blocked by owner',
    blockedAt: Date.now(),
    blockedBy: options.blockedBy || 'owner'
  };

  return writeDB(ANTIGROUP_DB, rawData);
};

const unblockGroup = (groupId) => {
  const jid = normalizeGroupJid(groupId);
  if (!jid) return false;

  let rawData = readDB(ANTIGROUP_DB);
  if (!rawData || typeof rawData !== 'object') return false;

  let modified = false;
  if (Array.isArray(rawData)) {
    const prevLen = rawData.length;
    rawData = rawData.filter(item => {
      const itemJid = typeof item === 'string' ? normalizeGroupJid(item) : normalizeGroupJid(item?.jid);
      return itemJid !== jid;
    });
    if (rawData.length !== prevLen) {
      writeDB(ANTIGROUP_DB, rawData);
      return true;
    }
    return false;
  }

  if (rawData.blockedGroups && typeof rawData.blockedGroups === 'object') {
    if (rawData.blockedGroups[jid]) {
      delete rawData.blockedGroups[jid];
      modified = true;
    }
  }

  if (rawData[jid]) {
    delete rawData[jid];
    modified = true;
  }

  if (modified) {
    writeDB(ANTIGROUP_DB, rawData);
    return true;
  }

  return false;
};

const getBlockedGroupsList = () => {
  const map = getBlockedGroups();
  return Object.values(map);
};

module.exports = {
  init,
  getGroupSettings,
  updateGroupSettings,
  getUser,
  updateUser,
  getWarnings,
  addWarning,
  removeWarning,
  clearWarnings,
  getModerators,
  addModerator,
  removeModerator,
  isModerator,
  getBlockedGroups,
  isGroupBlocked,
  blockGroup,
  unblockGroup,
  getBlockedGroupsList
};
