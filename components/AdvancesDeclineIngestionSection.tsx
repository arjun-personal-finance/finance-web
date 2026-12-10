'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { getAuthToken } from '@/lib/auth';
import type { AdForm, Estimate, FormErrors } from '@/lib/advancesDeclineIngest';
import {
  buildIngestRequest,
  estimateRequests,
  formatScope,
  toNseDate,
  toNseMonth,
  validateForm,
} from '@/lib/advancesDeclineIngest';
import type { Dataset, Job, Meta, ScopeType } from '@/types/advancesDecline';

// Mirror the existing hardcoded BASE_URL used by lib/api.ts and IngestionSection.
const BASE_URL = 'https://finance-backend-ou68.onrender.com/api/v1';

const EMPTY_FORM: AdForm = {
  dataset: 'daily',
  scope: 'year',
  year: '',
  fromYear: '',
  toYear: '',
  month: '',
  monthYear: '',
  date: '',
  force: false,
  dryRun: false,
};

function todayStr(): string {
  const today = new Date();
  return `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
}

function authHeaders(): HeadersInit {
  const token = typeof window !== 'undefined' ? localStorage.getItem('auth_token') : null;
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (token) headers['Authorization'] = `Bearer ${token}`;
  return headers;
}

async function fetchMeta(): Promise<Meta | null> {
  const res = await fetch(`${BASE_URL}/advances-decline/meta`, { headers: authHeaders() });
  if (!res.ok) return null;
  return (await res.json()) as Meta;
}

async function fetchJobs(): Promise<Job[]> {
  const res = await fetch(`${BASE_URL}/advances-decline/admin/ingest/jobs`, { headers: authHeaders() });
  if (!res.ok) return [];
  const data = (await res.json()) as { jobs: Job[] };
  return data.jobs ?? [];
}

async function fetchJob(jobId: string): Promise<Job | null> {
  const res = await fetch(`${BASE_URL}/advances-decline/admin/ingest/jobs/${encodeURIComponent(jobId)}`, {
    headers: authHeaders(),
  });
  if (!res.ok) return null;
  return (await res.json()) as Job;
}

async function startIngestion(body: unknown): Promise<{ ok: boolean; job?: Job; message?: string }> {
  const res = await fetch(`${BASE_URL}/advances-decline/admin/ingest`, {
    method: 'POST',
    headers: authHeaders(),
    body: JSON.stringify(body),
  });
  const bodyText = await res.text().catch(() => '');
  let parsed: unknown = null;
  try { parsed = bodyText ? JSON.parse(bodyText) : null; } catch { /* ignore */ }

  if (res.ok) return { ok: true, job: parsed as Job };
  return { ok: false, message: extractErrorMessage(res, parsed) };
}

function extractErrorMessage(res: Response, parsed: unknown): string {
  const detail = (parsed as { detail?: unknown })?.detail;
  if (res.status === 401) return 'Admin key rejected by the server.';
  if (res.status === 503) return 'Ingestion is disabled on the server (ADMIN_API_KEY not configured).';
  if (res.status === 409) {
    const activeJobId = (detail as { active_job_id?: string })?.active_job_id;
    return activeJobId
      ? `Another ingestion job is already running. (active job: ${activeJobId})`
      : 'Another ingestion job is already running.';
  }
  if (res.status === 404) return 'Job not found. The server may have restarted.';
  if (res.status === 422) return format422(detail);
  return `Request failed (${res.status}).`;
}

function format422(detail: unknown): string {
  if (typeof detail === 'string') return detail;
  if (Array.isArray(detail)) {
    return detail
      .map((d) => {
        const obj = d as { loc?: unknown[]; msg?: string };
        const path = obj.loc ? obj.loc.join(' -> ') : '';
        return obj.msg ? (path ? `${path}: ${obj.msg}` : obj.msg) : String(d);
      })
      .join('; ');
  }
  return String(detail ?? 'Validation error.');
}

function statusColor(status: Job['status']): string {
  switch (status) {
    case 'succeeded': return 'bg-green-100 text-green-800 border border-green-200';
    case 'completed_with_errors': return 'bg-amber-100 text-amber-800 border border-amber-200';
    case 'failed': return 'bg-red-100 text-red-800 border border-red-200';
    default: return 'bg-blue-100 text-blue-800 border border-blue-200';
  }
}

function formatLocalTime(iso: string | null): string {
  if (!iso) return '—';
  try {
    return new Date(iso).toLocaleString(undefined, {
      month: 'short', day: 'numeric', year: 'numeric',
      hour: '2-digit', minute: '2-digit',
    });
  } catch { return iso; }
}
export default function AdvancesDeclineIngestionSection() {
  const [meta, setMeta] = useState<Meta | null>(null);
  const [metaError, setMetaError] = useState<string | null>(null);
  const [form, setForm] = useState<AdForm>(EMPTY_FORM);
  const [formErrors, setFormErrors] = useState<FormErrors>({});
  const [estimate, setEstimate] = useState<Estimate>({ count: 0, isLarge: false });
  const [jobs, setJobs] = useState<Job[]>([]);
  const [activeJob, setActiveJob] = useState<Job | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [confirmReason, setConfirmReason] = useState<'force' | 'large' | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const intervalRef = useRef<number | null>(null);
  const mountedRef = useRef(true);

  const stopPolling = useCallback(() => {
    if (intervalRef.current !== null) {
      clearInterval(intervalRef.current);
      intervalRef.current = null;
    }
  }, []);

  // eslint-disable-next-line react-hooks/exhaustive-deps
  const startPolling = useCallback((jobId: string) => {
    if (intervalRef.current !== null) return;
    intervalRef.current = window.setInterval(async () => {
      const job = await fetchJob(jobId);
      if (!mountedRef.current) return;
      if (!job) {
        stopPolling();
        setSubmitError('Job not found. The server may have restarted.');
        setActiveJob(null);
        return;
      }
      setActiveJob(job);
      if (job.status === 'queued' || job.status === 'running') return;
      stopPolling();
      // eslint-disable-next-line react-hooks/exhaustive-deps
      await loadInitialData();
    }, 2000);
  }, [stopPolling]); // eslint-disable-line react-hooks/exhaustive-deps

  const loadInitialData = useCallback(async () => {
    try {
      const [m, js] = await Promise.all([fetchMeta(), fetchJobs()]);
      if (mountedRef.current) {
        setMeta(m);
        if (m === null) setMetaError('Unable to load data coverage.');
        setJobs(js);
        const running = js.find((j: Job) => j.status === 'queued' || j.status === 'running');
        if (running) {
          setActiveJob(running);
          // eslint-disable-next-line react-hooks/exhaustive-deps
          startPolling(running.id);
        }
      }
    } catch {
      if (mountedRef.current) setMetaError('Unable to load data coverage.');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    setEstimate(estimateRequests(form));
  }, [form]);

  useEffect(() => {
    mountedRef.current = true;
    loadInitialData();
    return () => {
      mountedRef.current = false;
      if (intervalRef.current !== null) {
        clearInterval(intervalRef.current);
        intervalRef.current = null;
      }
    };
  }, [loadInitialData]);

  const handleInputChange = useCallback((key: keyof AdForm, value: string | boolean) => {
    setSubmitError(null);
    setForm((prev) => ({ ...prev, [key]: value }));
  }, []);

  const handleDatasetChange = useCallback((dataset: Dataset) => {
    setSubmitError(null);
    setForm((prev) => ({
      ...prev,
      dataset,
      scope: 'year',
      year: '',
      fromYear: '',
      toYear: '',
      month: '',
      monthYear: '',
      date: '',
    }));
    setFormErrors({});
  }, []);

  const handleScopeChange = useCallback((scope: ScopeType) => {
    setSubmitError(null);
    setForm((prev) => {
      const next: Partial<AdForm> = { scope };
      if (scope === 'year') { next.year = ''; next.fromYear = ''; next.toYear = ''; next.month = ''; next.monthYear = ''; next.date = ''; }
      if (scope === 'range') { next.year = ''; next.month = ''; next.monthYear = ''; next.date = ''; }
      if (scope === 'month') { next.year = ''; next.fromYear = ''; next.toYear = ''; next.date = ''; }
      if (scope === 'date') { next.year = ''; next.fromYear = ''; next.toYear = ''; next.month = ''; next.monthYear = ''; }
      return { ...prev, ...next };
    });
    setFormErrors({});
  }, []);

  const handleToggle = useCallback((key: 'force' | 'dryRun') => {
    setSubmitError(null);
    setForm((prev) => ({ ...prev, [key]: !prev[key] }));
  }, []);

  const handlePreset = useCallback((kind: 'current-month-daily' | 'current-year-daily' | 'refresh-year-monthly' | 'backfill-2008') => {
    setSubmitError(null);
    const y = new Date().getFullYear();
    const m = new Date().getMonth() + 1;
    if (kind === 'current-month-daily') {
      setForm({ ...EMPTY_FORM, dataset: 'daily', scope: 'month', month: String(m), monthYear: String(y) });
    } else if (kind === 'current-year-daily') {
      setForm({ ...EMPTY_FORM, dataset: 'daily', scope: 'year', year: String(y) });
    } else if (kind === 'refresh-year-monthly') {
      setForm({ ...EMPTY_FORM, dataset: 'monthly', scope: 'year', year: String(y), force: true });
    } else if (kind === 'backfill-2008') {
      setForm({ ...EMPTY_FORM, dataset: 'daily', scope: 'range', fromYear: '2008', toYear: String(y) });
    }
  }, []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitError(null);

    const { valid, errors } = validateForm(form);
    if (!valid) {
      setFormErrors(errors);
      return;
    }

    const est = estimateRequests(form);
    const needsConfirm = form.force || est.isLarge;

    if (needsConfirm) {
      setConfirmReason(form.force ? 'force' : 'large');
      setConfirmOpen(true);
      return;
    }

    await submitIngestion();
  };

  const handleConfirmSubmit = async () => {
    setConfirmOpen(false);
    setConfirmReason(null);
    await submitIngestion();
  };

  async function submitIngestion() {
    setIsSubmitting(true);
    setSubmitError(null);
    try {
      const body = buildIngestRequest(form);
      const result = await startIngestion(body);
      if (!mountedRef.current) return;
      if (!result.ok) {
        setSubmitError(result.message ?? 'Ingestion failed.');
        return;
      }
      const job = result.job;
      if (job) {
        setActiveJob(job);
        setJobs((prev) => [job, ...prev]);
        startPolling(job.id);
      }
    } catch (err: any) {
      if (!mountedRef.current) return;
      setSubmitError(err.message ?? 'Network error. Please retry.');
    } finally {
      if (mountedRef.current) setIsSubmitting(false);
    }
  }

  const handleRetryMeta = useCallback(() => {
    setMetaError(null);
    loadInitialData();
  }, [loadInitialData]);

  const handleRefreshJobs = useCallback(async () => {
    try {
      const js = await fetchJobs();
      if (!mountedRef.current) return;
      setJobs(js);
      const running = js.find((j: Job) => j.status === 'queued' || j.status === 'running');
      if (running && (!activeJob || activeJob.id !== running.id)) {
        setActiveJob(running);
        startPolling(running.id);
      } else if (!running && activeJob) {
        setActiveJob(null);
        await fetchMeta().then((m) => { if (mountedRef.current) setMeta(m); });
      }
    } catch {
      // swallow
    }
  }, [activeJob, startPolling]);

  const handleViewJob = useCallback((jobId: string) => {
    setSubmitError(null);
    fetchJob(jobId).then((job) => {
      if (!mountedRef.current) return;
      if (job) {
        setActiveJob(job);
        if (job.status === 'queued' || job.status === 'running') startPolling(job.id);
        else stopPolling();
      } else {
        setSubmitError('Job not found. The server may have restarted.');
      }
    });
  }, [startPolling, stopPolling]);

  const handleDismissError = useCallback(() => setSubmitError(null), []);

  useEffect(() => {
    if (activeJob && (activeJob.status === 'succeeded' || activeJob.status === 'failed' || activeJob.status === 'completed_with_errors')) {
      stopPolling();
    }
  }, [activeJob, stopPolling]);

  // --- Render helpers ---

  const isDaily = form.dataset === 'daily';
  const scopeOptions: { value: ScopeType; label: string }[] = [
    { value: 'year', label: 'Single year' },
    { value: 'range', label: 'Year range' },
    ...(isDaily
      ? [
          { value: 'month' as ScopeType, label: 'Single month' },
          { value: 'date' as ScopeType, label: 'Single date' },
        ]
      : []),
  ];

  const coverageText = (ds: 'daily' | 'monthly'): string => {
    if (!meta) return 'Loading…';
    const d = meta[ds];
    if (!d.first || !d.last) return 'No data yet';
    return `${d.first} → ${d.last}, ${d.rows} rows`;
  };

  const formValid = Object.keys(formErrors).length === 0;
  const jobRunning = activeJob ? activeJob.status === 'queued' || activeJob.status === 'running' : false;
  const submitDisabled = !formValid || isSubmitting || jobRunning;

  return (
    <div className="bg-white rounded-lg shadow-md p-6">
      <div>
        <h2 className="text-xl font-semibold mb-1">Advances/Decline Ingestion</h2>
        <p className="text-sm text-gray-600">Fetch NSE advance/decline data into the database</p>
      </div>

      {submitError && (
        <div className="mt-4 p-4 rounded-md bg-red-50 text-red-800 border border-red-100" role="alert">
          <p className="font-semibold">{submitError}</p>
          <button onClick={handleDismissError} className="mt-2 text-sm underline">
            Dismiss
          </button>
        </div>
      )}

      <div className="mt-6 mb-6">
        <h3 className="text-sm font-medium mb-3">Data coverage</h3>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="p-3 border border-gray-200 rounded bg-gray-50">
            <span className="text-xs font-medium text-gray-500 uppercase block mb-1">Daily</span>
            <p className="text-sm font-medium" aria-live="polite">{coverageText('daily')}</p>
            {metaError && <p className="text-xs text-red-600 mt-1">{metaError}</p>}
          </div>
          <div className="p-3 border border-gray-200 rounded bg-gray-50">
            <span className="text-xs font-medium text-gray-500 uppercase block mb-1">Monthly</span>
            <p className="text-sm font-medium" aria-live="polite">{coverageText('monthly')}</p>
          </div>
        </div>
        {meta === null && metaError && (
          <button onClick={handleRetryMeta} className="mt-3 text-xs underline text-gray-600">
            Retry
          </button>
        )}
      </div>

      <form onSubmit={handleSubmit} className="space-y-6">
        <div>
          <label className="block text-sm font-medium mb-2">Dataset</label>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => handleDatasetChange('daily')}
              className={`w-full px-4 py-2 rounded-md text-sm font-medium border ${
                isDaily
                  ? 'bg-gold-primary text-white border-gold-primary'
                  : 'bg-white text-gray-700 border-gray-300 hover:border-gray-400'
              }`}
            >
              Daily (per trading day)
            </button>
            <button
              type="button"
              onClick={() => handleDatasetChange('monthly')}
              className={`w-full px-4 py-2 rounded-md text-sm font-medium border ${
                !isDaily
                  ? 'bg-gold-primary text-white border-gold-primary'
                  : 'bg-white text-gray-700 border-gray-300 hover:border-gray-400'
              }`}
            >
              Monthly (monthly averages)
            </button>
          </div>
        </div>

        <div>
          <label className="block text-sm font-medium mb-2">Scope</label>
          <div className="flex gap-3 flex-wrap">
            {scopeOptions.map((opt) => (
              <label key={opt.value} className="flex items-center gap-2 cursor-pointer">
                <input
                  type="radio"
                  name="scope"
                  value={opt.value}
                  checked={form.scope === opt.value}
                  onChange={() => handleScopeChange(opt.value as ScopeType)}
                  className="rounded border-gray-300 text-gold-primary focus:ring-gold-primary"
                />
                <span className="text-sm">{opt.label}</span>
              </label>
            ))}
          </div>
        </div>

        {form.scope === 'year' && (
          <div>
            <label className="block text-sm font-medium mb-2">Year</label>
            <input
              type="number"
              name="year"
              value={form.year}
              onChange={(e) => handleInputChange('year', e.target.value)}
              min="1990"
              max="2100"
              maxLength={4}
              className={`w-full p-2 border rounded-md ${
                formErrors.year ? 'border-red-500' : 'border-gray-300'
              }`}
              aria-invalid={!!formErrors.year}
              aria-describedby={formErrors.year ? 'year-error' : undefined}
            />
            {formErrors.year && (
              <p id="year-error" className="mt-1 text-xs text-red-600">{formErrors.year}</p>
            )}
          </div>
        )}

        {form.scope === 'range' && (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="block text-sm font-medium mb-2">From year</label>
              <input
                type="number"
                name="fromYear"
                value={form.fromYear}
                onChange={(e) => handleInputChange('fromYear', e.target.value)}
                min="1990"
                max="2100"
                maxLength={4}
                className={`w-full p-2 border rounded-md ${
                  formErrors.fromYear ? 'border-red-500' : 'border-gray-300'
                }`}
                aria-invalid={!!formErrors.fromYear}
                aria-describedby={formErrors.fromYear ? 'from-year-error' : undefined}
              />
              {formErrors.fromYear && (
                <p id="from-year-error" className="mt-1 text-xs text-red-600">{formErrors.fromYear}</p>
              )}
            </div>
            <div>
              <label className="block text-sm font-medium mb-2">To year</label>
              <input
                type="number"
                name="toYear"
                value={form.toYear}
                onChange={(e) => handleInputChange('toYear', e.target.value)}
                min="1990"
                max="2100"
                maxLength={4}
                className={`w-full p-2 border rounded-md ${
                  formErrors.toYear ? 'border-red-500' : 'border-gray-300'
                }`}
                aria-invalid={!!formErrors.toYear}
                aria-describedby={formErrors.toYear ? 'to-year-error' : undefined}
              />
              {formErrors.toYear && (
                <p id="to-year-error" className="mt-1 text-xs text-red-600">{formErrors.toYear}</p>
              )}
            </div>
          </div>
        )}

        {form.scope === 'month' && (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="block text-sm font-medium mb-2">Month</label>
              <select
                name="month"
                value={form.month}
                onChange={(e) => handleInputChange('month', e.target.value)}
                className={`w-full p-2 border rounded-md ${
                  formErrors.month ? 'border-red-500' : 'border-gray-300'
                }`}
                aria-invalid={!!formErrors.month}
              >
                <option value="">Select month</option>
                {[1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12].map((m) => (
                  <option key={m} value={String(m)}>
                    {m === 1 ? 'JAN' : m === 2 ? 'FEB' : m === 3 ? 'MAR' : m === 4 ? 'APR' : m === 5 ? 'MAY' : m === 6 ? 'JUN' : m === 7 ? 'JUL' : m === 8 ? 'AUG' : m === 9 ? 'SEP' : m === 10 ? 'OCT' : m === 11 ? 'NOV' : 'DEC'}
                  </option>
                ))}
              </select>
              {formErrors.month && <p className="mt-1 text-xs text-red-600">{formErrors.month}</p>}
            </div>
            <div>
              <label className="block text-sm font-medium mb-2">Year</label>
              <input
                type="number"
                name="monthYear"
                value={form.monthYear}
                onChange={(e) => handleInputChange('monthYear', e.target.value)}
                min="1990"
                max="2100"
                maxLength={4}
                className={`w-full p-2 border rounded-md ${
                  formErrors.monthYear ? 'border-red-500' : 'border-gray-300'
                }`}
                aria-invalid={!!formErrors.monthYear}
                aria-describedby={formErrors.monthYear ? 'month-year-error' : undefined}
              />
              {formErrors.monthYear && (
                <p id="month-year-error" className="mt-1 text-xs text-red-600">{formErrors.monthYear}</p>
              )}
            </div>
          </div>
        )}

        {form.scope === 'date' && (
          <div>
            <label className="block text-sm font-medium mb-2">Date</label>
            <input
              type="date"
              name="date"
              value={form.date}
              onChange={(e) => handleInputChange('date', e.target.value)}
              max={todayStr()}
              className={`w-full p-2 border rounded-md ${
                formErrors.date ? 'border-red-500' : 'border-gray-300'
              }`}
              aria-invalid={!!formErrors.date}
              aria-describedby={formErrors.date ? 'date-error' : undefined}
            />
            {formErrors.date && <p className="mt-1 text-xs text-red-600">{formErrors.date}</p>}
            <p className="text-xs text-gray-500 mt-1">YYYY-MM-DD is converted to DD-MON-YYYY for the NSE API.</p>
          </div>
        )}

        <div className="p-4 border border-gray-200 rounded bg-gray-50">
          <h4 className="text-xs font-medium text-gray-500 uppercase mb-3">Options</h4>
          <div className="space-y-3">
            <label className="flex items-start gap-3 cursor-pointer">
              <input
                type="checkbox"
                checked={form.force}
                onChange={() => handleToggle('force')}
                className="rounded border-gray-300 text-gold-primary focus:ring-gold-primary mt-0.5"
              />
              <div>
                <p className="text-sm font-medium">Force overwrite</p>
                <p className="text-xs text-gray-500">Re-fetch and overwrite rows that already exist. Off = skip days/months already stored.</p>
              </div>
            </label>
            <label className="flex items-start gap-3 cursor-pointer">
              <input
                type="checkbox"
                checked={form.dryRun}
                onChange={() => handleToggle('dryRun')}
                className="rounded border-gray-300 text-gold-primary focus:ring-gold-primary mt-0.5"
              />
              <div>
                <p className="text-sm font-medium">Dry run</p>
                <p className="text-xs text-gray-500">Fetch and validate from NSE but write nothing.</p>
              </div>
            </label>
          </div>
        </div>

        <div className="p-3 border border-gray-200 rounded bg-gray-50">
          <p className="text-sm font-medium mb-1">Request preview</p>
          <p className="text-sm text-gray-700">
            This will make about <span className="font-semibold">{estimate.count}</span>
            {estimate.count === 1 ? 'request' : 'requests'} to NSE.
          </p>
          {estimate.isLarge && (
            <p className="mt-1 text-sm font-medium text-amber-800 bg-amber-50 p-2 rounded">
              ⚠ Large backfill, this can take several minutes.
            </p>
          )}
        </div>

        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => handlePreset('current-month-daily')}
            className="text-xs px-3 py-1.5 border border-gray-300 rounded-md text-gray-700 hover:bg-gray-50"
          >
            Current month (daily)
          </button>
          <button
            type="button"
            onClick={() => handlePreset('current-year-daily')}
            className="text-xs px-3 py-1.5 border border-gray-300 rounded-md text-gray-700 hover:bg-gray-50"
          >
            Current year (daily)
          </button>
          <button
            type="button"
            onClick={() => handlePreset('refresh-year-monthly')}
            className="text-xs px-3 py-1.5 border border-gray-300 rounded-md text-gray-700 hover:bg-gray-50"
          >
            Refresh current year (monthly)
          </button>
          <button
            type="button"
            onClick={() => handlePreset('backfill-2008')}
            className="text-xs px-3 py-1.5 border border-gray-300 rounded-md text-gray-700 hover:bg-gray-50"
          >
            Backfill 2008 → now (daily)
          </button>
        </div>

        <button
          type="submit"
          disabled={submitDisabled}
          className={`w-full py-3 px-4 rounded-md font-semibold ${
            submitDisabled
              ? 'bg-gray-400 text-white opacity-50 cursor-not-allowed'
              : 'bg-gold-primary text-white hover:bg-gold-dark'
          }`}
        >
          {isSubmitting ? 'Starting…' : 'Start ingestion'}
        </button>
      </form>

      {activeJob && (
        <div className="mt-6 p-4 border rounded-lg bg-blue-50 border-blue-200">
          <div className="flex items-center justify-between mb-3">
            <h3 className="text-sm font-semibold">Active ingestion job</h3>
            <span className={`text-xs font-medium px-2 py-0.5 rounded ${statusColor(activeJob.status)}`}>
              {activeJob.status.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase())}
            </span>
          </div>
          <div className="space-y-2 text-sm mb-3">
            <p><span className="font-medium text-gray-600">Job ID:</span> {activeJob.id}</p>
            <p><span className="font-medium text-gray-600">Params:</span> {formatScope(activeJob.params)}</p>
            <p><span className="font-medium text-gray-600">Progress:</span>
              <span aria-live="polite">{activeJob.progress.done} of {activeJob.progress.total} periods</span>
            </p>
            <p><span className="font-medium text-gray-600">Elapsed:</span>
              {activeJob.started_at && activeJob.finished_at
                ? `${Math.floor((new Date(activeJob.finished_at).getTime() - new Date(activeJob.started_at).getTime()) / 1000)}s`
                : activeJob.started_at
                ? 'running…'
                : '—'}
            </p>
          </div>
          <div className="w-full bg-gray-200 rounded-full h-2 mb-3">
            <div
              className="bg-gold-primary h-2 rounded-full transition-all duration-300"
              style={{ width: `${Math.min(100, (activeJob.progress.total ? (activeJob.progress.done / activeJob.progress.total) * 100 : 0))}%` }}
              role="progressbar"
              aria-valuenow={activeJob.progress.done}
              aria-valuemin={0}
              aria-valuemax={activeJob.progress.total}
            />
          </div>

          {activeJob.status !== 'queued' && activeJob.status !== 'running' && activeJob.result && (
            <div className="mt-4 p-3 border border-gray-200 rounded bg-white">
              <h4 className="text-xs font-medium text-gray-500 uppercase mb-2">Result summary</h4>
              <div className="grid grid-cols-1 md:grid-cols-4 gap-2 text-xs">
                <div><span className="font-medium text-gray-600 block">Requests</span><span>{activeJob.result.requests}</span></div>
                <div><span className="font-medium text-gray-600 block">Fetched</span><span>{activeJob.result.fetched}</span></div>
                <div><span className="font-medium text-gray-600 block">{activeJob.params.dry_run ? 'Would upsert' : 'Upserted'}</span><span>{activeJob.result.upserted}</span></div>
                <div><span className="font-medium text-gray-600 block">Skipped (existing)</span><span>{activeJob.result.skipped_existing}</span></div>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-4 gap-2 text-xs mt-2">
                <div><span className="font-medium text-gray-600 block">Empty periods</span><span>{activeJob.result.empty_months}</span></div>
                <div><span className="font-medium text-gray-600 block">Skipped future</span><span>{activeJob.result.skipped_future}</span></div>
                <div><span className="font-medium text-gray-600 block">Errors</span><span className={activeJob.result.error_count > 0 ? 'text-red-600' : 'text-gray-600'}>{activeJob.result.error_count}</span></div>
              </div>
              {activeJob.result.errors && activeJob.result.errors.length > 0 && (
                <details className="mt-3">
                  <summary className="cursor-pointer text-xs font-medium text-blue-600">Show errors ({activeJob.result.errors.length})</summary>
                  <pre className="mt-2 text-xs text-red-600 font-mono max-h-32 overflow-y-auto p-2 bg-red-50 rounded">
                    {activeJob.result.errors.join('\n')}
                  </pre>
                </details>
              )}
              {activeJob.error && activeJob.status === 'failed' && (
                <p className="mt-3 text-sm text-red-700 bg-red-50 p-2 rounded">{activeJob.error}</p>
              )}
            </div>
          )}
        </div>
      )}

      <div className="mt-6">
        <div className="flex items-center justify-between mb-3">
          <h3 className="text-sm font-semibold">Job history</h3>
          <button
            onClick={handleRefreshJobs}
            disabled={isSubmitting}
            className="text-xs px-3 py-1.5 border border-gray-300 rounded-md text-gray-700 hover:bg-gray-50 disabled:opacity-50"
          >
            Refresh
          </button>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm border-collapse">
            <thead>
              <tr className="border-b border-gray-200">
                <th className="text-left pb-2 text-xs font-medium text-gray-500">Started at</th>
                <th className="text-left pb-2 text-xs font-medium text-gray-500">Dataset</th>
                <th className="text-left pb-2 text-xs font-medium text-gray-500">Scope</th>
                <th className="text-left pb-2 text-xs font-medium text-gray-500">Status</th>
                <th className="text-right pb-2 text-xs font-medium text-gray-500">Upserted</th>
                <th className="text-right pb-2 text-xs font-medium text-gray-500">Errors</th>
              </tr>
            </thead>
            <tbody>
              {jobs.length === 0 ? (
                <tr>
                  <td colSpan={6} className="p-4 text-center text-sm text-gray-500">
                    No jobs since the server last restarted.
                  </td>
                </tr>
              ) : (
                jobs.map((job) => (
                  <tr
                    key={job.id}
                    onClick={() => handleViewJob(job.id)}
                    className="border-b border-gray-100 hover:bg-gray-50 cursor-pointer group"
                  >
                    <td className="p-3">{formatLocalTime(job.started_at)}</td>
                    <td className="p-3">{job.params.dataset}</td>
                    <td className="p-3 truncate max-w-[150px]">{formatScope(job.params)}</td>
                    <td className="p-3">
                      <span className={`text-xs font-medium px-2 py-0.5 rounded ${statusColor(job.status)}`}>
                        {job.status.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase())}
                      </span>
                    </td>
                    <td className="p-3 text-right">{job.result?.upserted ?? '—'}</td>
                    <td className="p-3 text-right">{job.result?.error_count ?? '—'}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

