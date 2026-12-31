'use client';
import type { JobHealth } from '@/lib/jobWatch';

const span = (min: number) => { const n = min < 90 ? Math.max(1, Math.round(min)) : min < 48 * 60 ? Math.round(min / 60) : Math.round(min / 1440); return `${n} ${min < 90 ? 'minute' : min < 48 * 60 ? 'hour' : 'day'}${n === 1 ? '' : 's'}`; };
const every = (min: number) => (min >= 1440 ? 'once a day' : `every ${span(min)}`);

/** Which scheduled jobs have stopped or run too rarely, what that breaks, and how to put it right. */
export default function JobsPanel({ jobs, now }: { jobs: JobHealth[] | null; now: string }) {
  if (!jobs) return <p className="text-sm text-red-400">Could not read when the background jobs last ran.</p>;
  const ago = (iso: string) => `${span((new Date(now).getTime() - new Date(iso).getTime()) / 60_000)} ago`;
  const bad = jobs.filter((j) => j.state === 'late' || j.state === 'never');
  return (
    <div className="bg-gray-900 border border-white/10 rounded-xl p-4">
      {bad.length === 0 ? <p className="text-sm font-bold text-green-400">All background jobs are running on time.</p> : (
        <div role="alert">
          <p className="text-sm font-bold text-red-400">{bad.length} background {bad.length === 1 ? 'job has' : 'jobs have'} stopped or {bad.length === 1 ? 'runs' : 'run'} too rarely</p>
          <ul className="mt-2 divide-y divide-white/10">
            {bad.map((j) => (
              <li key={j.name} className="py-2.5">
                <p className="text-sm font-semibold text-white">{j.label}</p>
                <p className="text-xs text-gray-400 mt-0.5">{j.lastRunAt ? `Last ran ${ago(j.lastRunAt)}.` : 'No run on record.'} It should run {every(j.everyMinutes)}. Affects: {j.affects}.</p>
                <p className="text-xs text-gray-400 mt-0.5 break-all">/api/cron/{j.name}</p>
              </li>))}
          </ul>
          <p className="text-xs text-gray-400 mt-2">Open cron-job.org, find the job with that address, check it is switched on and set how often it runs. If it is missing, copy one that works and change the address.</p>
        </div>
      )}
      <details className="mt-3">
        <summary className="text-xs font-bold text-purple-400 cursor-pointer">See all {jobs.length} jobs</summary>
        <ul className="mt-2 divide-y divide-white/10">
          {jobs.map((j) => (
            <li key={j.name} className="py-2 flex flex-wrap justify-between gap-x-4 text-xs">
              <span className="text-gray-300">{j.label}</span>
              <span className={j.state === 'ok' ? 'text-green-400' : j.state === 'idle' ? 'text-gray-500' : 'text-red-400'}>{j.lastRunAt ? `${ago(j.lastRunAt)} (${every(j.everyMinutes)})` : j.state === 'idle' ? 'Not set up, and nothing needs it yet' : 'No run on record'}</span>
            </li>))}
        </ul>
      </details>
    </div>
  );
}
