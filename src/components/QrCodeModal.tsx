import { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { Check, Copy, X } from 'lucide-react';
import type { ClassroomClass } from '../../shared/types';

interface QrCodeModalProps {
  cls: ClassroomClass;
  onClose: () => void;
}

export function QrCodeModal({ cls, onClose }: QrCodeModalProps) {
  const [qrDataUrl, setQrDataUrl] = useState<string>('');
  const [copied, setCopied] = useState(false);

  const joinUrl = `${window.location.origin}/?join=${encodeURIComponent(cls.joinCode)}`;

  useEffect(() => {
    let active = true;
    QRCode.toDataURL(joinUrl, {
      width: 320,
      margin: 2,
      color: {
        dark: '#0F172A',
        light: '#FFFFFF',
      },
    })
      .then((url) => {
        if (active) setQrDataUrl(url);
      })
      .catch(() => {
        if (active) setQrDataUrl('');
      });
    return () => {
      active = false;
    };
  }, [joinUrl]);

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(joinUrl);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard blocked in restricted frame
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-xs p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="qr-modal-title"
    >
      <div className="w-full max-w-md rounded-2xl bg-white border border-slate-200 shadow-xl p-6 sm:p-8">
        <div className="flex items-start justify-between gap-4">
          <div>
            <p className="text-xs font-medium text-slate-500">
              {cls.subject} · {cls.mode === 'online' ? 'Online Class' : 'Physical Classroom'}
            </p>
            <h2
              id="qr-modal-title"
              className="mt-1 text-xl font-semibold text-slate-900 text-balance"
            >
              {cls.className}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close QR dialog"
            className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg text-slate-500 hover:text-slate-900 hover:bg-slate-100 transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="mt-6 flex flex-col items-center rounded-xl bg-slate-50 border border-slate-200 p-6">
          {qrDataUrl ? (
            <img
              src={qrDataUrl}
              alt={`QR code to join class ${cls.joinCode}`}
              className="w-56 h-56 rounded-lg bg-white p-2 border border-slate-200"
              referrerPolicy="no-referrer"
            />
          ) : (
            <div className="w-56 h-56 rounded-lg bg-white border border-slate-200 flex items-center justify-center text-xs text-slate-500">
              Generating QR code...
            </div>
          )}

          <div className="mt-4 text-center">
            <div className="text-xs text-slate-500">Classroom Join Code</div>
            <div className="mt-1 font-mono text-2xl font-semibold tracking-wider text-slate-900 tabular-nums">
              {cls.joinCode}
            </div>
            <div className="mt-1 text-xs text-slate-500 tabular-nums">
              {cls.connectedCount} student{cls.connectedCount === 1 ? '' : 's'} connected right now
            </div>
          </div>
        </div>

        <div className="mt-5 flex items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
          <span className="text-xs font-mono text-slate-600 truncate flex-1">
            {joinUrl}
          </span>
          <button
            type="button"
            onClick={handleCopy}
            className="min-h-[36px] px-3 py-1.5 rounded-md text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-100 transition-colors inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
          >
            {copied ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
            {copied ? 'Copied' : 'Copy Link'}
          </button>
        </div>

        <div className="mt-5 flex justify-end">
          <button
            type="button"
            onClick={onClose}
            className="w-full min-h-[44px] px-4 py-2.5 rounded-lg bg-slate-900 text-white text-sm font-medium hover:bg-slate-800 transition-colors"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
}
