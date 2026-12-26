import { initializeApp, getApps, getApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  signInWithPopup,
  signInWithRedirect,
  getRedirectResult,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  signOut,
  updateProfile,
  User
} from 'firebase/auth';
import {
  getFirestore,
  doc,
  getDocFromServer,
  setDoc,
  serverTimestamp
} from 'firebase/firestore';
import firebaseAppletConfig from '../../firebase-applet-config.json';

export const firebaseConfig = firebaseAppletConfig;

// Initialize Firebase safely (avoid duplicate app initialization)
export const firebaseApp = !getApps().length ? initializeApp(firebaseConfig) : getApp();
export const firebaseAuth = getAuth(firebaseApp);

// Always pass the provisioned named Firestore database ID explicitly
export const db = getFirestore(firebaseApp, firebaseConfig.firestoreDatabaseId);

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
    userId?: string;
    email?: string | null;
    emailVerified?: boolean;
    isAnonymous?: boolean;
    tenantId?: string | null;
    providerInfo: {
      providerId: string;
      displayName: string | null;
      email: string | null;
      photoUrl: string | null;
    }[];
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
      userId: firebaseAuth.currentUser?.uid,
      email: firebaseAuth.currentUser?.email,
      emailVerified: firebaseAuth.currentUser?.emailVerified,
      isAnonymous: firebaseAuth.currentUser?.isAnonymous,
      tenantId: firebaseAuth.currentUser?.tenantId,
      providerInfo:
        firebaseAuth.currentUser?.providerData.map((provider) => ({
          providerId: provider.providerId,
          displayName: provider.displayName,
          email: provider.email,
          photoUrl: provider.photoURL,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export async function testConnection(): Promise<boolean> {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
    return true;
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.warn('[Firebase] Client is offline; Firestore will reconnect automatically.');
    }
    return false;
  }
}

/**
 * Syncs only non-privileged user profile metadata to Firestore (/users/{uid}).
 * Paid subscription entitlements are authoritatively stored in Supabase via Google Cloud server.ts.
 */
export async function syncFirebaseUserProfile(user: User, phone?: string): Promise<void> {
  if (!user?.uid) return;
  const userPath = `users/${user.uid}`;
  try {
    const payload: Record<string, unknown> = {
      uid: user.uid,
      email: (user.email || '').trim().toLowerCase(),
      displayName: (user.displayName || '').trim().slice(0, 120),
      updatedAt: serverTimestamp(),
    };
    if (phone && phone.trim().length > 0) {
      payload.phone = phone.trim().slice(0, 20);
    }
    await setDoc(doc(db, 'users', user.uid), payload, { merge: true });
  } catch (error) {
    // Non-blocking mirror: never break app flow if offline or unverified email
    try {
      handleFirestoreError(error, OperationType.WRITE, userPath);
    } catch {
      // Logged in handleFirestoreError
    }
  }
}

export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

/**
 * Signs in with Google using popup, with automatic fallback to redirect on mobile or restrictive browsers
 */
export async function signInWithGoogle(): Promise<User> {
  try {
    const result = await signInWithPopup(firebaseAuth, googleProvider);
    return result.user;
  } catch (error: any) {
    if (
      error.code === 'auth/popup-blocked' ||
      error.code === 'auth/popup-closed-by-user' ||
      error.code === 'auth/cancelled-popup-request'
    ) {
      await signInWithRedirect(firebaseAuth, googleProvider);
      const redirectResult = await getRedirectResult(firebaseAuth);
      if (redirectResult && redirectResult.user) {
        return redirectResult.user;
      }
    }
    throw error;
  }
}

/**
 * Sign in with Email and Password
 */
export async function signInWithEmail(email: string, pass: string): Promise<User> {
  const cred = await signInWithEmailAndPassword(firebaseAuth, email, pass);
  return cred.user;
}

/**
 * Sign up with Email and Password
 */
export async function signUpWithEmail(email: string, pass: string, displayName?: string): Promise<User> {
  const cred = await createUserWithEmailAndPassword(firebaseAuth, email, pass);
  if (displayName && cred.user) {
    try {
      await updateProfile(cred.user, { displayName });
    } catch {}
  }
  return cred.user;
}

/**
 * Sign out
 */
export async function logoutFirebase(): Promise<void> {
  await signOut(firebaseAuth);
}

export type { User };
