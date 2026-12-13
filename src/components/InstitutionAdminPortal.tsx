import { useCallback, useEffect, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  Building2,
  Download,
  Edit3,
  FileSpreadsheet,
  MessageSquare,
  Plus,
  RefreshCw,
  ShieldCheck,
  Trash2,
  UserCheck,
  UserX,
  Users,
} from 'lucide-react';
import type {
  Institution,
  InstitutionMember,
  InstitutionReport,
  InstitutionType,
  MemberRole,
  MemberStatus,
} from '../../shared/types';
import { backendApi, type SmsSandboxEntry } from '../lib/apiClient';
import { auth } from '../lib/firebase';
import {
  deleteInstitutionMemberFromFirestore,
  fetchAdminInstitutionsFromFirestore,
  fetchInstitutionMembersFromFirestore,
  isAdminEmail,
  syncInstitutionMemberToFirestore,
  syncInstitutionToFirestore,
} from '../lib/firestoreService';

interface InstitutionAdminPortalProps {
  adminName: string;
  adminEmail: string;
  selectedInstitutionId: string | null;
  onSelectInstitution: (inst: Institution | null) => void;
  onEnterTeacherPortal: (instId: string) => void;
  onEnterStudentPortal: (instId: string) => void;
  onToast: (msg: string) => void;
}

const SAMPLE_CSV = [
  'userId,name,role,mobileNumber,rollOrDept,subjects,classes,status',
  'STU-101,Aarav Sharma,student,+919876543210,Roll-12A,Mathematics;Physics,Grade 12A,active',
  'STU-102,Meera Nair,student,+919876543211,Roll-12B,Mathematics;Computer Science,Grade 12A,active',
  'TCH-201,Dr. Priya Menon,teacher,+919811122233,Physics Dept,Physics,Grade 12A,active',
].join('\n');

