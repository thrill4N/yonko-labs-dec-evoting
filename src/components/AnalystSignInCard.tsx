import { useState, type FormEvent } from 'react';
import { AlertCircle, CheckCircle2, Eye, EyeOff, Lock, LogIn, Mail } from 'lucide-react';
import {
  ANALYST_EMAIL_DOMAIN,
  BOOTSTRAP_ADMIN_EMAIL,
  isValidAnalystEmail,
} from '../firebase';
import { useAuth } from './AuthContext';

interface AnalystSignInCardProps {
  heading: string;
  description: string;
  eyebrow: string;
}

type AnalystAuthMethod = 'email' | 'id';

const INVALID_DOMAIN_MESSAGE = `Invalid analyst credentials. Only organization accounts ending in ${ANALYST_EMAIL_DOMAIN} are authorized for the analyst role. We use this domain to filter out fake or unauthorized users.`;

function isAllowedAnalystEmail(raw: string): boolean {
  const cleaned = raw.trim().toLowerCase();
  return Boolean(cleaned && (isValidAnalystEmail(cleaned) || cleaned === BOOTSTRAP_ADMIN_EMAIL));
}

export function AnalystSignInCard({
  heading,
  description,
  eyebrow,
}: AnalystSignInCardProps) {
  const {
    signingIn,
    authError,
    authNotice,
    authMissingKeys,
    clearAuthError,
    signInWithEmail,
    signInWithAnalystId,
    resetPassword,
    signInWithGoogle,
  } = useAuth();

  const [method, setMethod] = useState<AnalystAuthMethod>('email');
  const [email, setEmail] = useState('');
  const [analystId, setAnalystId] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [validationAlert, setValidationAlert] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<{
    email?: string;
    analystId?: string;
    password?: string;
  }>({});

  function clearErrors() {
    setValidationAlert(null);
    setFieldErrors({});
    clearAuthError();
  }

  function handleMethodChange(next: AnalystAuthMethod) {
    setMethod(next);
    setPassword('');
    clearErrors();
  }

  async function handleForgotPassword() {
    clearErrors();
    const cleanedEmail = email.trim();
    if (!cleanedEmail) {
      const msg = 'Enter your analyst email address first to receive a password reset link.';
      setFieldErrors({ email: msg });
      setValidationAlert(msg);
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanedEmail)) {
      const msg = 'Enter a valid email address.';
      setFieldErrors({ email: msg });
      setValidationAlert(msg);
      return;
    }
    if (!isAllowedAnalystEmail(cleanedEmail)) {
      setFieldErrors({
        email: `Analyst accounts must use the ${ANALYST_EMAIL_DOMAIN} domain.`,
      });
      setValidationAlert(INVALID_DOMAIN_MESSAGE);
      return;
    }
    await resetPassword(cleanedEmail);
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    clearErrors();
    const errors: { email?: string; analystId?: string; password?: string } = {};

    if (method === 'email') {
      const cleanedEmail = email.trim();
      let alertMessage: string | null = null;
      if (!cleanedEmail) {
        errors.email = 'Enter your analyst email address.';
        alertMessage = 'Enter your analyst email address and password to sign in.';
      } else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanedEmail)) {
        errors.email = 'Enter a valid email address.';
        alertMessage = 'Enter a valid organization email address ending in ' + ANALYST_EMAIL_DOMAIN + '.';
      } else if (!isAllowedAnalystEmail(cleanedEmail)) {
        errors.email = `Must end with ${ANALYST_EMAIL_DOMAIN}.`;
        alertMessage = INVALID_DOMAIN_MESSAGE;
      }
      if (!password) {
        errors.password = 'Enter your password.';
        if (!alertMessage) {
          alertMessage = 'Enter your password to sign in.';
        }
      }
      setFieldErrors(errors);
      if (Object.keys(errors).length > 0) {
        setValidationAlert(alertMessage);
        return;
      }

      const ok = await signInWithEmail(cleanedEmail, password, 'analyst');
      if (ok) setPassword('');
      return;
    }

    const cleanedId = analystId.trim();
    let alertMessage: string | null = null;
    if (!cleanedId) {
      errors.analystId = 'Enter your 8-character analyst identifier.';
      alertMessage = 'Enter your 8-character analyst ID and password to sign in.';
    } else if (!/^[A-Za-z0-9]{8}$/.test(cleanedId)) {
      errors.analystId = `Analyst ID must be exactly 8 letters or digits (${cleanedId.length} of 8 entered).`;
      alertMessage = errors.analystId;
    }
    if (!password) {
      errors.password = 'Enter your password.';
      if (!alertMessage) {
        alertMessage = 'Enter your password to sign in.';
      }
    }

    setFieldErrors(errors);
    if (Object.keys(errors).length > 0) {
      setValidationAlert(alertMessage);
      return;
    }

    const ok = await signInWithAnalystId(cleanedId, password);
    if (ok) setPassword('');
  }

  const displayedError = validationAlert || authError;

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-10 items-start panel-enter">
      <div className="lg:col-span-5 space-y-4">
        <p className="text-xs font-medium text-[#475569]">{eyebrow}</p>
        <h1 className="text-2xl sm:text-[32px] font-bold tracking-tight text-[#0B1220] leading-[1.15]">
          {heading}
        </h1>
        <p className="text-sm text-[#475569] leading-relaxed">{description}</p>
        <dl className="pt-5 border-t border-[#E2E8F0] space-y-2.5 text-sm">
          <div className="flex justify-between gap-4">
            <dt className="text-[#475569]">Required domain</dt>
            <dd className="font-mono text-xs font-semibold text-[#0B1220] self-center">
              {ANALYST_EMAIL_DOMAIN}
            </dd>
          </div>
          <div className="flex justify-between gap-4">
            <dt className="text-[#475569]">Access control</dt>
            <dd className="font-medium text-[#0B1220]">Authorized analysts only</dd>
          </div>
          <div className="flex justify-between gap-4">
            <dt className="text-[#475569]">Lockout policy</dt>
            <dd className="font-medium text-[#0B1220]">5 failed attempts (Analyst ID)</dd>
          </div>
          <div className="flex justify-between gap-4">
            <dt className="text-[#475569]">Data access</dt>
            <dd className="font-medium text-[#0B1220]">Aggregate counts only</dd>
          </div>
        </dl>
      </div>

      <section className="lg:col-span-7 bg-white border border-[#E2E8F0] rounded-2xl p-6 sm:p-10 space-y-6">
        <div>
          <h2 className="text-xl font-bold text-[#0B1220]">Analyst sign in</h2>
          <p className="text-sm text-[#475569] mt-1">
            Sign in with your <span className="font-mono text-xs font-semibold text-[#0B1220]">{ANALYST_EMAIL_DOMAIN}</span> organization email and password, 8-character analyst ID, or organization Google account.
          </p>
        </div>

        <fieldset>
          <legend className="text-sm font-semibold text-[#0B1220] mb-2.5">Sign-in method</legend>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label
              className={`flex items-center gap-2.5 min-h-[44px] px-3.5 rounded-xl border cursor-pointer text-sm font-medium transition-colors ${
                method === 'email'
                  ? 'border-[#0F1F3D] bg-[#F8FAFC] text-[#0B1220] ring-1 ring-[#0F1F3D]'
                  : 'border-[#E2E8F0] bg-white text-[#475569] hover:border-[#94A3B8]'
              }`}
            >
              <input
                type="radio"
                name="analystAuthMethod"
                value="email"
                checked={method === 'email'}
                onChange={() => handleMethodChange('email')}
                className="h-4 w-4 accent-[#0F1F3D] shrink-0"
              />
              <span>Email &amp; password</span>
            </label>
            <label
              className={`flex items-center gap-2.5 min-h-[44px] px-3.5 rounded-xl border cursor-pointer text-sm font-medium transition-colors ${
                method === 'id'
                  ? 'border-[#0F1F3D] bg-[#F8FAFC] text-[#0B1220] ring-1 ring-[#0F1F3D]'
                  : 'border-[#E2E8F0] bg-white text-[#475569] hover:border-[#94A3B8]'
              }`}
            >
              <input
                type="radio"
                name="analystAuthMethod"
                value="id"
                checked={method === 'id'}
                onChange={() => handleMethodChange('id')}
                className="h-4 w-4 accent-[#0F1F3D] shrink-0"
              />
              <span>8-character Analyst ID</span>
            </label>
          </div>
        </fieldset>

        {displayedError && (
          <div
            role="alert"
            aria-live="assertive"
            className="rounded-xl border border-[#B3261E]/35 bg-[#FEF2F2] p-4 flex items-start gap-3 text-sm text-[#7F1D1D]"
          >
            <AlertCircle className="w-5 h-5 shrink-0 mt-0.5 text-[#B3261E]" />
            <div className="space-y-1.5 min-w-0">
              <p className="font-semibold text-[#7F1D1D]">Sign-in error</p>
              <p className="leading-relaxed">{displayedError}</p>
              {authMissingKeys.length > 0 && !validationAlert && (
                <div className="flex flex-wrap gap-1.5 pt-1">
                  {authMissingKeys.map((k) => (
                    <code
                      key={k}
                      className="px-2 py-0.5 rounded bg-white border border-[#B3261E]/20 text-[11px] font-mono"
                    >
                      {k}
                    </code>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {authNotice && (
          <div
            role="status"
            className="rounded-xl border border-[#14532D]/25 bg-[#E8F3EC]/70 p-4 flex items-start gap-3 text-sm text-[#14532D]"
          >
            <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
            <p className="font-medium leading-relaxed">{authNotice}</p>
          </div>
        )}

        <form onSubmit={handleSubmit} noValidate className="space-y-5">
          {method === 'email' ? (
            <div>
              <label htmlFor="analyst-email" className="block text-sm font-semibold text-[#0B1220] mb-2">
                Email address
              </label>
              <div className="relative">
                <Mail className="w-4 h-4 text-[#475569] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  id="analyst-email"
                  type="email"
                  autoComplete="email"
                  autoCorrect="off"
                  spellCheck={false}
                  value={email}
                  onChange={(e) => {
                    setValidationAlert(null);
                    clearAuthError();
                    setEmail(e.target.value);
                    setFieldErrors((prev) => ({ ...prev, email: undefined }));
                  }}
                  placeholder={`name${ANALYST_EMAIL_DOMAIN}`}
                  aria-describedby="analyst-domain-hint"
                  aria-invalid={Boolean(fieldErrors.email)}
                  className={`w-full min-h-[48px] pl-10 pr-4 rounded-xl border bg-white text-sm text-[#0B1220] placeholder:text-[#64748B] ${
                    fieldErrors.email
                      ? 'border-[#B3261E] bg-[#FEF2F2]/30'
                      : 'border-[#CBD5E1] focus:border-[#0F1F3D]'
                  }`}
                />
              </div>
              <p id="analyst-domain-hint" className="text-xs text-[#475569] mt-2 leading-relaxed">
                Organization analysts must use an email ending in{' '}
                <span className="font-mono font-semibold text-[#0B1220]">
                  {ANALYST_EMAIL_DOMAIN}
                </span>
                . We use this domain to filter out fake or unauthorized accounts for the analyst role.
              </p>
              {fieldErrors.email && (
                <p role="alert" className="text-xs font-medium text-[#B3261E] mt-1.5">
                  {fieldErrors.email}
                </p>
              )}
            </div>
          ) : (
            <div>
              <div className="flex items-center justify-between mb-2">
                <label htmlFor="analyst-id" className="text-sm font-semibold text-[#0B1220]">
                  Analyst ID
                </label>
                <span className="text-xs font-mono tabular-nums text-[#475569]">
                  {analystId.length} / 8
                </span>
              </div>
              <input
                id="analyst-id"
                type="text"
                autoComplete="username"
                autoCorrect="off"
                spellCheck={false}
                maxLength={8}
                value={analystId}
                onChange={(e) => {
                  setValidationAlert(null);
                  clearAuthError();
                  const raw = e.target.value;
                  const cleaned = raw.replace(/[^A-Za-z0-9]/g, '').slice(0, 8);
                  setAnalystId(cleaned);
                  setFieldErrors((prev) => ({
                    ...prev,
                    analystId: /[^A-Za-z0-9]/.test(raw)
                      ? 'Only letters and digits (A–Z, 0–9) are allowed.'
                      : undefined,
                  }));
                }}
                placeholder="8-character ID"
                aria-invalid={Boolean(fieldErrors.analystId)}
                className={`w-full min-h-[48px] px-4 rounded-xl border bg-white text-base font-mono tracking-wider text-[#0B1220] placeholder:text-[#64748B] placeholder:tracking-normal placeholder:text-sm ${
                  fieldErrors.analystId
                    ? 'border-[#B3261E] bg-[#FEF2F2]/30'
                    : 'border-[#CBD5E1] focus:border-[#0F1F3D]'
                }`}
              />
              {fieldErrors.analystId && (
                <p role="alert" className="text-xs font-medium text-[#B3261E] mt-1.5">
                  {fieldErrors.analystId}
                </p>
              )}
            </div>
          )}

          <div>
            <div className="flex items-center justify-between mb-2">
              <label htmlFor="analyst-password" className="text-sm font-semibold text-[#0B1220]">
                Password
              </label>
              {method === 'email' && (
                <button
                  type="button"
                  onClick={() => void handleForgotPassword()}
                  className="text-xs font-medium text-[#0F1F3D] hover:underline cursor-pointer"
                >
                  Forgot password?
                </button>
              )}
            </div>
            <div className="relative">
              <Lock className="w-4 h-4 text-[#475569] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                id="analyst-password"
                type={showPassword ? 'text' : 'password'}
                autoComplete="current-password"
                value={password}
                onChange={(e) => {
                  setValidationAlert(null);
                  clearAuthError();
                  setPassword(e.target.value);
                  setFieldErrors((prev) => ({ ...prev, password: undefined }));
                }}
                placeholder="Enter password"
                aria-invalid={Boolean(fieldErrors.password)}
                className={`w-full min-h-[48px] pl-10 pr-12 rounded-xl border bg-white text-sm text-[#0B1220] placeholder:text-[#64748B] ${
                  fieldErrors.password
                    ? 'border-[#B3261E] bg-[#FEF2F2]/30'
                    : 'border-[#CBD5E1] focus:border-[#0F1F3D]'
                }`}
              />
              <button
                type="button"
                onClick={() => setShowPassword((v) => !v)}
                aria-label={showPassword ? 'Hide password' : 'Show password'}
                className="absolute right-1.5 top-1/2 -translate-y-1/2 w-9 h-9 flex items-center justify-center rounded-lg text-[#475569] hover:text-[#0B1220] hover:bg-[#F1F5F9] cursor-pointer"
              >
                {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
            {fieldErrors.password && (
              <p role="alert" className="text-xs font-medium text-[#B3261E] mt-1.5">
                {fieldErrors.password}
              </p>
            )}
          </div>

          <button
            type="submit"
            disabled={signingIn}
            className="w-full min-h-[48px] px-6 rounded-xl bg-[#0F1F3D] text-white text-sm font-semibold hover:bg-[#0B1220] disabled:opacity-60 inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
          >
            <LogIn className="w-4 h-4" />
            <span>{signingIn ? 'Verifying…' : 'Sign in as analyst'}</span>
          </button>
        </form>

        <div className="relative flex items-center gap-3">
          <span className="h-px flex-1 bg-[#E2E8F0]" aria-hidden="true" />
          <span className="text-xs text-[#475569]">or</span>
          <span className="h-px flex-1 bg-[#E2E8F0]" aria-hidden="true" />
        </div>

        <button
          type="button"
          disabled={signingIn}
          onClick={() => {
            setValidationAlert(null);
            void signInWithGoogle();
          }}
          className="w-full min-h-[46px] px-6 rounded-xl border border-[#CBD5E1] bg-white text-sm font-semibold text-[#0B1220] hover:bg-[#F8FAFC] disabled:opacity-60 inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
        >
          <span>Sign in with Google ({ANALYST_EMAIL_DOMAIN})</span>
        </button>
      </section>
    </div>
  );
}
