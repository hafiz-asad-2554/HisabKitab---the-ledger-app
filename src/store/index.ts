import AsyncStorage from '@react-native-async-storage/async-storage';
import { roundMoney } from '../utils/money';
import uuid from 'react-native-uuid';
import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';

export type SyncStatus = 'PENDING' | 'SYNCED';
export type AccessTier = 'OWNER' | 'FULL_EDITOR' | 'VIEW_ONLY_STAFF';
export type Language = 'en' | 'ur' | 'hi';
export type ExpenseCategory = 'LAND_PREP' | 'SEEDS' | 'WATER' | 'SPRAY' | 'HARVEST' | 'TRANSPORT' | 'REVENUE' | 'OTHER';
export type ExpenseType = 'EXPENSE' | 'INCOME';

export interface Transaction {
  transaction_id: string;
  custom_transaction_date: string;
  description: string;
  given_amount: number;
  taken_amount: number;
  created_by_device: string;
  client_mutation_timestamp: number;
  sync_status: SyncStatus;
}

export interface Contact {
  person_id: string;
  display_name: string;
  phone_number: string;
  email?: string;
  person_avatar_uri?: string;
  is_linked_to_device_contacts: boolean;
  device_contact_identifier?: string;
  notes?: string;
  created_at: string;
  updated_at: string;
  transactions: Transaction[];
}

export interface CropRecord {
  record_id: string;
  date: string;
  category: ExpenseCategory;
  description: string;
  amount: number;
  type: ExpenseType;
  client_mutation_timestamp: number;
  sync_status: SyncStatus;
}

export interface CropExpense {
  crop_id: string;
  crop_name: string;
  acreage: number;
    status: 'ACTIVE' | 'COMPLETED';
  created_at: string;
  updated_at?: string;
  records: CropRecord[];
}

export interface SyncLog {
  id: string;
  timestamp: number;
  message: string;
  status: 'PENDING' | 'COMPLETE' | 'ERROR';
}

export interface UserProfile {
  name: string;
  email: string;
  avatarUri?: string;
}

export interface DeletionTombstone {
  entity: 'TRANSACTION' | 'CONTACT' | 'CROP' | 'CROP_RECORD';
  id: string;
  deleted_at: number;
  device_id: string;
  is_deleted?: boolean;
}

/* ── Shared Ledger Types ── */

export type SharedLedgerType = 'PERSONAL' | 'BUSINESS_CROP';

export interface SharedLedgerGrant {
  /** Unique ID for this share grant */
  grant_id: string;
  /** The email of the user who has access */
  grantee_email: string;
  /** Which type of ledger is shared */
  ledger_type: SharedLedgerType;
  /** Drive file ID the grantee can access */
  drive_file_id: string;
  /** When access was granted */
  granted_at: string;
  /** Display name of grantee (if known) */
  grantee_name?: string;
  /**
   * Google Drive permission ID returned when the grant was created.
   * Required for a real revoke: DELETE /drive/v3/files/{fileId}/permissions/{permissionId}.
   * Grants created before this field existed have no ID and must be resolved
   * by listing permissions and matching grantee_email before deleting.
   */
  drive_permission_id?: string;
}

export interface SharedLedgerReceived {
  /** Unique ID */
  share_id: string;
  /** Owner's email */
  owner_email: string;
  /** Owner's display name */
  owner_name: string;
  /** Which type of ledger is shared */
  ledger_type: SharedLedgerType;
  /** Drive file ID to read from */
  drive_file_id: string;
  /** When we first received access */
  received_at: string;
}

/* ── Notification Types ── */

export type NotificationType = 'SHARE_REQUEST' | 'SYNC_CHANGE_REQUEST' | 'ACCESS_GRANTED' | 'ACCESS_REVOKED' | 'CHANGE_APPROVED' | 'CHANGE_DENIED';

export interface AppNotification {
  notification_id: string;
  type: NotificationType;
  title: string;
  message: string;
  timestamp: number;
  is_read: boolean;
  /** For approval workflows, the payload of changes */
  payload?: {
    requester_email: string;
    changes: Array<{
      entity_type: 'TRANSACTION' | 'CONTACT' | 'CROP_RECORD';
      entity_id: string;
      action: 'CREATE' | 'UPDATE' | 'DELETE';
      data?: any;
    }>;
  };
  /** Whether this has been acted on (approved/denied) */
  resolved?: boolean;
  resolution?: 'APPROVED' | 'DENIED';
}

