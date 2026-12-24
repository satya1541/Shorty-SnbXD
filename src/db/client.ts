import * as SQLite from 'expo-sqlite';
import type { SQLiteDatabase } from 'expo-sqlite';

import {
  CREATE_INDEXES_SQL,
  CREATE_TABLES_SQL,
  DB_NAME,
  SCHEMA_VERSION,
} from './schema';

let dbInstance: SQLiteDatabase | null = null;
let initPromise: Promise<SQLiteDatabase> | null = null;

/**
 * Initializes the YumaPlayer-compatible SQLite database (v39 schema).
 * Safe to call concurrently — subsequent callers await the same promise.
 */
export async function initDatabase(): Promise<SQLiteDatabase> {
  if (dbInstance) return dbInstance;
  if (initPromise) return initPromise;

  initPromise = (async () => {
    const db = await SQLite.openDatabaseAsync(DB_NAME);
    try {
      await db.execAsync('PRAGMA journal_mode = WAL;');
    } catch {
      // Some web SQLite builds may not support WAL; continue safely.
    }
    try {
      await db.execAsync('PRAGMA foreign_keys = ON;');
    } catch {
      // Ignore if unsupported.
    }

    await db.execAsync(CREATE_TABLES_SQL);
    await db.execAsync(CREATE_INDEXES_SQL);

    try {
      await db.execAsync(`PRAGMA user_version = ${SCHEMA_VERSION};`);
    } catch {
      // Non-fatal metadata pragma.
    }

    dbInstance = db;
    return db;
  })();

  try {
    return await initPromise;
  } catch (error) {
    initPromise = null;
    throw error;
  }
}

/**
 * Returns the active SQLiteDatabase instance.
 * Call `await initDatabase()` at app startup before invoking `getDb()`.
 */
export function getDb(): SQLiteDatabase {
  if (!dbInstance) {
    throw new Error('Database not initialized. Call await initDatabase() first.');
  }
  return dbInstance;
}

/**
 * Returns the active SQLiteDatabase instance or null if not yet initialized.
 */
export function tryGetDb(): SQLiteDatabase | null {
  return dbInstance;
}

/**
 * Closes the active database connection and resets singleton state.
 */
export async function closeDatabase(): Promise<void> {
  if (dbInstance) {
    const toClose = dbInstance;
    dbInstance = null;
    initPromise = null;
    await toClose.closeAsync();
  } else {
    initPromise = null;
  }
}
