import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import {
  createUserWithEmailAndPassword,
  onAuthStateChanged,
  sendEmailVerification,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  type User,
} from 'firebase/auth';
import {
  ANALYST_EMAIL_DOMAIN,
  BOOTSTRAP_ADMIN_EMAIL,
  auth,
  googleProvider,
  isValidAnalystEmail,
  syncUserProfile,
  testConnection,
  type UserProfile,
} from '../firebase';
import { getCurrentAnalystSrd, loginAnalystSrd, logoutAnalystSrd } from '../lib/api';
import { ApiClientError, type SrdAnalystSession } from '../types';

interface AuthContextValue {
  user: User | null;
  profile: UserProfile | null;
  srdAnalyst: SrdAnalystSession | null;
  /** True ONLY for verified analysts/admins (SRD session or authorized Firebase analyst). */
  isAuthenticated: boolean;
  isAnalystAuthenticated: boolean;
  /** True when signed in with a voter Firebase account (never grants analyst access). */
  isVoterAuthenticated: boolean;
  authMethod: 'srd' | 'firebase' | null;
  analystLabel: string;
  userEmail: string;
  emailVerified: boolean;
  loading: boolean;
  signingIn: boolean;
  authError: string | null;
  authErrorCode: string | null;
  authNotice: string | null;
  authMissingKeys: string[];
  clearAuthError: () => void;
  signInWithEmail: (email: string, password: string, intent: 'voter' | 'analyst') => Promise<boolean>;
  signUpVoterWithEmail: (email: string, password: string) => Promise<boolean>;
  resendVerificationEmail: () => Promise<boolean>;
  resetPassword: (email: string) => Promise<boolean>;
  signInWithAnalystId: (analystId: string, password: string) => Promise<boolean>;
  signInWithGoogle: () => Promise<void>;
  signOutUser: () => Promise<void>;
  getIdToken: (forceRefresh?: boolean) => Promise<string | null>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

const INVALID_ANALYST_DOMAIN_MESSAGE = `Invalid analyst credentials. Only organization accounts ending in ${ANALYST_EMAIL_DOMAIN} are authorized for the analyst role. This domain is enforced to filter out unauthorized or fake analyst users.`;

function isAllowedAnalystEmail(email: string | null | undefined): boolean {
  const cleaned = (email || '').trim().toLowerCase();
  return Boolean(cleaned && (isValidAnalystEmail(cleaned) || cleaned === BOOTSTRAP_ADMIN_EMAIL));
}

function friendlyFirebaseAuthError(err: unknown): string {
  const code = (err as { code?: string })?.code || '';
  switch (code) {
    case 'auth/operation-not-allowed':
      return 'Email/Password sign-in is not yet enabled in Firebase Console (Authentication → Sign-in method → Email/Password). Enable it and retry.';
    case 'auth/invalid-email':
      return 'Enter a valid email address.';
    case 'auth/invalid-credential':
    case 'auth/wrong-password':
    case 'auth/user-not-found':
      return 'Incorrect email or password.';
    case 'auth/email-already-in-use':
      return 'An account with this email already exists. Switch to Sign in instead.';
    case 'auth/weak-password':
      return 'Choose a stronger password (at least 6 characters).';
    case 'auth/too-many-requests':
      return 'Too many attempts. Please wait a few minutes and try again.';
    case 'auth/popup-closed-by-user':
      return 'Sign-in was cancelled before finishing. Click Sign in with Google to try again.';
    case 'auth/cancelled-popup-request':
      return 'Another sign-in window is already open. Complete or close it first.';
    case 'auth/popup-blocked':
      return 'Your browser blocked the sign-in popup. Allow popups for this site and retry.';
    case 'auth/network-request-failed':
      return 'Network error while contacting Firebase Authentication. Check your connection.';
    case 'auth/unauthorized-domain':
      return 'This domain is not yet authorized in Firebase Authentication settings.';
    case 'auth/user-disabled':
      return 'This account has been disabled by an administrator.';
    default:
      return err instanceof Error
        ? err.message
        : 'Unable to complete authentication right now. Please try again.';
  }
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [srdAnalyst, setSrdAnalyst] = useState<SrdAnalystSession | null>(null);
  const [firebaseReady, setFirebaseReady] = useState(false);
  const [srdReady, setSrdReady] = useState(false);
  const [signingIn, setSigningIn] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [authErrorCode, setAuthErrorCode] = useState<string | null>(null);
  const [authNotice, setAuthNotice] = useState<string | null>(null);
  const [authMissingKeys, setAuthMissingKeys] = useState<string[]>([]);
  const pendingIntentRef = useRef<'voter' | 'analyst'>('voter');

  useEffect(() => {
    void testConnection();
    const unsubscribe = onAuthStateChanged(auth, async (nextUser) => {
      setUser(nextUser);
      if (nextUser) {
        const synced = await syncUserProfile(
          {
            uid: nextUser.uid,
            email: nextUser.email,
            displayName: nextUser.displayName,
            emailVerified: nextUser.emailVerified,
            providerData: nextUser.providerData,
          },
          pendingIntentRef.current
        );
        setProfile(synced);
      } else {
        setProfile(null);
      }
      setFirebaseReady(true);
    });

    getCurrentAnalystSrd()
      .then((res) => setSrdAnalyst(res.analyst))
      .catch(() => setSrdAnalyst(null))
      .finally(() => setSrdReady(true));

    return () => unsubscribe();
  }, []);

  const clearAuthError = useCallback(() => {
    setAuthError(null);
    setAuthErrorCode(null);
    setAuthNotice(null);
    setAuthMissingKeys([]);
  }, []);

  const signInWithEmail = useCallback(
    async (email: string, password: string, intent: 'voter' | 'analyst') => {
      clearAuthError();
      const cleanedEmail = email.trim();
      if (intent === 'analyst' && !isAllowedAnalystEmail(cleanedEmail)) {
        setAuthError(INVALID_ANALYST_DOMAIN_MESSAGE);
        setAuthErrorCode('INVALID_ANALYST_DOMAIN');
        return false;
      }

      setSigningIn(true);
      pendingIntentRef.current = intent;
      try {
        const cred = await signInWithEmailAndPassword(auth, cleanedEmail, password);
        if (intent === 'analyst' && !isAllowedAnalystEmail(cred.user.email)) {
          await signOut(auth);
          setProfile(null);
          setAuthError(INVALID_ANALYST_DOMAIN_MESSAGE);
          setAuthErrorCode('INVALID_ANALYST_DOMAIN');
          return false;
        }

        const synced = await syncUserProfile(
          {
            uid: cred.user.uid,
            email: cred.user.email,
            displayName: cred.user.displayName,
            emailVerified: cred.user.emailVerified,
            providerData: cred.user.providerData,
          },
          intent
        );
        setProfile(synced);

        if (intent === 'analyst') {
          if (!cred.user.emailVerified) {
            setAuthError(
              'Verify your analyst email address before accessing election analytics. Check your inbox for the verification link.'
            );
            setAuthErrorCode('EMAIL_NOT_VERIFIED');
            return false;
          }
          const isAuthorizedAnalyst =
            synced && (synced.role === 'analyst' || synced.role === 'admin');
          if (!isAuthorizedAnalyst) {
            await signOut(auth);
            setProfile(null);
            setAuthError(
              `This email account is not authorized for election analytics. Sign in with an authorized ${ANALYST_EMAIL_DOMAIN} account or 8-character Analyst ID.`
            );
            setAuthErrorCode('ANALYST_NOT_AUTHORIZED');
            return false;
          }
        }
        return true;
      } catch (err) {
        setAuthError(friendlyFirebaseAuthError(err));
        setAuthErrorCode((err as { code?: string })?.code || 'FIREBASE_AUTH_ERROR');
        return false;
      } finally {
        setSigningIn(false);
      }
    },
    [clearAuthError]
  );

  const signUpVoterWithEmail = useCallback(
    async (email: string, password: string) => {
      clearAuthError();
      setSigningIn(true);
      pendingIntentRef.current = 'voter';
      try {
        const cred = await createUserWithEmailAndPassword(auth, email.trim(), password);
        const synced = await syncUserProfile(
          {
            uid: cred.user.uid,
            email: cred.user.email,
            displayName: cred.user.displayName,
            emailVerified: cred.user.emailVerified,
            providerData: cred.user.providerData,
          },
          'voter'
        );
        setProfile(synced);
        try {
          await sendEmailVerification(cred.user);
          setAuthNotice('Account created. A verification link has been sent to your email.');
        } catch {
          setAuthNotice('Account created.');
        }
        return true;
      } catch (err) {
        setAuthError(friendlyFirebaseAuthError(err));
        setAuthErrorCode((err as { code?: string })?.code || 'FIREBASE_AUTH_ERROR');
        return false;
      } finally {
        setSigningIn(false);
      }
    },
    [clearAuthError]
  );

  const resendVerificationEmail = useCallback(async () => {
    if (!auth.currentUser) return false;
    clearAuthError();
    try {
      await sendEmailVerification(auth.currentUser);
      setAuthNotice('Verification email sent. Check your inbox.');
      return true;
    } catch (err) {
      setAuthError(friendlyFirebaseAuthError(err));
      return false;
    }
  }, [clearAuthError]);

  const resetPassword = useCallback(
    async (email: string) => {
      const cleaned = email.trim();
      if (!cleaned) {
        setAuthError('Enter your email address first to receive a password reset link.');
        return false;
      }
      clearAuthError();
      try {
        await sendPasswordResetEmail(auth, cleaned);
        setAuthNotice('If an account exists for that email, a password reset link has been sent.');
        return true;
      } catch (err) {
        setAuthError(friendlyFirebaseAuthError(err));
        return false;
      }
    },
    [clearAuthError]
  );

  const signInWithAnalystId = useCallback(
    async (analystId: string, password: string) => {
      clearAuthError();
      setSigningIn(true);
      try {
        const res = await loginAnalystSrd(analystId.trim(), password);
        const fullName = `${res.analyst.name} ${res.analyst.surname}`.trim();
        setSrdAnalyst({
          id: res.analyst.id,
          label: fullName ? `${fullName} (${res.analyst.id})` : res.analyst.id,
          authMethod: 'srd',
        });
        return true;
      } catch (err) {
        if (err instanceof ApiClientError) {
          setAuthError(err.message);
          setAuthErrorCode(err.code);
          setAuthMissingKeys(err.missingKeys);
        } else {
          setAuthError('Unable to sign in right now. Please try again.');
          setAuthErrorCode('NETWORK_ERROR');
        }
        return false;
      } finally {
        setSigningIn(false);
      }
    },
    [clearAuthError]
  );

  const signInWithGoogle = useCallback(async () => {
    clearAuthError();
    setSigningIn(true);
    pendingIntentRef.current = 'analyst';
    try {
      const cred = await signInWithPopup(auth, googleProvider);
      if (!isAllowedAnalystEmail(cred.user.email)) {
        await signOut(auth);
        setProfile(null);
        setAuthError(INVALID_ANALYST_DOMAIN_MESSAGE);
        setAuthErrorCode('INVALID_ANALYST_DOMAIN');
      }
    } catch (err) {
      setAuthError(friendlyFirebaseAuthError(err));
      setAuthErrorCode('FIREBASE_AUTH_ERROR');
    } finally {
      setSigningIn(false);
    }
  }, [clearAuthError]);

  const signOutUser = useCallback(async () => {
    clearAuthError();
    if (srdAnalyst) {
      try {
        await logoutAnalystSrd();
      } catch {
        // Clear client session state even if network fails
      }
      setSrdAnalyst(null);
    }
    if (auth.currentUser) {
      await signOut(auth);
      setProfile(null);
    }
  }, [srdAnalyst, clearAuthError]);

  const getIdToken = useCallback(async (forceRefresh = false): Promise<string | null> => {
    if (!auth.currentUser) return null;
    return auth.currentUser.getIdToken(forceRefresh);
  }, []);

  const isFirebaseAnalyst = Boolean(
    user &&
      user.emailVerified &&
      isAllowedAnalystEmail(user.email) &&
      profile &&
      (profile.role === 'analyst' || profile.role === 'admin')
  );
  const isAnalystAuthenticated = Boolean(srdAnalyst || isFirebaseAnalyst);
  const isVoterAuthenticated = Boolean(user && !isFirebaseAnalyst && !srdAnalyst);

  const authMethod: 'srd' | 'firebase' | null = srdAnalyst
    ? 'srd'
    : isFirebaseAnalyst
      ? 'firebase'
      : null;
  const analystLabel = srdAnalyst?.label || (isFirebaseAnalyst ? user?.email || '' : '');

  return (
    <AuthContext.Provider
      value={{
        user,
        profile,
        srdAnalyst,
        isAuthenticated: isAnalystAuthenticated,
        isAnalystAuthenticated,
        isVoterAuthenticated,
        authMethod,
        analystLabel,
        userEmail: user?.email || '',
        emailVerified: Boolean(user?.emailVerified),
        loading: !firebaseReady || !srdReady,
        signingIn,
        authError,
        authErrorCode,
        authNotice,
        authMissingKeys,
        clearAuthError,
        signInWithEmail,
        signUpVoterWithEmail,
        resendVerificationEmail,
        resetPassword,
        signInWithAnalystId,
        signInWithGoogle,
        signOutUser,
        getIdToken,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used inside AuthProvider');
  }
  return ctx;
}