/* ── State Interface ── */

interface AppState {
  contacts: Contact[];
  crops: CropExpense[];
  profile: UserProfile;
  deletionTombstones: DeletionTombstone[];
  driveFileId?: string;
  deviceId: string;
  appDisplayLanguage: Language;
  accessControlTier: AccessTier;
  biometricLockEnabled: boolean;
  sharedAccessToken?: string;
  syncLogs: SyncLog[];
  /** Whether auto-sync to Drive is enabled */
  autoSyncEnabled: boolean;
  /** Ledgers this user has shared with others */
  sharedLedgerGrants: SharedLedgerGrant[];
  /** Ledgers others have shared with this user */
  sharedLedgersReceived: SharedLedgerReceived[];
  /** Notification center */
  notifications: AppNotification[];
  /** Unread notification count */
  unreadNotificationCount: number;

  // ── Contact CRUD ──
  addContact: (name: string, phone?: string, avatar?: string, deviceContactId?: string, email?: string) => void;
  updateContact: (id: string, name: string, phone: string, notes?: string, avatar?: string | null, email?: string) => void;
  deleteContact: (id: string) => void;

  // ── Transaction CRUD ──
  addTransaction: (personId: string, description: string, given: number, taken: number, date?: string) => void;
  updateTransaction: (personId: string, transactionId: string, data: Pick<Transaction, 'description' | 'given_amount' | 'taken_amount' | 'custom_transaction_date'>) => void;
  deleteTransaction: (personId: string, transactionId: string) => void;

  // ── Crop CRUD ──
  addCrop: (name: string, acreage: number) => void;
  updateCrop: (id: string, name: string, acreage: number) => void;
  updateCropStatus: (id: string, status: 'ACTIVE' | 'COMPLETED') => void;
  deleteCrop: (id: string) => void;
  addCropRecord: (cropId: string, category: ExpenseCategory, description: string, amount: number, type: ExpenseType, date?: string) => void;
  updateCropRecord: (cropId: string, recordId: string, data: Partial<CropRecord>) => void;
  deleteCropRecord: (cropId: string, recordId: string) => void;

  // ── Profile ──
  updateProfile: (profile: UserProfile) => void;
  removeProfileAvatar: () => void;

  // ── Sync ──
  setDriveFileId: (id: string) => void;
  replaceLedgerFromSync: (contacts: Contact[], crops: CropExpense[], tombstones: DeletionTombstone[]) => void;
  setAutoSyncEnabled: (enabled: boolean) => void;

  // ── Settings (kept for backward compat, but Language/AccessTier removed from UI) ──
  setLanguage: (language: Language) => void;
  setBiometricLock: (enabled: boolean) => void;
  setAccessTier: (tier: AccessTier) => void;
  setSharedAccessToken: (token: string) => void;
  setContacts: (contacts: Contact[]) => void;
  setCrops: (crops: CropExpense[]) => void;
  addSyncLog: (message: string, status: SyncLog['status']) => void;
  markAllSynced: () => void;

  // ── Shared Ledger Management ──
  addSharedLedgerGrant: (grant: Omit<SharedLedgerGrant, 'grant_id' | 'granted_at'>) => void;
  removeSharedLedgerGrant: (grantId: string) => void;
  addSharedLedgerReceived: (share: Omit<SharedLedgerReceived, 'share_id' | 'received_at'>) => void;
  removeSharedLedgerReceived: (shareId: string) => void;

  // ── Notifications ──
  addNotification: (notification: Omit<AppNotification, 'notification_id' | 'timestamp' | 'is_read'>) => void;
  markNotificationRead: (notificationId: string) => void;
  markAllNotificationsRead: () => void;
  resolveNotification: (notificationId: string, resolution: 'APPROVED' | 'DENIED') => void;
  clearNotifications: () => void;

