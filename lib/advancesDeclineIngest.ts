import type { Dataset, IngestRequest, ScopeType } from '@/types/advancesDecline';

export const MONTHS = [
  'JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN',
  'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC',
] as const;

export type MonthAbbr = (typeof MONTHS)[number];

export interface AdForm {
  dataset: Dataset;
  scope: ScopeType;
  year: string;
  fromYear: string;
  toYear: string;
  month: string;
  monthYear: string;
  date: string;
  force: boolean;
  dryRun: boolean;
}

export interface FormErrors {
  [key: string]: string;
}

export interface Estimate {
  count: number;
  isLarge: boolean;
}

const MIN_YEAR = 1990;
const MAX_YEAR = 2100;

function currentYear(): number {
  return new Date().getFullYear();
}

function currentMonth(): number {
  return new Date().getMonth() + 1;
}

export function toNseDate(isoDate: string): string {
  const parts = isoDate.split('-');
  if (parts.length !== 3) return isoDate;
  const [y, m, d] = parts;
  const monthIndex = parseInt(m, 10) - 1;
  const mon: MonthAbbr = MONTHS[monthIndex] ?? 'JAN';
  return `${String(d).padStart(2, '0')}-${mon}-${y}`;
}

export function toNseMonth(year: number, month: number): string {
  const mon: MonthAbbr = MONTHS[month - 1] ?? 'JAN';
  return `${year}-${mon}`;
}

export function validateForm(form: AdForm): { valid: boolean; errors: FormErrors } {
  const errors: FormErrors = {};
  const curYear = currentYear();
  const curMonth = currentMonth();

  if (form.dataset === 'monthly' && (form.scope === 'month' || form.scope === 'date')) {
    errors.scope = 'Monthly dataset only supports Single year and Year range.';
  }

  if (form.scope === 'year' || form.scope === 'range') {
    if (form.year === '') {
      errors.year = 'Year is required.';
    } else {
      const y = parseInt(form.year, 10);
      if (isNaN(y) || y < MIN_YEAR || y > MAX_YEAR) {
        errors.year = `Year must be between ${MIN_YEAR} and ${MAX_YEAR}.`;
      } else if (y > curYear) {
        errors.year = 'Year cannot be in the future.';
      }
    }
  }

  if (form.scope === 'range') {
    if (form.fromYear === '') {
      errors.fromYear = 'From year is required.';
    } else {
      const fy = parseInt(form.fromYear, 10);
      if (isNaN(fy) || fy < MIN_YEAR || fy > MAX_YEAR) {
        errors.fromYear = `From year must be between ${MIN_YEAR} and ${MAX_YEAR}.`;
      } else if (fy > curYear) {
        errors.fromYear = 'From year cannot be in the future.';
      }
    }
    if (form.toYear === '') {
      errors.toYear = 'To year is required.';
    } else {
      const ty = parseInt(form.toYear, 10);
      if (isNaN(ty) || ty < MIN_YEAR || ty > MAX_YEAR) {
        errors.toYear = `To year must be between ${MIN_YEAR} and ${MAX_YEAR}.`;
      } else if (ty > curYear) {
        errors.toYear = 'To year cannot be in the future.';
      }
    }
    if (form.fromYear !== '' && form.toYear !== '') {
      const fy = parseInt(form.fromYear, 10);
      const ty = parseInt(form.toYear, 10);
      if (!isNaN(fy) && !isNaN(ty) && fy > ty) {
        errors.toYear = 'To year must be greater than or equal to From year.';
      }
    }
  }

  if (form.scope === 'month') {
    if (form.month === '') {
      errors.month = 'Month is required.';
    }
    if (form.monthYear === '') {
      errors.monthYear = 'Year is required.';
    } else {
      const y = parseInt(form.monthYear, 10);
      const m = parseInt(form.month, 10);
      if (isNaN(y) || y < MIN_YEAR || y > MAX_YEAR) {
        errors.monthYear = `Year must be between ${MIN_YEAR} and ${MAX_YEAR}.`;
      } else if (isNaN(m) || m < 1 || m > 12) {
        errors.month = 'Select a valid month.';
      } else if (y > curYear || (y === curYear && m > curMonth)) {
        errors.monthYear = 'Month cannot be in the future.';
      }
    }
  }

  if (form.scope === 'date') {
    if (form.date === '') {
      errors.date = 'Date is required.';
    } else {
      const today = new Date();
      const todayStr = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
      if (form.date > todayStr) {
        errors.date = 'Date cannot be in the future.';
      }
    }
  }

  return { valid: Object.keys(errors).length === 0, errors };
}
export function buildIngestRequest(form: AdForm): IngestRequest {
  const base = {
    dataset: form.dataset,
    force: form.force,
    dry_run: form.dryRun,
  };

  switch (form.scope) {
    case 'year':
      return { ...base, scope: 'year', year: parseInt(form.year, 10) };
    case 'range':
      return {
        ...base,
        scope: 'range',
        from_year: parseInt(form.fromYear, 10),
        to_year: parseInt(form.toYear, 10),
      };
    case 'month':
      return {
        ...base,
        scope: 'month',
        month: toNseMonth(parseInt(form.monthYear, 10), parseInt(form.month, 10)),
      };
    case 'date':
      return {
        ...base,
        scope: 'date',
        date: toNseDate(form.date),
      };
    default:
      return { ...base, scope: 'year', year: currentYear() };
  }
}

export function estimateRequests(form: AdForm): Estimate {
  let count = 0;
  const { dataset, scope } = form;

  if (scope === 'year') {
    count = dataset === 'daily' ? 12 : 1;
  } else if (scope === 'range') {
    const from = parseInt(form.fromYear, 10);
    const to = parseInt(form.toYear, 10);
    const years = !isNaN(from) && !isNaN(to) && to >= from ? to - from + 1 : 0;
    count = dataset === 'daily' ? 12 * years : years;
  } else if (scope === 'month' || scope === 'date') {
    count = 1;
  }

  return { count, isLarge: count > 100 };
}

export function formatScope(params: IngestRequest): string {
  const parts: string[] = [];
  if (params.scope === 'year') parts.push(`year ${params.year}`);
  if (params.scope === 'range') parts.push(`${params.from_year}-${params.to_year}`);
  if (params.scope === 'month') parts.push(`month ${params.month}`);
  if (params.scope === 'date') parts.push(`date ${params.date}`);
  if (params.force) parts.push('force');
  if (params.dry_run) parts.push('dry run');
  return `${params.dataset}, ${parts.join(', ')}`;
}

