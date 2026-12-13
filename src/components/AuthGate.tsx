import { useState, type FormEvent } from 'react';
import {
  Building2,
  GraduationCap,
  LogIn,
  Phone,
  ShieldCheck,
  UserCheck,
} from 'lucide-react';
import type { PortalSessionInfo } from '../../shared/types';
import { backendApi } from '../lib/apiClient';

type AuthModeTab = 'student' | 'teacher' | 'admin';

interface AuthGateProps {
  authLoading: boolean;
  authError: string | null;
  onGoogleAdminSignIn: () => Promise<void>;
  onOtpVerified: (token: string, session: PortalSessionInfo) => Promise<void>;
}

export function AuthGate({
  authLoading,
  authError,
  onGoogleAdminSignIn,
  onOtpVerified,
}: AuthGateProps) {
  const [selectedTab, setSelectedTab] = useState<AuthModeTab>('student');

  const [institutionId, setInstitutionId] = useState('');
  const [showInstitutionInput, setShowInstitutionInput] = useState(false);
  const [userId, setUserId] = useState('');
  const [mobileNumber, setMobileNumber] = useState('');

  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  function handleTabSwitch(tab: AuthModeTab) {
    setSelectedTab(tab);
    setFormError(null);
  }

  async function handleDirectLoginSubmit(e: FormEvent) {
    e.preventDefault();
    if (selectedTab === 'admin' || busy) return;
    setBusy(true);
    setFormError(null);
    try {
      const res = await backendApi.directLogin({
        ...(institutionId.trim() ? { institutionId: institutionId.trim().toUpperCase() } : {}),
        userId: userId.trim().toUpperCase(),
        role: selectedTab,
        mobileNumber: mobileNumber.trim(),
      });
      await onOtpVerified(res.token, res.session);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to sign in.';
      if (msg.includes('Multiple institutions')) {
        setShowInstitutionInput(true);
      }
      setFormError(msg);
    } finally {
      setBusy(false);
    }
  }

  const displayError = formError || authError;
  const mobileDigits = mobileNumber.replace(/\D/g, '');

  return (
    <div className="min-h-screen bg-[#F8FAFC] flex flex-col justify-center px-4 py-10">
      <div className="max-w-lg w-full mx-auto rounded-2xl bg-white border border-slate-200 shadow-xs overflow-hidden">
        {/* Header */}
        <div className="px-6 sm:px-8 pt-7 pb-5 border-b border-slate-200">
          <div className="flex items-center justify-between gap-3">
            <div className="font-display text-2xl font-bold text-slate-900 tracking-tight">
              ClassPulse AI
            </div>
            <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700">
              <ShieldCheck className="w-4 h-4" />
              Institution Verified
            </span>
          </div>
          <p className="mt-1.5 text-xs sm:text-sm text-slate-600 leading-relaxed">
            Sign in using your institution user ID and registered mobile number, or continue as an Institution Administrator.
          </p>

          {/* 3 Login Option Tabs: Student, Teacher, Admin */}
          <div
            role="tablist"
            aria-label="Select login type"
            className="mt-5 grid grid-cols-3 gap-1.5 sm:gap-2 rounded-xl bg-slate-100 p-1"
          >
            <button
              type="button"
              role="tab"
              aria-selected={selectedTab === 'student'}
              onClick={() => handleTabSwitch('student')}
              className={`min-h-[44px] px-1.5 sm:px-2 py-2 rounded-lg text-[11px] sm:text-xs font-semibold transition-colors inline-flex items-center justify-center gap-1 sm:gap-1.5 ${
                selectedTab === 'student'
                  ? 'bg-white text-blue-700 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <GraduationCap className="w-4 h-4 shrink-0" />
              <span>Student</span>
            </button>

            <button
              type="button"
              role="tab"
              aria-selected={selectedTab === 'teacher'}
              onClick={() => handleTabSwitch('teacher')}
              className={`min-h-[44px] px-1.5 sm:px-2 py-2 rounded-lg text-[11px] sm:text-xs font-semibold transition-colors inline-flex items-center justify-center gap-1 sm:gap-1.5 ${
                selectedTab === 'teacher'
                  ? 'bg-white text-blue-700 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <UserCheck className="w-4 h-4 shrink-0" />
              <span>Teacher</span>
            </button>

            <button
              type="button"
              role="tab"
              aria-selected={selectedTab === 'admin'}
              onClick={() => handleTabSwitch('admin')}
              className={`min-h-[44px] px-1.5 sm:px-2 py-2 rounded-lg text-[11px] sm:text-xs font-semibold transition-colors inline-flex items-center justify-center gap-1 sm:gap-1.5 ${
                selectedTab === 'admin'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Building2 className="w-4 h-4 shrink-0" />
              <span>Admin</span>
            </button>
          </div>
        </div>

        <div className="px-6 sm:px-8 py-6 space-y-5">
          {displayError && (
            <div
              role="alert"
              className="rounded-xl bg-red-50 border border-red-200 px-4 py-3 text-xs sm:text-sm text-red-800 leading-relaxed space-y-2.5"
            >
              <div>{displayError}</div>
              {(displayError.includes('Preview session') || displayError.includes('HTTP 403')) && (
                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => window.location.reload()}
                    className="min-h-[36px] px-3 py-1.5 rounded-lg bg-red-700 text-white text-xs font-semibold hover:bg-red-800"
                  >
                    Reload App
                  </button>
                  <a
                    href={typeof window !== 'undefined' ? window.location.href : '/'}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="min-h-[36px] px-3 py-1.5 rounded-lg border border-red-300 bg-white text-red-800 text-xs font-semibold hover:bg-red-100 inline-flex items-center"
                  >
                    Open in Browser Tab
                  </a>
                </div>
              )}
            </div>
          )}

          {selectedTab === 'admin' ? (
            <div className="space-y-4">
              <div className="rounded-xl bg-slate-50 border border-slate-200 p-4 space-y-2 text-xs text-slate-700 leading-relaxed">
                <div className="font-semibold text-slate-900">
                  Institution Administrator Portal
                </div>
                <p>
                  Register your School or College, upload student and teacher rosters via CSV or individual forms, assign subjects and classes, activate/deactivate accounts, and view institution reports.
                </p>
              </div>

              <button
                type="button"
                disabled={authLoading}
                onClick={onGoogleAdminSignIn}
                className="w-full min-h-[46px] px-5 py-2.5 rounded-xl bg-slate-900 text-white text-sm font-semibold hover:bg-slate-800 disabled:opacity-60 transition-colors inline-flex items-center justify-center gap-2"
              >
                <LogIn className="w-4 h-4" />
                {authLoading ? 'Signing in...' : 'Sign in as Institution Admin'}
              </button>
            </div>
          ) : (
            <form onSubmit={handleDirectLoginSubmit} className="space-y-4">
              {showInstitutionInput && (
                <div>
                  <label
                    htmlFor="auth-institution-id"
                    className="block text-xs font-medium text-slate-700 mb-1"
                  >
                    School / College Unique ID (Optional)
                  </label>
                  <input
                    id="auth-institution-id"
                    type="text"
                    value={institutionId}
                    onChange={(e) => setInstitutionId(e.target.value)}
                    placeholder="e.g., 4JN25"
                    className="w-full min-h-[44px] rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2 text-sm font-mono uppercase text-slate-900 focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-600"
                  />
                </div>
              )}

              <div>
                <label
                  htmlFor="auth-user-id"
                  className="block text-xs font-medium text-slate-700 mb-1"
                >
                  {selectedTab === 'teacher' ? 'Institution Teacher ID' : 'Institution Student ID'}
                </label>
                <input
                  id="auth-user-id"
                  type="text"
                  required
                  value={userId}
                  onChange={(e) => setUserId(e.target.value)}
                  placeholder={selectedTab === 'teacher' ? 'e.g., TCH-101' : 'e.g., 4JN25ME003'}
                  className="w-full min-h-[44px] rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2 text-sm font-mono uppercase text-slate-900 focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
              </div>

              <div>
                <label
                  htmlFor="auth-mobile"
                  className="block text-xs font-medium text-slate-700 mb-1"
                >
                  Registered Mobile Phone Number
                </label>
                <div className="relative">
                  <Phone className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    id="auth-mobile"
                    type="tel"
                    required
                    value={mobileNumber}
                    onChange={(e) => setMobileNumber(e.target.value)}
                    placeholder="e.g., 9980306347"
                    className="w-full min-h-[44px] rounded-xl border border-slate-200 bg-slate-50 pl-10 pr-3.5 py-2 text-sm text-slate-900 focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-600"
                  />
                </div>
                {mobileDigits.length > 0 && (
                  <p className="mt-1 text-[11px] text-slate-500">
                    {mobileDigits.length} digits entered
                    {mobileDigits.length === 11 && !mobileNumber.trim().startsWith('+')
                      ? ' — check for an accidental extra digit if your number is 10 digits.'
                      : ''}
                  </p>
                )}
              </div>

              <button
                type="submit"
                disabled={busy}
                className="w-full min-h-[46px] px-5 py-2.5 rounded-xl bg-blue-700 text-white text-sm font-semibold hover:bg-blue-800 disabled:opacity-60 transition-colors inline-flex items-center justify-center gap-2"
              >
                <LogIn className="w-4 h-4" />
                {busy
                  ? 'Signing in...'
                  : `Sign In to ${selectedTab === 'teacher' ? 'Teacher' : 'Student'} Dashboard`}
              </button>

              <p className="text-[11px] text-slate-500 text-center leading-relaxed">
                Public self-signup is disabled. Only students and teachers registered by their institution administrator can log in.
              </p>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