  // ── Change-approval application (validated, id-preserving) ──
  // Returns false (and changes nothing) when the payload is invalid, so a
  // notification is never marked APPROVED for work that was not applied.
  applyContactChange: (change: NonNullable<AppNotification['payload']>['changes'][number]) => boolean;
  applyTransactionChange: (change: NonNullable<AppNotification['payload']>['changes'][number]) => boolean;
  applyCropRecordChange: (change: NonNullable<AppNotification['payload']>['changes'][number]) => boolean;
}

const now = () => new Date().toISOString();
const mutation = () => Date.now();
const transactionSort = (items: Transaction[]) =>
  [...items].sort((a, b) =>
    a.custom_transaction_date.localeCompare(b.custom_transaction_date) ||
    a.client_mutation_timestamp - b.client_mutation_timestamp
  );

// Store-boundary validation. UI screens validate too, but imports, sync
// application and future callers must not be able to write a negative or
// otherwise malformed transaction/record by bypassing a screen.
const isFiniteNonNegative = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0;
const isValidTxAmounts = (given: unknown, taken: unknown): boolean =>
  isFiniteNonNegative(given) &&
  isFiniteNonNegative(taken) &&
  (given as number) + (taken as number) > 0;
const isValidIsoDate = (value: unknown): value is string =>
  typeof value === 'string' &&
  /^\d{4}-\d{2}-\d{2}(?:T.*)?$/.test(value) &&
  !Number.isNaN(Date.parse(value));
const isValidCropCategory = (value: unknown): value is ExpenseCategory =>
  typeof value === 'string' &&
  ['LAND_PREP', 'SEEDS', 'WATER', 'SPRAY', 'HARVEST', 'TRANSPORT', 'REVENUE', 'OTHER'].includes(value);