export function InstitutionAdminPortal({
  adminName,
  adminEmail,
  selectedInstitutionId,
  onSelectInstitution,
  onEnterTeacherPortal,
  onEnterStudentPortal,
  onToast,
}: InstitutionAdminPortalProps) {
  const [institutions, setInstitutions] = useState<Institution[]>([]);
  const [twilioConfigured, setTwilioConfigured] = useState(false);
  const [members, setMembers] = useState<InstitutionMember[]>([]);
  const [report, setReport] = useState<InstitutionReport | null>(null);
  const [smsOutbox, setSmsOutbox] = useState<SmsSandboxEntry[]>([]);

  const [loading, setLoading] = useState(true);
  const [adminSubTab, setAdminSubTab] = useState<'roster' | 'csv' | 'sms'>('roster');
  const [roleFilter, setRoleFilter] = useState<'all' | 'student' | 'teacher'>('all');
  const [searchQuery, setSearchQuery] = useState('');

  // Create/Edit Institution Form
  const [showInstForm, setShowInstForm] = useState(false);
  const [instIdInput, setInstIdInput] = useState('');
  const [instNameInput, setInstNameInput] = useState('');
  const [instTypeInput, setInstTypeInput] = useState<InstitutionType>('School');
  const [savingInst, setSavingInst] = useState(false);

  // Add / Edit Member Form
  const [showMemberForm, setShowMemberForm] = useState(false);
  const [editingMemberId, setEditingMemberId] = useState<string | null>(null);
  const [mUserId, setMUserId] = useState('');
  const [mName, setMName] = useState('');
  const [mRole, setMRole] = useState<MemberRole>('student');
  const [mMobile, setMMobile] = useState('');
  const [mRollDept, setMRollDept] = useState('');
  const [mSubjects, setMSubjects] = useState('');
  const [mClasses, setMClasses] = useState('');
  const [mStatus, setMStatus] = useState<MemberStatus>('active');
  const [savingMember, setSavingMember] = useState(false);

  // CSV Bulk Import
  const [csvText, setCsvText] = useState('');
  const [importingCsv, setImportingCsv] = useState(false);
  const [csvSummary, setCsvSummary] = useState<{
    created: number;
    updated: number;
    errors: Array<{ row: number; reason: string }>;
  } | null>(null);

  const [errorBanner, setErrorBanner] = useState<string | null>(null);

  const activeInst =
    institutions.find((i) => i.id === selectedInstitutionId) ?? institutions[0] ?? null;

  const loadInstitutions = useCallback(async () => {
    setLoading(true);
    try {
      let res = await backendApi.listInstitutions();
      const fbUid = auth.currentUser?.uid;
      if (fbUid) {
        const fsInstitutions = await fetchAdminInstitutionsFromFirestore(
          fbUid,
          isAdminEmail(auth.currentUser?.email),
        );
        const existingIds = new Set(res.institutions.map((i) => i.id));
        const missingInstitutions = fsInstitutions.filter((fi) => fi.id && fi.name && !existingIds.has(fi.id));
        if (missingInstitutions.length > 0) {
          for (const fi of missingInstitutions) {
            try {
              await backendApi.saveInstitution({ id: fi.id, name: fi.name, type: fi.type });
              const fsMembers = await fetchInstitutionMembersFromFirestore(fi.id);
              for (const fm of fsMembers) {
                if (!fm.userId || !fm.name || !fm.mobileNumber) continue;
                await backendApi.saveMember(fi.id, {
                  userId: fm.userId,
                  role: fm.role,
                  name: fm.name,
                  mobileNumber: fm.mobileNumber,
                  rollOrDept: fm.rollOrDept,
                  assignedSubjects: fm.assignedSubjects,
                  assignedClasses: fm.assignedClasses,
                  status: fm.status,
                });
              }
            } catch {
              // Skip any record that cannot be re-synced
            }
          }
          res = await backendApi.listInstitutions();
        }
      }

      setInstitutions(res.institutions);
      setTwilioConfigured(res.twilioConfigured);
      if (res.institutions.length === 0) {
        setShowInstForm(true);
        onSelectInstitution(null);
      } else if (
        !selectedInstitutionId ||
        !res.institutions.some((i) => i.id === selectedInstitutionId)
      ) {
        onSelectInstitution(res.institutions[0]);
      }
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Unable to load institutions.');
    } finally {
      setLoading(false);
    }
  }, [selectedInstitutionId, onSelectInstitution]);

  const loadInstitutionDetails = useCallback(async (instId: string) => {
    try {
      let [mRes, rRes, smsRes] = await Promise.all([
        backendApi.listMembers(instId),
        backendApi.getInstitutionReport(instId),
        backendApi.getSmsOutbox(),
      ]);

      if (mRes.members.length === 0 && auth.currentUser) {
        const fsMembers = await fetchInstitutionMembersFromFirestore(instId);
        if (fsMembers.length > 0) {
          for (const fm of fsMembers) {
            if (!fm.userId || !fm.name || !fm.mobileNumber) continue;
            try {
              await backendApi.saveMember(instId, {
                userId: fm.userId,
                role: fm.role,
                name: fm.name,
                mobileNumber: fm.mobileNumber,
                rollOrDept: fm.rollOrDept,
                assignedSubjects: fm.assignedSubjects,
                assignedClasses: fm.assignedClasses,
                status: fm.status,
              });
            } catch {
              // Ignore individual sync failures
            }
          }
          [mRes, rRes, smsRes] = await Promise.all([
            backendApi.listMembers(instId),
            backendApi.getInstitutionReport(instId),
            backendApi.getSmsOutbox(),
          ]);
        }
      }

      setMembers(mRes.members);
      setReport(rRes.report);
      setSmsOutbox(smsRes.messages);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Unable to load institution details.');
    }
  }, []);

  useEffect(() => {
    loadInstitutions();
  }, [loadInstitutions]);

  useEffect(() => {
    if (!activeInst) {
      setMembers([]);
      setReport(null);
      return;
    }
    loadInstitutionDetails(activeInst.id);
  }, [activeInst, loadInstitutionDetails]);

  async function refreshSmsOutbox() {
    try {
      const res = await backendApi.getSmsOutbox();
      setSmsOutbox(res.messages);
    } catch {
      // Ignore
    }
  }

  async function handleSaveInstitution(e: FormEvent) {
    e.preventDefault();
    if (savingInst) return;
    setSavingInst(true);
    setErrorBanner(null);
    try {
      const { institution } = await backendApi.saveInstitution({
        id: instIdInput.trim().toUpperCase(),
        name: instNameInput.trim(),
        type: instTypeInput,
      });
      await syncInstitutionToFirestore(institution);
      await loadInstitutions();
      onSelectInstitution(institution);
      setShowInstForm(false);
      setInstIdInput('');
      setInstNameInput('');
      onToast(`Saved institution "${institution.name}" (${institution.id}).`);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Unable to save institution.');
    } finally {
      setSavingInst(false);
    }
  }

  function startNewMemberForm(defaultRole: MemberRole = 'student') {
    setEditingMemberId(null);
    setMUserId('');
    setMName('');
    setMRole(defaultRole);
    setMMobile('');
    setMRollDept('');
    setMSubjects('');
    setMClasses('');
    setMStatus('active');
    setShowMemberForm(true);
  }

  function startEditMemberForm(m: InstitutionMember) {
    setEditingMemberId(m.id);
    setMUserId(m.userId);
    setMName(m.name);
    setMRole(m.role);
    setMMobile(m.mobileNumber);
    setMRollDept(m.rollOrDept);
    setMSubjects(m.assignedSubjects.join(', '));
    setMClasses(m.assignedClasses.join(', '));
    setMStatus(m.status);
    setShowMemberForm(true);
  }

  async function handleSaveMember(e: FormEvent) {
    e.preventDefault();
    if (!activeInst || savingMember) return;
    setSavingMember(true);
    setErrorBanner(null);
    const parseList = (raw: string) =>
      raw
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);

    try {
      await syncInstitutionToFirestore(activeInst);
      if (editingMemberId) {
        const { member } = await backendApi.updateMember(activeInst.id, editingMemberId, {
          name: mName.trim(),
          mobileNumber: mMobile.trim(),
          rollOrDept: mRollDept.trim(),
          assignedSubjects: parseList(mSubjects),
          assignedClasses: parseList(mClasses),
          status: mStatus,
        });
        await syncInstitutionMemberToFirestore(member);
        onToast(`Updated ${member.name} (${member.userId}).`);
      } else {
        const { member } = await backendApi.saveMember(activeInst.id, {
          userId: mUserId.trim().toUpperCase(),
          role: mRole,
          name: mName.trim(),
          mobileNumber: mMobile.trim(),
          rollOrDept: mRollDept.trim(),
          assignedSubjects: parseList(mSubjects),
          assignedClasses: parseList(mClasses),
          status: mStatus,
        });
        await syncInstitutionMemberToFirestore(member);
        onToast(`Registered ${member.role} ${member.name} (${member.userId}).`);
      }
      setShowMemberForm(false);
      await loadInstitutionDetails(activeInst.id);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Unable to save member.');
    } finally {
      setSavingMember(false);
    }
  }

  async function handleToggleStatus(m: InstitutionMember) {
    if (!activeInst) return;
    const nextStatus: MemberStatus = m.status === 'active' ? 'deactivated' : 'active';
    try {
      const { member } = await backendApi.updateMember(activeInst.id, m.id, { status: nextStatus });
      await syncInstitutionMemberToFirestore(member);
      await loadInstitutionDetails(activeInst.id);
      onToast(
        nextStatus === 'active'
          ? `Activated account for ${member.name}.`
          : `Deactivated account for ${member.name}. Login is now blocked.`,
      );
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Unable to change account status.');
    }
  }

  async function handleRemoveMember(m: InstitutionMember) {
    if (!activeInst) return;
    try {
      await backendApi.deleteMember(activeInst.id, m.id);
      await deleteInstitutionMemberFromFirestore(activeInst.id, m.id);
      await loadInstitutionDetails(activeInst.id);
      onToast(`Removed ${m.name} from ${activeInst.name}.`);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Unable to remove member.');
    }
  }

  function handleCsvFilePick(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setCsvText(reader.result);
      }
    };
    reader.readAsText(file);
  }

  async function handleImportCsv(e: FormEvent) {
    e.preventDefault();
    if (!activeInst || !csvText.trim() || importingCsv) return;
    setImportingCsv(true);
    setErrorBanner(null);
    try {
      const res = await backendApi.importMembersCsv(activeInst.id, csvText);
      setCsvSummary({ created: res.created, updated: res.updated, errors: res.errors });
      for (const m of res.members) {
        await syncInstitutionMemberToFirestore(m);
      }
      await loadInstitutionDetails(activeInst.id);
      onToast(`CSV import complete: ${res.created} added, ${res.updated} updated.`);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'CSV import failed.');
    } finally {
      setImportingCsv(false);
    }
  }

  function downloadSampleCsv() {
    const blob = new Blob([SAMPLE_CSV], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'classpulse-institution-members-template.csv';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  }

  const filteredMembers = members.filter((m) => {
    const matchRole = roleFilter === 'all' || m.role === roleFilter;
    const q = searchQuery.trim().toLowerCase();
    const matchSearch =
      !q ||
      m.userId.toLowerCase().includes(q) ||
      m.name.toLowerCase().includes(q) ||
      m.rollOrDept.toLowerCase().includes(q) ||
      m.assignedSubjects.some((s) => s.toLowerCase().includes(q));
    return matchRole && matchSearch;
  });

  if (loading) {
    return (
      <div className="rounded-xl bg-white border border-slate-200 p-10 text-center text-sm text-slate-600">
        Loading Institution Administrator workspace...
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Admin Header & Institution Switcher */}
      <section className="rounded-2xl bg-white border border-slate-200 p-5 sm:p-6 space-y-5">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div>
            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
              <span className="inline-flex items-center gap-1 font-semibold text-blue-700">
                <ShieldCheck className="w-3.5 h-3.5" />
                Institution Administrator
              </span>
              <span aria-hidden="true">·</span>
              <span>{adminName}</span>
              <span aria-hidden="true">·</span>
              <span>{adminEmail}</span>
            </div>
            <h1 className="mt-1 text-2xl font-bold text-slate-900 tracking-tight">
              {activeInst
                ? `${activeInst.name} (${activeInst.type})`
                : 'Register Your School or College'}
            </h1>
            {activeInst && (
              <p className="mt-0.5 text-xs text-slate-600">
                Institution ID:{' '}
                <span className="font-mono font-semibold text-slate-900">{activeInst.id}</span> ·
                Share this ID and individual User IDs with your teachers &amp; students.
              </p>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            {institutions.length > 0 && (
              <select
                value={activeInst?.id ?? ''}
                onChange={(e) => {
                  const found = institutions.find((i) => i.id === e.target.value) ?? null;
                  onSelectInstitution(found);
                }}
                aria-label="Select managed institution"
                className="min-h-[40px] rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-900"
              >
                {institutions.map((i) => (
                  <option key={i.id} value={i.id}>
                    {i.name} [{i.id}]
                  </option>
                ))}
              </select>
            )}

            <button
              type="button"
              onClick={() => {
                setInstIdInput('');
                setInstNameInput('');
                setInstTypeInput('School');
                setShowInstForm((prev) => !prev);
              }}
              className="min-h-[40px] px-4 py-2 rounded-lg bg-slate-900 text-white text-xs font-semibold hover:bg-slate-800 inline-flex items-center gap-1.5"
            >
              <Plus className="w-4 h-4" />
              {showInstForm ? 'Close Form' : 'New Institution'}
            </button>

            {activeInst && (
              <>
                <button
                  type="button"
                  onClick={() => onEnterTeacherPortal(activeInst.id)}
                  className="min-h-[40px] px-3.5 py-2 rounded-lg border border-slate-200 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  Open Teacher Console
                </button>
                <button
                  type="button"
                  onClick={() => onEnterStudentPortal(activeInst.id)}
                  className="min-h-[40px] px-3.5 py-2 rounded-lg border border-slate-200 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  Preview Student View
                </button>
              </>
            )}
          </div>
        </div>

        {errorBanner && (
          <div
            role="alert"
            className="rounded-xl bg-red-50 border border-red-200 px-4 py-3 text-xs text-red-800"
          >
            {errorBanner}
          </div>
        )}

        {/* Register / Update School or College Form */}
        {showInstForm && (
          <form
            onSubmit={handleSaveInstitution}
            className="pt-5 border-t border-slate-200 grid grid-cols-1 md:grid-cols-4 gap-3 items-end"
          >
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Unique Institution ID
              </label>
              <input
                type="text"
                required
                value={instIdInput}
                onChange={(e) => setInstIdInput(e.target.value)}
                placeholder="e.g., OAKRIDGE_01"
                className="w-full min-h-[40px] rounded-lg border border-slate-200 px-3 py-1.5 text-sm font-mono uppercase text-slate-900"
              />
            </div>

            <div className="md:col-span-2">
              <label className="block text-xs font-medium text-slate-700 mb-1">
                School or College Name
              </label>
              <input
                type="text"
                required
                value={instNameInput}
                onChange={(e) => setInstNameInput(e.target.value)}
                placeholder="e.g., Oakridge International School"
                className="w-full min-h-[40px] rounded-lg border border-slate-200 px-3 py-1.5 text-sm text-slate-900"
              />
            </div>

            <div className="flex items-end gap-2">
              <div className="flex-1">
                <label className="block text-xs font-medium text-slate-700 mb-1">Type</label>
                <select
                  value={instTypeInput}
                  onChange={(e) => setInstTypeInput(e.target.value as InstitutionType)}
                  className="w-full min-h-[40px] rounded-lg border border-slate-200 px-2.5 py-1.5 text-sm text-slate-900"
                >
                  <option value="School">School</option>
                  <option value="College">College</option>
                </select>
              </div>
              <button
                type="submit"
                disabled={savingInst}
                className="min-h-[40px] px-4 py-2 rounded-lg bg-blue-700 text-white text-xs font-semibold hover:bg-blue-800 disabled:opacity-50 whitespace-nowrap"
              >
                {savingInst ? 'Saving...' : 'Save Institution'}
              </button>
            </div>
          </form>
        )}
      </section>

      {activeInst && report && (
        <>
          {/* Institution-Level Reports KPI Strip */}
          <section className="grid grid-cols-2 lg:grid-cols-5 gap-4">
            <div className="rounded-xl bg-white border border-slate-200 p-4">
              <div className="text-xs font-medium text-slate-500">Registered Students</div>
              <div className="mt-1.5 font-mono text-2xl font-semibold text-slate-900 tabular-nums">
                {report.totalStudents}
              </div>
              <div className="mt-0.5 text-xs text-emerald-700 tabular-nums">
                {report.activeStudents} active
              </div>
            </div>

            <div className="rounded-xl bg-white border border-slate-200 p-4">
              <div className="text-xs font-medium text-slate-500">Registered Teachers</div>
              <div className="mt-1.5 font-mono text-2xl font-semibold text-slate-900 tabular-nums">
                {report.totalTeachers}
              </div>
              <div className="mt-0.5 text-xs text-emerald-700 tabular-nums">
                {report.activeTeachers} active
              </div>
            </div>

            <div className="rounded-xl bg-white border border-slate-200 p-4">
              <div className="text-xs font-medium text-slate-500">Class Sessions</div>
              <div className="mt-1.5 font-mono text-2xl font-semibold text-slate-900 tabular-nums">
                {report.totalClasses}
              </div>
              <div className="mt-0.5 text-xs text-blue-700 tabular-nums">
                {report.liveClasses} live now
              </div>
            </div>

            <div className="rounded-xl bg-white border border-slate-200 p-4">
              <div className="text-xs font-medium text-slate-500">Recorded Replays</div>
              <div className="mt-1.5 font-mono text-2xl font-semibold text-slate-900 tabular-nums">
                {report.totalRecordings}
              </div>
              <div className="mt-0.5 text-xs text-slate-500 tabular-nums">
                {report.totalQuizzes} follow-up quizzes
              </div>
            </div>

            <div className="rounded-xl bg-white border border-slate-200 p-4 col-span-2 lg:col-span-1">
              <div className="text-xs font-medium text-slate-500">Institution Understanding</div>
              <div className="mt-1.5 font-mono text-2xl font-semibold text-slate-900 tabular-nums">
                {report.avgUnderstandingPct !== null ? `${report.avgUnderstandingPct}%` : '—'}
              </div>
              <div className="mt-0.5 text-xs text-slate-500 tabular-nums">
                {report.totalDoubts} anonymous doubts
              </div>
            </div>
          </section>

          {/* Admin Sub-Nav */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="inline-flex rounded-xl bg-white border border-slate-200 p-1 gap-1">
              <button
                type="button"
                onClick={() => setAdminSubTab('roster')}
                className={`min-h-[38px] px-3.5 py-1.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 ${
                  adminSubTab === 'roster'
                    ? 'bg-blue-700 text-white'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Users className="w-3.5 h-3.5" />
                Students &amp; Teachers ({members.length})
              </button>
              <button
                type="button"
                onClick={() => setAdminSubTab('csv')}
                className={`min-h-[38px] px-3.5 py-1.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 ${
                  adminSubTab === 'csv'
                    ? 'bg-blue-700 text-white'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <FileSpreadsheet className="w-3.5 h-3.5" />
                Bulk CSV Upload
              </button>
              <button
                type="button"
                onClick={() => {
                  setAdminSubTab('sms');
                  refreshSmsOutbox();
                }}
                className={`min-h-[38px] px-3.5 py-1.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 ${
                  adminSubTab === 'sms'
                    ? 'bg-blue-700 text-white'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <MessageSquare className="w-3.5 h-3.5" />
                SMS OTP Log ({smsOutbox.length})
              </button>
            </div>

            {adminSubTab === 'roster' && (
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => startNewMemberForm('student')}
                  className="min-h-[38px] px-3.5 py-1.5 rounded-lg bg-blue-700 text-white text-xs font-semibold hover:bg-blue-800 inline-flex items-center gap-1.5"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Add Student
                </button>
                <button
                  type="button"
                  onClick={() => startNewMemberForm('teacher')}
                  className="min-h-[38px] px-3.5 py-1.5 rounded-lg border border-slate-200 bg-white text-xs font-semibold text-slate-800 hover:bg-slate-50 inline-flex items-center gap-1.5"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Add Teacher
                </button>
              </div>
            )}
          </div>

          {/* Individual Add/Edit Member Form */}
          {adminSubTab === 'roster' && showMemberForm && (
            <section className="rounded-2xl bg-white border border-blue-200 p-6 space-y-4">
              <div className="flex items-center justify-between gap-3 pb-3 border-b border-slate-200">
                <h2 className="text-base font-semibold text-slate-900">
                  {editingMemberId
                    ? `Edit Member (${mUserId})`
                    : `Register New ${mRole === 'teacher' ? 'Teacher' : 'Student'} in ${activeInst.name}`}
                </h2>
                <button
                  type="button"
                  onClick={() => setShowMemberForm(false)}
                  className="text-xs font-medium text-slate-500 hover:text-slate-900"
                >
                  Cancel
                </button>
              </div>

              <form onSubmit={handleSaveMember} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Role</label>
                  <select
                    value={mRole}
                    disabled={Boolean(editingMemberId)}
                    onChange={(e) => setMRole(e.target.value as MemberRole)}
                    className="w-full min-h-[40px] rounded-lg border border-slate-200 px-3 py-1.5 text-sm text-slate-900 disabled:bg-slate-100"
                  >
                    <option value="student">Student</option>
                    <option value="teacher">Teacher</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Institution User ID
                  </label>
                  <input
                    type="text"
                    required
                    disabled={Boolean(editingMemberId)}
                    value={mUserId}
                    onChange={(e) => setMUserId(e.target.value)}
                    placeholder={mRole === 'teacher' ? 'TCH-101' : 'STU-101'}
                    className="w-full min-h-[40px] rounded-lg border border-slate-200 px-3 py-1.5 text-sm font-mono uppercase text-slate-900 disabled:bg-slate-100"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Full Name</label>
                  <input
                    type="text"
                    required
                    value={mName}
                    onChange={(e) => setMName(e.target.value)}
                    placeholder="Full name"
                    className="w-full min-h-[40px] rounded-lg border border-slate-200 px-3 py-1.5 text-sm text-slate-900"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Registered Mobile Number
                  </label>
                  <input
                    type="tel"
                    required
                    value={mMobile}
                    onChange={(e) => setMMobile(e.target.value)}
                    placeholder="+919876543210"
                    className="w-full min-h-[40px] rounded-lg border border-slate-200 px-3 py-1.5 text-sm text-slate-900"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    {mRole === 'teacher' ? 'Department' : 'Roll Number / Batch'}
                  </label>
                  <input
                    type="text"
                    value={mRollDept}
                    onChange={(e) => setMRollDept(e.target.value)}
                    placeholder={mRole === 'teacher' ? 'e.g., Mathematics Dept' : 'e.g., Roll-12A'}
                    className="w-full min-h-[40px] rounded-lg border border-slate-200 px-3 py-1.5 text-sm text-slate-900"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Account Status
                  </label>
                  <select
                    value={mStatus}
                    onChange={(e) => setMStatus(e.target.value as MemberStatus)}
                    className="w-full min-h-[40px] rounded-lg border border-slate-200 px-3 py-1.5 text-sm text-slate-900"
                  >
                    <option value="active">Active</option>
                    <option value="deactivated">Deactivated</option>
                  </select>
                </div>

                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Assigned Subjects (comma-separated)
                  </label>
                  <input
                    type="text"
                    value={mSubjects}
                    onChange={(e) => setMSubjects(e.target.value)}
                    placeholder="Mathematics, Physics, Computer Science"
                    className="w-full min-h-[40px] rounded-lg border border-slate-200 px-3 py-1.5 text-sm text-slate-900"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Assigned Classes (comma-separated)
                  </label>
                  <input
                    type="text"
                    value={mClasses}
                    onChange={(e) => setMClasses(e.target.value)}
                    placeholder="Grade 12A, BSc CS Sem 2"
                    className="w-full min-h-[40px] rounded-lg border border-slate-200 px-3 py-1.5 text-sm text-slate-900"
                  />
                </div>

                <div className="sm:col-span-2 lg:col-span-3 flex justify-end gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => setShowMemberForm(false)}
                    className="min-h-[40px] px-4 py-2 rounded-lg border border-slate-200 text-xs font-medium text-slate-700"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={savingMember}
                    className="min-h-[40px] px-5 py-2 rounded-lg bg-blue-700 text-white text-xs font-semibold hover:bg-blue-800 disabled:opacity-50"
                  >
                    {savingMember
                      ? 'Saving...'
                      : editingMemberId
                        ? 'Save Changes'
                        : 'Register Account'}
                  </button>
                </div>
              </form>
            </section>
          )}

          {/* TAB: ROSTER TABLE */}
          {adminSubTab === 'roster' && (
            <section className="rounded-2xl bg-white border border-slate-200 p-5 sm:p-6 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="inline-flex items-center gap-1.5">
                  {(['all', 'student', 'teacher'] as const).map((f) => (
                    <button
                      key={f}
                      type="button"
                      onClick={() => setRoleFilter(f)}
                      className={`min-h-[36px] px-3 py-1.5 rounded-lg text-xs font-medium border ${
                        roleFilter === f
                          ? 'border-blue-600 bg-blue-50 text-blue-800'
                          : 'border-slate-200 bg-white text-slate-600'
                      }`}
                    >
                      {f === 'all' ? 'All Members' : f === 'student' ? 'Students' : 'Teachers'}
                    </button>
                  ))}
                </div>

                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search by User ID, name, roll/dept, or subject..."
                  aria-label="Search institution roster"
                  className="min-h-[38px] w-full sm:w-72 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs text-slate-900"
                />
              </div>

              {filteredMembers.length === 0 ? (
                <div className="py-12 text-center space-y-2">
                  <Building2 className="w-8 h-8 text-slate-400 mx-auto" />
                  <p className="text-sm font-medium text-slate-800">No registered accounts match</p>
                  <p className="text-xs text-slate-500">
                    Add students or teachers individually above, or import your roster in Bulk CSV Upload.
                  </p>
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 text-slate-500 font-medium">
                        <th className="py-2.5 pr-3">User ID</th>
                        <th className="py-2.5 pr-3">Name &amp; Role</th>
                        <th className="py-2.5 pr-3">Mobile</th>
                        <th className="py-2.5 pr-3">Roll / Dept</th>
                        <th className="py-2.5 pr-3">Subjects &amp; Classes</th>
                        <th className="py-2.5 pr-3">Status</th>
                        <th className="py-2.5 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200">
                      {filteredMembers.map((m) => (
                        <tr key={m.id} className="align-top">
                          <td className="py-3 pr-3 font-mono font-semibold text-slate-900 whitespace-nowrap">
                            {m.userId}
                          </td>
                          <td className="py-3 pr-3">
                            <div className="font-semibold text-slate-900">{m.name}</div>
                            <div className="text-[11px] text-slate-500 capitalize">{m.role}</div>
                          </td>
                          <td className="py-3 pr-3 font-mono text-slate-700 whitespace-nowrap">
                            {m.maskedMobile || m.mobileNumber}
                          </td>
                          <td className="py-3 pr-3 text-slate-600">{m.rollOrDept || '—'}</td>
                          <td className="py-3 pr-3 text-slate-700 max-w-xs">
                            <div>
                              {m.assignedSubjects.length > 0
                                ? m.assignedSubjects.join(', ')
                                : 'No subjects assigned'}
                            </div>
                            {m.assignedClasses.length > 0 && (
                              <div className="text-[11px] text-slate-500">
                                Classes: {m.assignedClasses.join(', ')}
                              </div>
                            )}
                          </td>
                          <td className="py-3 pr-3 whitespace-nowrap">
                            <span
                              className={`font-semibold ${
                                m.status === 'active' ? 'text-emerald-700' : 'text-red-700'
                              }`}
                            >
                              {m.status === 'active' ? 'Active' : 'Deactivated'}
                            </span>
                          </td>
                          <td className="py-3 text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => startEditMemberForm(m)}
                                title="Edit assignments"
                                className="min-h-[32px] px-2.5 py-1 rounded-md border border-slate-200 text-slate-700 hover:bg-slate-50 inline-flex items-center gap-1"
                              >
                                <Edit3 className="w-3 h-3" />
                                Edit
                              </button>
                              <button
                                type="button"
                                onClick={() => handleToggleStatus(m)}
                                className={`min-h-[32px] px-2.5 py-1 rounded-md border text-[11px] font-medium inline-flex items-center gap-1 ${
                                  m.status === 'active'
                                    ? 'border-amber-200 text-amber-800 hover:bg-amber-50'
                                    : 'border-emerald-200 text-emerald-800 hover:bg-emerald-50'
                                }`}
                              >
                                {m.status === 'active' ? (
                                  <>
                                    <UserX className="w-3 h-3" />
                                    Deactivate
                                  </>
                                ) : (
                                  <>
                                    <UserCheck className="w-3 h-3" />
                                    Activate
                                  </>
                                )}
                              </button>
                              <button
                                type="button"
                                onClick={() => handleRemoveMember(m)}
                                aria-label={`Remove ${m.name}`}
                                className="min-h-[32px] px-2 py-1 rounded-md border border-slate-200 text-red-700 hover:bg-red-50"
                              >
                                <Trash2 className="w-3 h-3" />
                              </button>
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          )}

          {/* TAB: BULK CSV UPLOAD */}
          {adminSubTab === 'csv' && (
            <section className="rounded-2xl bg-white border border-slate-200 p-6 space-y-5">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-slate-200">
                <div>
                  <h2 className="text-lg font-semibold text-slate-900">
                    Bulk CSV Registration ({activeInst.name})
                  </h2>
                  <p className="mt-0.5 text-xs text-slate-500">
                    Columns: userId, name, role (student/teacher), mobileNumber, rollOrDept, subjects (semicolon-separated), classes, status.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={downloadSampleCsv}
                  className="min-h-[38px] px-3.5 py-1.5 rounded-lg border border-slate-200 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50 inline-flex items-center gap-1.5"
                >
                  <Download className="w-3.5 h-3.5" />
                  Download CSV Template
                </button>
              </div>

              <form onSubmit={handleImportCsv} className="space-y-4">
                <div className="flex flex-wrap items-center gap-3">
                  <label className="min-h-[40px] px-4 py-2 rounded-lg border border-slate-200 bg-slate-50 text-xs font-medium text-slate-800 hover:bg-slate-100 cursor-pointer inline-flex items-center gap-2">
                    <FileSpreadsheet className="w-4 h-4 text-blue-700" />
                    Choose CSV File
                    <input
                      type="file"
                      accept=".csv,text/csv"
                      onChange={handleCsvFilePick}
                      className="hidden"
                    />
                  </label>
                  <button
                    type="button"
                    onClick={() => setCsvText(SAMPLE_CSV)}
                    className="text-xs font-medium text-blue-700 hover:underline"
                  >
                    Load Sample Roster into Editor
                  </button>
                </div>

                <textarea
                  rows={7}
                  value={csvText}
                  onChange={(e) => setCsvText(e.target.value)}
                  placeholder={SAMPLE_CSV}
                  className="w-full rounded-xl border border-slate-200 bg-slate-50 p-3.5 text-xs font-mono text-slate-900 focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-600"
                />

                <button
                  type="submit"
                  disabled={!csvText.trim() || importingCsv}
                  className="min-h-[42px] px-5 py-2 rounded-lg bg-blue-700 text-white text-xs font-semibold hover:bg-blue-800 disabled:opacity-50"
                >
                  {importingCsv ? 'Importing CSV...' : 'Import Students & Teachers'}
                </button>
              </form>

              {csvSummary && (
                <div className="rounded-xl bg-slate-50 border border-slate-200 p-4 text-xs space-y-2">
                  <div className="font-semibold text-slate-900">
                    Import Summary: {csvSummary.created} created · {csvSummary.updated} updated ·{' '}
                    {csvSummary.errors.length} error(s)
                  </div>
                  {csvSummary.errors.length > 0 && (
                    <ul className="list-disc pl-5 text-red-700 space-y-1">
                      {csvSummary.errors.map((err) => (
                        <li key={`${err.row}-${err.reason}`}>
                          Row {err.row}: {err.reason}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )}
            </section>
          )}

          {/* TAB: SMS VERIFICATION LOG */}
          {adminSubTab === 'sms' && (
            <section className="rounded-2xl bg-white border border-slate-200 p-6 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-slate-200">
                <div>
                  <h2 className="text-lg font-semibold text-slate-900">
                    SMS OTP Verification Gateway
                  </h2>
                  <p className="mt-0.5 text-xs text-slate-500">
                    {twilioConfigured
                      ? 'Twilio SMS delivery is active. OTP codes are delivered directly to user mobile phones.'
                      : 'Twilio SMS credentials are not set in server secrets — preview OTP deliveries appear below for authenticated Institution Administrators.'}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={refreshSmsOutbox}
                  className="min-h-[38px] px-3.5 py-1.5 rounded-lg border border-slate-200 text-xs font-medium text-slate-700 hover:bg-slate-50 inline-flex items-center gap-1.5"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  Refresh Log
                </button>
              </div>

              {smsOutbox.length === 0 ? (
                <p className="py-8 text-center text-xs text-slate-500">
                  No active preview OTP messages right now. When a student or teacher requests an OTP without Twilio configured, it is logged here for admin testing (expires in 5 minutes).
                </p>
              ) : (
                <div className="divide-y divide-slate-200">
                  {smsOutbox.map((msg) => (
                    <div
                      key={msg.id}
                      className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
                    >
                      <div>
                        <span className="font-mono font-semibold text-slate-900">
                          [{msg.institutionId}] {msg.userId}
                        </span>{' '}
                        · <span className="capitalize text-slate-600">{msg.role}</span> ·{' '}
                        <span className="font-mono text-slate-600">{msg.maskedMobile}</span>
                      </div>
                      <div className="flex items-center gap-3">
                        <span className="font-mono text-base font-bold text-blue-700 tracking-widest">
                          {msg.otpCode}
                        </span>
                        <span className="text-[11px] text-slate-500">
                          Sent {new Date(msg.sentAt).toLocaleTimeString()}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>
          )}
        </>
      )}
    </div>
  );
}
