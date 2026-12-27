'use client';

import { useEffect, useRef, useState } from 'react';
import { useSession } from 'next-auth/react';
import { CheckCircle, Fingerprint, Loader2 } from 'lucide-react';
import { askingStopped, deviceHasBiometrics, enablePasskey, neverAsk, offerAnswered, offerWaiting, passkeyOnHere } from '@/lib/passkey';

/** Asked once after a login, on devices that can do it and do not have a passkey yet. */
export default function PasskeyOffer() {
  const { data: session, status } = useSession();
  const email = session?.user?.email ?? '';
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState('');
  const dialog = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    if (status !== 'authenticated' || !email || !offerWaiting()) return;
    let live = true;
    (async () => {
      if (askingStopped(email) || !(await deviceHasBiometrics())) return;
      if (passkeyOnHere(email)) {
        // Ask again only if every passkey has since been removed from the account.
        const res = await fetch('/api/auth/webauthn/credentials').catch(() => null);
        if (!res?.ok || ((await res.json()) as unknown[]).length) return;
      }
      if (live) setOpen(true);
    })();
    return () => { live = false; };
  }, [status, email]);

  useEffect(() => {
    const el = dialog.current;
    if (open && el && !el.open) { if (el.showModal) el.showModal(); else el.setAttribute('open', ''); }
  }, [open]);

  if (!open) return null;

  const close = () => { offerAnswered(); setOpen(false); };

  const turnOn = async () => {
    setBusy(true);
    setError('');
    try {
      await enablePasskey(email);
      offerAnswered();
      setDone(true);
    } catch (e) {
      const name = (e as Error).name;
      setError(name === 'NotAllowedError' || name === 'AbortError' ? 'That was cancelled. You can try again.' : (e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <dialog ref={dialog} onClose={close} aria-labelledby="passkey-title" className="w-[min(92vw,380px)] rounded-2xl border border-slate-200 bg-white p-6 text-center shadow-2xl backdrop:bg-slate-900/50">
      <span className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-purple-50 text-purple-700">
        {done ? <CheckCircle className="h-6 w-6" aria-hidden="true" /> : <Fingerprint className="h-6 w-6" aria-hidden="true" />}
      </span>
      <h2 id="passkey-title" className="text-lg font-bold text-slate-900">{done ? 'You’re all set' : 'Log in faster next time?'}</h2>
      <p className="mt-2 text-sm text-slate-600">
        {done
          ? 'Next time, tap “Log in with Face ID / fingerprint” on the login page.'
          : 'Use your face or fingerprint instead of your password on this device. Only do this on a device that is yours.'}
      </p>
      {error && <p role="alert" className="mt-3 text-sm text-red-600">{error}</p>}
      {done ? (
        <button type="button" onClick={close} className="mt-5 w-full rounded-xl bg-purple-700 px-4 py-3 text-sm font-semibold text-white hover:bg-purple-800">Done</button>
      ) : (
        <>
          <button type="button" autoFocus onClick={turnOn} disabled={busy} className="mt-5 flex w-full items-center justify-center gap-2 rounded-xl bg-purple-700 px-4 py-3 text-sm font-semibold text-white hover:bg-purple-800 disabled:opacity-60">
            {busy && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />} Turn on Face ID / fingerprint
          </button>
          <button type="button" onClick={close} className="mt-2 w-full rounded-xl px-4 py-2.5 text-sm font-semibold text-slate-600 hover:bg-slate-100">Not now</button>
          <button type="button" onClick={() => { neverAsk(email); close(); }} className="mt-1 text-xs text-slate-400 underline hover:text-slate-600">Don’t ask again on this device</button>
        </>
      )}
    </dialog>
  );
}
