import { useState, type FormEvent } from 'react';
import { AlertCircle, ArrowLeft, Eye, EyeOff, Lock, Mail, UserPlus } from 'lucide-react';
import type { AppPath } from '../../lib/router';
import { useAuth } from '../AuthContext';
import { VoterStepIndicator } from '../VoterStepIndicator';

interface VoterSignUpPageProps {
  navigate: (next: AppPath, options?: { replace?: boolean }) => void;
}

export function VoterSignUpPage({ navigate }: VoterSignUpPageProps) {
  const { signingIn, authError, clearAuthError, signUpVoterWithEmail } = useAuth();

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [validationAlert, setValidationAlert] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<{
    email?: string;
    password?: string;
    confirmPassword?: string;
  }>({});

  function clearErrors() {
    setValidationAlert(null);
    setFieldErrors({});
    clearAuthError();
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    clearErrors();

    const errors: { email?: string; password?: string; confirmPassword?: string } = {};
    const cleanedEmail = email.trim();
    if (!cleanedEmail) {
      errors.email = 'Enter your email address.';
    } else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanedEmail)) {
      errors.email = 'Enter a valid email address.';
    }

    if (!password) {
      errors.password = 'Create a password.';
    } else if (password.length < 6) {
      errors.password = 'Password must be at least 6 characters.';
    }

    if (!confirmPassword) {
      errors.confirmPassword = 'Re-enter your password to confirm.';
    } else if (password !== confirmPassword) {
      errors.confirmPassword = 'Passwords do not match.';
    }

    setFieldErrors(errors);
    if (Object.keys(errors).length > 0) {
      setValidationAlert(
        errors.email || errors.password || errors.confirmPassword || 'Check your account details.'
      );
      return;
    }

    const ok = await signUpVoterWithEmail(cleanedEmail, password);
    if (ok) {
      setPassword('');
      setConfirmPassword('');
      navigate('/terminal/setup', { replace: true });
    }
  }

  const displayedError = validationAlert || authError;

  return (
    <div className="max-w-lg mx-auto py-4 sm:py-8 space-y-6 panel-enter">
      <VoterStepIndicator current="account" />

      <div className="space-y-1.5">
        <p className="text-xs font-semibold text-[#475569]">Voter account · New users</p>
        <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-[#0B1220]">
          Create voter account
        </h1>
        <p className="text-sm text-[#475569] leading-relaxed">
          Create your login account first. Next, you will verify your voter registration status before voting.
        </p>
      </div>

      <form
        onSubmit={handleSubmit}
        noValidate
        className="bg-white border border-[#E2E8F0] rounded-2xl p-6 sm:p-8 space-y-6 shadow-[0_1px_2px_rgba(15,23,42,0.04)]"
      >
        {displayedError && (
          <div
            role="alert"
            aria-live="assertive"
            className="rounded-xl border border-[#B3261E]/35 bg-[#FEF2F2] p-4 flex items-start gap-3 text-sm text-[#7F1D1D]"
          >
            <AlertCircle className="w-5 h-5 shrink-0 mt-0.5 text-[#B3261E]" />
            <div className="space-y-1 min-w-0">
              <p className="font-semibold text-[#7F1D1D]">Account creation error</p>
              <p className="leading-relaxed">{displayedError}</p>
            </div>
          </div>
        )}

        <div className="space-y-4">
          <div>
            <label htmlFor="signup-email" className="block text-sm font-semibold text-[#0B1220] mb-2">
              Email address
            </label>
            <div className="relative">
              <Mail className="w-4 h-4 text-[#475569] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                id="signup-email"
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
                placeholder="you@example.com"
                aria-invalid={Boolean(fieldErrors.email)}
                className={`w-full min-h-[48px] pl-10 pr-4 rounded-xl border bg-white text-sm text-[#0B1220] placeholder:text-[#64748B] ${
                  fieldErrors.email
                    ? 'border-[#B3261E] bg-[#FEF2F2]/30'
                    : 'border-[#CBD5E1] focus:border-[#0F1F3D]'
                }`}
              />
            </div>
            {fieldErrors.email && (
              <p role="alert" className="text-xs font-medium text-[#B3261E] mt-1.5">
                {fieldErrors.email}
              </p>
            )}
          </div>

          <div>
            <label
              htmlFor="signup-password"
              className="block text-sm font-semibold text-[#0B1220] mb-2"
            >
              Password
            </label>
            <div className="relative">
              <Lock className="w-4 h-4 text-[#475569] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                id="signup-password"
                type={showPassword ? 'text' : 'password'}
                autoComplete="new-password"
                value={password}
                onChange={(e) => {
                  setValidationAlert(null);
                  clearAuthError();
                  setPassword(e.target.value);
                  setFieldErrors((prev) => ({ ...prev, password: undefined }));
                }}
                placeholder="At least 6 characters"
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

          <div>
            <label
              htmlFor="signup-confirm-password"
              className="block text-sm font-semibold text-[#0B1220] mb-2"
            >
              Confirm password
            </label>
            <div className="relative">
              <Lock className="w-4 h-4 text-[#475569] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                id="signup-confirm-password"
                type={showPassword ? 'text' : 'password'}
                autoComplete="new-password"
                value={confirmPassword}
                onChange={(e) => {
                  setValidationAlert(null);
                  setConfirmPassword(e.target.value);
                  setFieldErrors((prev) => ({ ...prev, confirmPassword: undefined }));
                }}
                placeholder="Re-enter password"
                aria-invalid={Boolean(fieldErrors.confirmPassword)}
                className={`w-full min-h-[48px] pl-10 pr-4 rounded-xl border bg-white text-sm text-[#0B1220] placeholder:text-[#64748B] ${
                  fieldErrors.confirmPassword
                    ? 'border-[#B3261E] bg-[#FEF2F2]/30'
                    : 'border-[#CBD5E1] focus:border-[#0F1F3D]'
                }`}
              />
            </div>
            {fieldErrors.confirmPassword && (
              <p role="alert" className="text-xs font-medium text-[#B3261E] mt-1.5">
                {fieldErrors.confirmPassword}
              </p>
            )}
          </div>
        </div>

        <button
          type="submit"
          disabled={signingIn}
          className="w-full min-h-[48px] px-6 rounded-xl bg-[#0F1F3D] text-white text-sm font-semibold hover:bg-[#0B1220] disabled:opacity-60 inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
        >
          <UserPlus className="w-4 h-4" />
          <span>{signingIn ? 'Creating account…' : 'Create account & continue'}</span>
        </button>

        <p className="text-xs text-[#475569] text-center leading-relaxed">
          Creating a login account does not add your ID to the official DEC voter register. You will verify your registration status next.
        </p>

        <div className="pt-5 border-t border-[#E2E8F0] space-y-3">
          <p className="text-sm text-[#475569] text-center">Already have a voter account?</p>
          <button
            type="button"
            onClick={() => {
              clearErrors();
              navigate('/voter/login');
            }}
            className="w-full min-h-[46px] px-5 rounded-xl border border-[#CBD5E1] bg-white text-sm font-semibold text-[#0B1220] hover:bg-[#F8FAFC] inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
          >
            <ArrowLeft className="w-4 h-4 text-[#475569]" />
            <span>Back to voter sign in</span>
          </button>
        </div>
      </form>
    </div>
  );
}
