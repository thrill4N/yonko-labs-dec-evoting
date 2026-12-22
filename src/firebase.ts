import { initializeApp } from 'firebase/app';
import { getAuth, GoogleAuthProvider } from 'firebase/auth';
import {
  doc,
  getDoc,
  getDocFromServer,
  getFirestore,
  serverTimestamp,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import firebaseConfig from '../firebase-applet-config.json';

const app = initializeApp(firebaseConfig);

// Pass the explicit database ID from firebase-applet-config.json rather than "(default)".
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
export const auth = getAuth(app);
export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

export const BOOTSTRAP_ADMIN_EMAIL = 'nkululekofreed11@gmail.com';
export const ANALYST_EMAIL_DOMAIN = '@analyst.YonkoLab.com';
export const ANALYST_EMAIL_PATTERN = /^[A-Za-z0-9._%+-]+@analyst\.yonkolab\.com$/i;

export function isValidAnalystEmail(email: string): boolean {
  return ANALYST_EMAIL_PATTERN.test(email.trim());
}

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId: string | undefined;
    email: string | null | undefined;
    emailVerified: boolean | undefined;
    isAnonymous: boolean | undefined;
    providerInfo: Array<{
      providerId: string;
      displayName: string | null;
      email: string | null;
      photoUrl: string | null;
    }>;
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      providerInfo:
        auth.currentUser?.providerData.map((provider) => ({
          providerId: provider.providerId,
          displayName: provider.displayName,
          email: provider.email,
          photoUrl: provider.photoURL,
        })) ?? [],
    },
    operationType,
    path,
  };
  throw new Error(JSON.stringify(errInfo));
}

export type UserRole = 'voter' | 'analyst' | 'admin';

export interface UserProfile {
  uid: string;
  email: string;
  displayName: string;
  role: UserRole;
}

/**
 * Syncs a Firebase Auth user's Firestore profile while enforcing strict domain/role isolation:
 * - Only verified organization emails ending in @analyst.YonkoLab.com (or the verified
 *   bootstrap admin email) may initialize as 'analyst' / 'admin'.
 * - All other accounts strictly default to 'voter'.
 * Existing roles stored in Firestore are never overwritten by the client.
 */
export async function syncUserProfile(
  user: {
    uid: string;
    email: string | null;
    displayName: string | null;
    emailVerified: boolean;
    providerData: Array<{ providerId: string }>;
  },
  defaultRoleOnCreate: 'voter' | 'analyst' = 'voter'
): Promise<UserProfile | null> {
  if (!user.email) {
    return null;
  }

  const ref = doc(db, 'users', user.uid);
  const safeDisplayName = (
    user.displayName?.trim() ||
    user.email.split('@')[0] ||
    'User'
  ).slice(0, 120);

  const isOrgAnalyst = user.emailVerified && isValidAnalystEmail(user.email);
  const isBootstrapAdmin =
    user.emailVerified && user.email.toLowerCase() === BOOTSTRAP_ADMIN_EMAIL;

  // Match firestore.rules strictly so non-organization emails can never request analyst/admin.
  const initialRole: UserRole = isBootstrapAdmin
    ? 'admin'
    : defaultRoleOnCreate === 'analyst' && isOrgAnalyst
      ? 'analyst'
      : 'voter';

  try {
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      await setDoc(ref, {
        uid: user.uid,
        email: user.email,
        displayName: safeDisplayName,
        role: initialRole,
        createdAt: serverTimestamp(),
        lastSeenAt: serverTimestamp(),
      });
      return {
        uid: user.uid,
        email: user.email,
        displayName: safeDisplayName,
        role: initialRole,
      };
    }

    const existing = snap.data() as {
      role?: UserRole;
      displayName?: string;
    };
    const resolvedRole: UserRole =
      existing.role === 'admin'
        ? 'admin'
        : existing.role === 'analyst'
          ? 'analyst'
          : 'voter';

    await updateDoc(ref, {
      displayName: safeDisplayName,
      lastSeenAt: serverTimestamp(),
    });
    return {
      uid: user.uid,
      email: user.email,
      displayName: safeDisplayName,
      role: resolvedRole,
    };
  } catch (err) {
    console.warn('Firestore profile sync skipped:', err instanceof Error ? err.message : err);
    return {
      uid: user.uid,
      email: user.email,
      displayName: safeDisplayName,
      role: isBootstrapAdmin
        ? 'admin'
        : isOrgAnalyst && defaultRoleOnCreate === 'analyst'
          ? 'analyst'
          : 'voter',
    };
  }
}

export async function testConnection(): Promise<void> {
  try {
    await getDocFromServer(doc(db, 'users', '_health_check'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.warn('Firebase Firestore appears offline; check network connectivity.');
    }
  }
}

export { firebaseConfig };