export const useAppStore = create<AppState>()(
  persist(
    (set, get) => ({
      contacts: [],
      crops: [],
      profile: { name: 'My HisabKitab', email: '' },
      deletionTombstones: [],
      deviceId: `device-${uuid.v4() as string}`,
      appDisplayLanguage: 'en',
      accessControlTier: 'OWNER',
      biometricLockEnabled: false,
      syncLogs: [],
      autoSyncEnabled: false,
      sharedLedgerGrants: [],
      sharedLedgersReceived: [],
      notifications: [],
      unreadNotificationCount: 0,

      // ── Contact CRUD ──
      addContact: (display_name, phone_number = '', person_avatar_uri, device_contact_identifier, email) => {
        if (!display_name.trim()) return;
        set(s => ({
          contacts: [
            ...s.contacts,
            {
              person_id: uuid.v4() as string,
              display_name: display_name.trim(),
              phone_number,
              email,
              person_avatar_uri,
              is_linked_to_device_contacts: Boolean(device_contact_identifier),
              device_contact_identifier,
              created_at: now(),
              updated_at: now(),
              transactions: [],
            },
          ],
        }));
      },

      updateContact: (id, display_name, phone_number, notes, person_avatar_uri, email) =>
        set(s => ({
          contacts: s.contacts.map(c =>
            c.person_id === id
              ? {
                  ...c,
                  display_name,
                  phone_number,
                  notes,
                  email: email !== undefined ? email : c.email,
                  person_avatar_uri: person_avatar_uri === null ? undefined : person_avatar_uri !== undefined ? person_avatar_uri : c.person_avatar_uri,
                  updated_at: now(),
                }
              : c
          ),
        })),

      deleteContact: id =>
        set(s => ({
          contacts: s.contacts.filter(c => c.person_id !== id),
          deletionTombstones: [
            ...s.deletionTombstones,
            { entity: 'CONTACT', id, deleted_at: mutation(), device_id: s.deviceId },
          ],
        })),

      // ── Transaction CRUD ──
      addTransaction: (personId, description, given, taken, date = now()) => {
        if (!description.trim() || !isValidTxAmounts(given, taken) || !isValidIsoDate(date)) return;
        if (!get().contacts.some(c => c.person_id === personId)) return;
        set(s => ({
          contacts: s.contacts.map(c =>
            c.person_id !== personId
              ? c
              : {
                  ...c,
                  updated_at: now(),
                  transactions: transactionSort([
                    ...c.transactions,
                    {
                      transaction_id: uuid.v4() as string,
                      custom_transaction_date: date,
                      description: description.trim(),
                      given_amount: roundMoney(given),
                      taken_amount: roundMoney(taken),
                      created_by_device: s.deviceId,
                      client_mutation_timestamp: mutation(),
                      sync_status: 'PENDING',
                    },
                  ]),
                }
          ),
        }));
      },

      updateTransaction: (personId, transactionId, data) => {
        const merged = {
          description: data.description,
          given_amount: roundMoney(data.given_amount),
          taken_amount: roundMoney(data.taken_amount),
          custom_transaction_date: data.custom_transaction_date,
        };
        if (
          !merged.description.trim() ||
          !isValidTxAmounts(merged.given_amount, merged.taken_amount) ||
          !isValidIsoDate(merged.custom_transaction_date)
        )
          return;
        set(s => ({
          contacts: s.contacts.map(c =>
            c.person_id !== personId
              ? c
              : {
                  ...c,
                  updated_at: now(),
                  transactions: transactionSort(
                    c.transactions.map(t =>
                      t.transaction_id === transactionId
                        ? { ...t, ...data, given_amount: merged.given_amount, taken_amount: merged.taken_amount, client_mutation_timestamp: mutation(), sync_status: 'PENDING' }
                        : t
                    )
                  ),
                }
          ),
        }));
      },

      deleteTransaction: (personId, transactionId) =>
        set(s => ({
          contacts: s.contacts.map(c =>
            c.person_id === personId
              ? { ...c, updated_at: now(), transactions: c.transactions.filter(t => t.transaction_id !== transactionId) }
              : c
          ),
          deletionTombstones: [
            ...s.deletionTombstones,
            { entity: 'TRANSACTION', id: transactionId, deleted_at: mutation(), device_id: s.deviceId },
          ],
        })),

      // ── Crop CRUD ──
      addCrop: (crop_name, acreage) => {
        if (!crop_name.trim() || !isFiniteNonNegative(acreage) || acreage === 0) return;
        set(s => ({
          crops: [
            ...s.crops,
            { crop_id: uuid.v4() as string, crop_name: crop_name.trim(), acreage, status: 'ACTIVE', created_at: now(), updated_at: now(), records: [] },
          ],
        }));
      },

      updateCrop: (id, crop_name, acreage) =>
        set(s => ({ crops: s.crops.map(c => (c.crop_id === id ? { ...c, crop_name, acreage, updated_at: now() } : c)) })),

      updateCropStatus: (id, status) =>
        set(s => ({ crops: s.crops.map(c => (c.crop_id === id ? { ...c, status, updated_at: now() } : c)) })),

      deleteCrop: id =>
        set(s => {
          const crop = s.crops.find(c => c.crop_id === id);
          return {
            crops: s.crops.filter(c => c.crop_id !== id),
            deletionTombstones: [
              ...s.deletionTombstones,
              { entity: 'CROP', id, deleted_at: mutation(), device_id: s.deviceId },
              ...(crop?.records.map(r => ({
                entity: 'CROP_RECORD' as const,
                id: r.record_id,
                deleted_at: mutation(),
                device_id: s.deviceId,
              })) || []),
            ],
          };
        }),

      addCropRecord: (cropId, category, description, amount, type, date = now()) => {
        if (
          !isValidCropCategory(category) ||
          !description.trim() ||
          !isFiniteNonNegative(amount) ||
          (type !== 'EXPENSE' && type !== 'INCOME') ||
          !isValidIsoDate(date) ||
          !get().crops.some(c => c.crop_id === cropId)
        )
          return;
        set(s => ({
          crops: s.crops.map(c =>
            c.crop_id !== cropId
              ? c
              : {
                  ...c,
                  updated_at: now(),
                  records: [
                    ...c.records,
                    {
                      record_id: uuid.v4() as string,
                      date,
                      category,
                      description: description.trim(),
                      amount: roundMoney(amount),
                      type,
                      client_mutation_timestamp: mutation(),
                      sync_status: 'PENDING',
                    },
                  ],
                }
          ),
        }));
      },

      updateCropRecord: (cropId, recordId, data) => {
        const existing = get().crops
          .find(c => c.crop_id === cropId)
          ?.records.find(r => r.record_id === recordId);
        if (!existing) return;
        const merged = { ...existing, ...data, amount: roundMoney(data.amount ?? existing.amount) };
        if (
          !isValidCropCategory(merged.category) ||
          !merged.description.trim() ||
          !isFiniteNonNegative(merged.amount) ||
          (merged.type !== 'EXPENSE' && merged.type !== 'INCOME') ||
          !isValidIsoDate(merged.date)
        )
          return;
        set(s => ({
          crops: s.crops.map(c =>
            c.crop_id !== cropId
              ? c
              : {
                  ...c,
                  updated_at: now(),
                  records: c.records.map(r =>
                    r.record_id === recordId
                      ? { ...r, ...data, amount: merged.amount, client_mutation_timestamp: mutation(), sync_status: 'PENDING' }
                      : r
                  ),
                }
          ),
        }));
      },

      deleteCropRecord: (cropId, recordId) =>
        set(s => ({
          crops: s.crops.map(c =>
            c.crop_id === cropId ? { ...c, records: c.records.filter(r => r.record_id !== recordId) } : c
          ),
          deletionTombstones: [
            ...s.deletionTombstones,
            { entity: 'CROP_RECORD', id: recordId, deleted_at: mutation(), device_id: s.deviceId, is_deleted: true },
          ],
        })),

      // ── Profile ──
      updateProfile: profile => set({ profile }),
      removeProfileAvatar: () =>
        set(s => ({ profile: { ...s.profile, avatarUri: undefined } })),

      // ── Sync ──
      setDriveFileId: driveFileId => set({ driveFileId }),
      replaceLedgerFromSync: (contacts, crops, deletionTombstones) =>
        set({ contacts, crops, deletionTombstones }),
      setAutoSyncEnabled: autoSyncEnabled => set({ autoSyncEnabled }),

      // ── Settings ──
      setLanguage: appDisplayLanguage => set({ appDisplayLanguage }),
      setBiometricLock: biometricLockEnabled => set({ biometricLockEnabled }),
      setAccessTier: accessControlTier => set({ accessControlTier }),
      setSharedAccessToken: sharedAccessToken => set({ sharedAccessToken }),
      setContacts: contacts => set({ contacts }),
      setCrops: crops => set({ crops }),
      addSyncLog: (message, status) =>
        set(s => ({
          syncLogs: [
            { id: uuid.v4() as string, timestamp: Date.now(), message, status },
            ...s.syncLogs,
          ].slice(0, 20),
        })),
      // Auto-sync loop fix: if nothing is PENDING, return the same state
      // object so Zustand subscribers see no reference change and do not
      // schedule another sync. Previously this rebuilt every array on
      // every successful sync, which re-triggered the auto-sync listener.
      markAllSynced: () =>
        set(s => {
          const hasPending =
            s.contacts.some(c => c.transactions.some(t => t.sync_status !== 'SYNCED')) ||
            s.crops.some(c => c.records.some(r => r.sync_status !== 'SYNCED'));
          if (!hasPending) return s;
          return {
            contacts: s.contacts.map(c => ({
              ...c,
              transactions: c.transactions.map(t => ({ ...t, sync_status: 'SYNCED' as SyncStatus })),
            })),
            crops: s.crops.map(c => ({
              ...c,
              records: c.records.map(r => ({ ...r, sync_status: 'SYNCED' as SyncStatus })),
            })),
          };
        }),

      // ── Shared Ledger Management ──
      addSharedLedgerGrant: grant =>
        set(s => ({
          sharedLedgerGrants: [
            ...s.sharedLedgerGrants,
            { ...grant, grant_id: uuid.v4() as string, granted_at: now() },
          ],
        })),

      removeSharedLedgerGrant: grantId =>
        set(s => ({
          sharedLedgerGrants: s.sharedLedgerGrants.filter(g => g.grant_id !== grantId),
        })),

      addSharedLedgerReceived: share =>
        set(s => ({
          sharedLedgersReceived: [
            ...s.sharedLedgersReceived,
            { ...share, share_id: uuid.v4() as string, received_at: now() },
          ],
        })),

      removeSharedLedgerReceived: shareId =>
        set(s => ({
          sharedLedgersReceived: s.sharedLedgersReceived.filter(sl => sl.share_id !== shareId),
        })),

      // ── Notifications ──
            addNotification: notification =>
        set(s => {
          const notifications = [
            {
              ...notification,
              notification_id: uuid.v4() as string,
              timestamp: Date.now(),
              is_read: false,
            },
            ...s.notifications,
                    ].slice(0, 50);
          return { notifications, unreadNotificationCount: notifications.filter(n => !n.is_read).length };
        }),

      markNotificationRead: notificationId =>
        set(s => {
          const wasUnread = s.notifications.find(n => n.notification_id === notificationId && !n.is_read);
          return {
            notifications: s.notifications.map(n =>
              n.notification_id === notificationId ? { ...n, is_read: true } : n
            ),
            unreadNotificationCount: wasUnread
              ? Math.max(0, s.unreadNotificationCount - 1)
              : s.unreadNotificationCount,
          };
        }),

      markAllNotificationsRead: () =>
        set(s => ({
          notifications: s.notifications.map(n => ({ ...n, is_read: true })),
          unreadNotificationCount: 0,
        })),

            resolveNotification: (notificationId, resolution) =>
        set(s => {
          const notifications = s.notifications.map(n =>
            n.notification_id === notificationId ? { ...n, resolved: true, resolution, is_read: true } : n
          );
          return { notifications, unreadNotificationCount: notifications.filter(n => !n.is_read).length };
        }),

      clearNotifications: () => set({ notifications: [], unreadNotificationCount: 0 }),

      // ── Validated change application ──
      // CREATE preserves the requester's stable ID (so retrying approval
      // cannot create a duplicate); UPDATE edits by ID; DELETE removes
      // and writes a tombstone so sync propagates the deletion.
      applyContactChange: change => {
        const data = change.data ?? {};
        const id = change.entity_id;
        if (!id || typeof id !== 'string') return false;
        if (change.action === 'DELETE') {
          if (!get().contacts.some(c => c.person_id === id)) return false;
          get().deleteContact(id);
          return true;
        }
        if (change.action === 'UPDATE') {
          const existing = get().contacts.find(c => c.person_id === id);
          if (!existing) return false;
          const name = data.display_name ?? existing.display_name;
          if (typeof name !== 'string' || !name.trim()) return false;
          get().updateContact(
            id,
            name,
            typeof data.phone_number === 'string' ? data.phone_number : existing.phone_number,
            typeof data.notes === 'string' ? data.notes : existing.notes,
            data.person_avatar_uri !== undefined ? data.person_avatar_uri : existing.person_avatar_uri,
            typeof data.email === 'string' ? data.email : existing.email
          );
          return true;
        }
        // CREATE
        if (get().contacts.some(c => c.person_id === id)) return true; // idempotent retry
        if (typeof data.display_name !== 'string' || !data.display_name.trim()) return false;
        set(s => ({
          contacts: [
            ...s.contacts,
            {
              person_id: id,
              display_name: data.display_name.trim(),
              phone_number: typeof data.phone_number === 'string' ? data.phone_number : '',
              email: typeof data.email === 'string' ? data.email : undefined,
              person_avatar_uri: data.person_avatar_uri,
              is_linked_to_device_contacts: false,
              notes: typeof data.notes === 'string' ? data.notes : undefined,
              created_at: now(),
              updated_at: now(),
              transactions: [],
            },
          ],
        }));
        return true;
      },

      applyTransactionChange: change => {
        const data = change.data ?? {};
        const id = change.entity_id;
        if (!id || typeof id !== 'string') return false;
        if (change.action === 'DELETE') {
          const personId = data.person_id;
          if (typeof personId !== 'string') return false;
          const contact = get().contacts.find(c => c.person_id === personId);
          if (!contact || !contact.transactions.some(t => t.transaction_id === id)) return false;
          get().deleteTransaction(personId, id);
          return true;
        }
        if (change.action === 'UPDATE') {
          const personId = data.person_id;
          if (typeof personId !== 'string') return false;
          const contact = get().contacts.find(c => c.person_id === personId);
          const existing = contact?.transactions.find(t => t.transaction_id === id);
          if (!existing) return false;
          const given = data.given_amount ?? existing.given_amount;
          const taken = data.taken_amount ?? existing.taken_amount;
          const date = data.custom_transaction_date ?? existing.custom_transaction_date;
          const description = data.description ?? existing.description;
          if (!isValidTxAmounts(given, taken) || !isValidIsoDate(date) || typeof description !== 'string' || !description.trim())
            return false;
          get().updateTransaction(personId, id, {
            description: description.trim(),
            given_amount: given,
            taken_amount: taken,
            custom_transaction_date: date,
          });
          return true;
        }
        // CREATE, preserving the requester's ID
        const personId = data.person_id;
        if (typeof personId !== 'string') return false;
        const contact = get().contacts.find(c => c.person_id === personId);
        if (!contact) return false;
        if (contact.transactions.some(t => t.transaction_id === id)) return true;
        if (
          typeof data.description !== 'string' ||
          !data.description.trim() ||
          !isValidTxAmounts(data.given_amount, data.taken_amount) ||
          !isValidIsoDate(data.custom_transaction_date ?? now())
        )
          return false;
        set(s => ({
          contacts: s.contacts.map(c =>
            c.person_id !== personId
              ? c
              : {
                  ...c,
                  updated_at: now(),
                  transactions: transactionSort([
                    ...c.transactions,
                    {
                      transaction_id: id,
                      custom_transaction_date: data.custom_transaction_date ?? now(),
                      description: String(data.description ?? '').trim(),
                      given_amount: roundMoney(data.given_amount),
                      taken_amount: roundMoney(data.taken_amount),
                      created_by_device: s.deviceId,
                      client_mutation_timestamp: mutation(),
                      sync_status: 'PENDING',
                    },
                  ]),
                }
          ),
        }));
        return true;
      },

      applyCropRecordChange: change => {
        const data = change.data ?? {};
        const id = change.entity_id;
        if (!id || typeof id !== 'string') return false;
        if (change.action === 'DELETE') {
          const cropId = data.crop_id;
          if (typeof cropId !== 'string') return false;
          const crop = get().crops.find(c => c.crop_id === cropId);
          if (!crop || !crop.records.some(r => r.record_id === id)) return false;
          get().deleteCropRecord(cropId, id);
          return true;
        }
        if (change.action === 'UPDATE') {
          const cropId = data.crop_id;
          if (typeof cropId !== 'string') return false;
          const crop = get().crops.find(c => c.crop_id === cropId);
          const existing = crop?.records.find(r => r.record_id === id);
          if (!existing) return false;
          const merged = { ...existing, ...data };
          if (
            !isValidCropCategory(merged.category) ||
            !isFiniteNonNegative(merged.amount) ||
            !isValidIsoDate(merged.date) ||
            typeof merged.description !== 'string' ||
            !merged.description.trim()
          )
            return false;
          get().updateCropRecord(cropId, id, {
            category: merged.category,
            description: merged.description.trim(),
            amount: merged.amount,
            type: merged.type,
            date: merged.date,
          });
          return true;
        }
        const cropId = data.crop_id;
        if (typeof cropId !== 'string') return false;
        const crop = get().crops.find(c => c.crop_id === cropId);
        if (!crop) return false;
        if (crop.records.some(r => r.record_id === id)) return true;
        if (
          !isValidCropCategory(data.category) ||
          !isFiniteNonNegative(data.amount) ||
          !isValidIsoDate(data.date ?? now()) ||
          (data.type !== 'EXPENSE' && data.type !== 'INCOME')
        )
          return false;
        set(s => ({
          crops: s.crops.map(c =>
            c.crop_id !== cropId
              ? c
              : {
                  ...c,
                  updated_at: now(),
                  records: [
                    ...c.records,
                    {
                      record_id: id,
                      date: data.date ?? now(),
                      category: data.category,
                      description: String(data.description ?? '').trim(),
                      amount: roundMoney(data.amount),
                      type: data.type,
                      client_mutation_timestamp: mutation(),
                      sync_status: 'PENDING',
                    },
                  ],
                }
          ),
        }));
        return true;
      },
    }),
    {
      name: 'hisabkitab-local-ledger',
      storage: createJSONStorage(() => AsyncStorage),
    }
  )
);
