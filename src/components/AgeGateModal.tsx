import React from 'react';
import { ShieldAlert, ArrowLeft, CheckCircle2 } from 'lucide-react';

interface AgeGateModalProps {
  isOpen: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

export const AgeGateModal: React.FC<AgeGateModalProps> = ({
  isOpen,
  onConfirm,
  onCancel,
}) => {
  if (!isOpen) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="age-gate-title"
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/85 backdrop-blur-md"
    >
      <div className="w-full max-w-md rounded-2xl bg-[#12121A] border border-white/10 shadow-2xl overflow-hidden">
        <div className="h-1.5 w-full bg-[#F41E83]" />
        <div className="p-6 sm:p-7 space-y-5 text-center">
          <div className="mx-auto w-14 h-14 rounded-2xl bg-[#F41E83]/15 border border-[#F41E83]/40 flex items-center justify-center">
            <ShieldAlert className="w-7 h-7 text-[#F41E83]" />
          </div>

          <div className="space-y-2">
            <p className="text-[11px] font-bold uppercase tracking-[0.2em] text-[#F41E83]">
              Age Verification · 18+
            </p>
            <h2 id="age-gate-title" className="text-xl sm:text-2xl font-bold text-white tracking-tight">
              Midnight (18+) Section
            </h2>
            <p className="text-sm text-slate-300 leading-relaxed">
              This section contains mature dramas and 18+ rated titles. Please confirm you are
              at least <strong className="text-white">18 years of age</strong> to continue.
              No login or account is required.
            </p>
          </div>

          <div className="flex flex-col sm:flex-row gap-3 pt-2">
            <button
              type="button"
              onClick={onCancel}
              className="flex-1 px-4 py-3 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] border border-white/10 text-slate-200 font-semibold text-sm flex items-center justify-center gap-2 transition cursor-pointer"
            >
              <ArrowLeft className="w-4 h-4" />
              <span>Go Back</span>
            </button>
            <button
              type="button"
              onClick={onConfirm}
              className="flex-1 px-4 py-3 rounded-xl bg-[#F41E83] hover:bg-[#d91774] text-white font-bold text-sm flex items-center justify-center gap-2 shadow-lg shadow-[#F41E83]/25 transition cursor-pointer"
            >
              <CheckCircle2 className="w-4 h-4" />
              <span>I am 18+</span>
            </button>
          </div>

          <p className="text-[11px] text-slate-500">
            Your confirmation is saved locally on this device only.
          </p>
        </div>
      </div>
    </div>
  );
};
