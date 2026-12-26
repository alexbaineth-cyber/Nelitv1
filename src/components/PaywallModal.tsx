import React, { useState, useEffect, useRef } from 'react';
import {
  X, Crown, Lock, CheckCircle2, Smartphone, RefreshCw,
  ShieldCheck, Sparkles, AlertCircle, Loader2, ArrowLeft
} from 'lucide-react';
import { VIFURUSHI_PLANS, type Channel } from '../data/channels.ts';
import { useAuth } from '../context/AuthContext.tsx';
import { normalizePhoneNumber } from '../lib/supabase.ts';

interface PaywallModalProps {
  isOpen: boolean;
  onClose: () => void;
  channel?: Channel | null;
  initialPlanId?: string;
  onSuccess?: () => void;
}

type ModalTab = 'pay' | 'verify_existing';
type PaymentStep = 'select' | 'waiting' | 'success';

export const PaywallModal: React.FC<PaywallModalProps> = ({
  isOpen,
  onClose,
  channel,
  initialPlanId = 'plan_7days',
  onSuccess
}) => {
  const {
    phone: savedPhone,
    email,
    updateUserSubscriptionLocally,
    refreshProfile,
    linkPhoneToAccount
  } = useAuth();

  const [tab, setTab] = useState<ModalTab>('pay');
  const [step, setStep] = useState<PaymentStep>('select');
  const [selectedPlanId, setSelectedPlanId] = useState<string>(initialPlanId);
  const [phoneInput, setPhoneInput] = useState<string>(savedPhone || '');
  const [orderId, setOrderId] = useState<string>('');
  const [loading, setLoading] = useState<boolean>(false);
  const [verifying, setVerifying] = useState<boolean>(false);
  const [resending, setResending] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [infoMsg, setInfoMsg] = useState<string | null>(null);
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const selectedPlan = VIFURUSHI_PLANS.find((p) => p.id === selectedPlanId) || VIFURUSHI_PLANS[1];

  useEffect(() => {
    if (isOpen) {
      setErrorMsg(null);
      setInfoMsg(null);
      setStep('select');
      setTab('pay');
      setOrderId('');
      if (initialPlanId && VIFURUSHI_PLANS.some((p) => p.id === initialPlanId)) {
        setSelectedPlanId(initialPlanId);
      }
      if (savedPhone && !phoneInput) {
        setPhoneInput(savedPhone);
      }
    } else if (pollRef.current) {
      clearInterval(pollRef.current);
      pollRef.current = null;
    }
  }, [isOpen, initialPlanId, savedPhone]);

  const stopPolling = () => {
    if (pollRef.current) {
      clearInterval(pollRef.current);
      pollRef.current = null;
    }
  };

  const handlePaymentConfirmed = (confirmedOrderId: string, paidPhone: string) => {
    stopPolling();
    updateUserSubscriptionLocally(
      selectedPlan.name,
      selectedPlan.durationDays,
      confirmedOrderId,
      paidPhone
    );
    void refreshProfile();
    setStep('success');
    setErrorMsg(null);
    setInfoMsg('Malipo yamekamilika! Chaneli zote zimefunguliwa na matangazo yote yameondolewa.');
    onSuccess?.();
  };

  // Auto-poll HarakaPay order status every 4 seconds while waiting for PIN
  useEffect(() => {
    if (!isOpen || step !== 'waiting' || !orderId) return;

    const cleanPhone = normalizePhoneNumber(phoneInput);
    pollRef.current = setInterval(async () => {
      try {
        const res = await fetch(`/api/harakapay/status/${encodeURIComponent(orderId)}`);
        if (!res.ok) return;
        const data = await res.json();
        if (data?.status === 'completed') {
          handlePaymentConfirmed(orderId, cleanPhone);
        } else if (data?.status === 'failed') {
          stopPolling();
          setErrorMsg('Malipo yamekataliwa au yameshindikana. Tafadhali jaribu tena.');
        }
      } catch {}
    }, 4000);

    return () => stopPolling();
  }, [isOpen, step, orderId, phoneInput, selectedPlan]);

  if (!isOpen) return null;

  const handleInitiatePayment = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setInfoMsg(null);

    const cleanPhone = normalizePhoneNumber(phoneInput);
    if (!/^0\d{9}$/.test(cleanPhone)) {
      setErrorMsg('Tafadhali weka namba sahihi ya simu ya Tanzania (mfano: 0712345678 au 0655123456).');
      return;
    }

    setLoading(true);
    try {
      const res = await fetch('/api/harakapay/collect', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          phone: cleanPhone,
          planId: selectedPlan.id,
          email: email || undefined
        })
      });
      const data = await res.json();

      if (data?.success && data?.orderId) {
        setPhoneInput(cleanPhone);
        setOrderId(data.orderId);
        setInfoMsg(data.message || 'USSD push imetumwa kwenye simu yako. Ingiza PIN kukamilisha malipo.');
        setStep('waiting');
      } else {
        setErrorMsg(data?.error || 'Imeshindikana kutuma ombi la malipo. Jaribu tena.');
      }
    } catch {
      setErrorMsg('Hitilafu ya mtandao. Hakikisha intaneti yako ipo sawa kisha jaribu tena.');
    } finally {
      setLoading(false);
    }
  };

  const handleManualVerify = async () => {
    if (!orderId || verifying) return;
    setVerifying(true);
    setErrorMsg(null);
    try {
      const cleanPhone = normalizePhoneNumber(phoneInput);
      const res = await fetch('/api/harakapay/verify-payment', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          orderId,
          phone: cleanPhone,
          email: email || undefined
        })
      });
      const data = await res.json();
      if (data?.verified && data?.status === 'completed') {
        handlePaymentConfirmed(orderId, cleanPhone);
      } else if (data?.status === 'failed') {
        setErrorMsg(data.message || 'Malipo yamekataliwa au yameshindikana.');
      } else {
        setInfoMsg(data?.message || data?.error || 'Bado tunasubiri uthibitisho wa PIN kutoka kwenye simu yako.');
      }
    } catch {
      setErrorMsg('Imeshindikana kuwasiliana na server. Jaribu tena.');
    } finally {
      setVerifying(false);
    }
  };

  const handleResendPush = async () => {
    if (resending) return;
    setResending(true);
    setErrorMsg(null);
    try {
      const cleanPhone = normalizePhoneNumber(phoneInput);
      const res = await fetch('/api/harakapay/resend-push', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          phone: cleanPhone,
          planId: selectedPlan.id,
          email: email || undefined
        })
      });
      const data = await res.json();
      if (data?.success && data?.orderId) {
        setOrderId(data.orderId);
        setInfoMsg(data.message || 'Ombi jipya la USSD limetumwa kwenye simu yako.');
      } else {
        setErrorMsg(data?.error || 'Haikuweza kutuma ombi jipya sasa.');
      }
    } catch {
      setErrorMsg('Hitilafu ya mtandao wakati wa kutuma tena USSD.');
    } finally {
      setResending(false);
    }
  };

  const handleLinkExisting = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setInfoMsg(null);
    setLoading(true);
    try {
      const result = await linkPhoneToAccount(phoneInput);
      if (result.success) {
        setStep('success');
        setInfoMsg(result.message || 'Kifurushi chako kimerejeshwa! Matangazo yote yameondolewa.');
        onSuccess?.();
      } else {
        setErrorMsg(result.error || 'Namba hii haina kifurushi hai.');
      }
    } finally {
      setLoading(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-black/80 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-label="Jiunge na VIP NeliTv"
    >
      <div className="relative w-full max-w-lg max-h-[92vh] overflow-y-auto rounded-2xl bg-[#111622] border border-white/10 shadow-2xl">
        {/* Header */}
        <div className="sticky top-0 z-10 flex items-start justify-between gap-3 px-5 py-4 bg-[#111622]/95 backdrop-blur border-b border-white/[0.08]">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-[#1ce783]/15 border border-[#1ce783]/30 flex items-center justify-center shrink-0">
              {step === 'success' ? (
                <CheckCircle2 className="w-5 h-5 text-[#1ce783]" />
              ) : (
                <Crown className="w-5 h-5 text-[#1ce783]" />
              )}
            </div>
            <div>
              <h2 className="text-base sm:text-lg font-extrabold text-white leading-tight">
                {step === 'success'
                  ? 'Karibu VIP — Bila Matangazo!'
                  : channel
                    ? `Fungua ${channel.name}`
                    : 'Fungua Chaneli Zote + Bila Matangazo'}
              </h2>
              <p className="text-xs text-slate-400 mt-0.5">
                Malipo salama kupitia HarakaPay (M-Pesa, Tigo Pesa, Airtel, Halopesa)
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => {
              stopPolling();
              onClose();
            }}
            aria-label="Funga"
            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/10 transition cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-5 space-y-4">
          {step === 'success' ? (
            <div className="text-center py-4 space-y-4">
              <div className="w-16 h-16 mx-auto rounded-full bg-[#1ce783]/15 border border-[#1ce783]/40 flex items-center justify-center">
                <CheckCircle2 className="w-9 h-9 text-[#1ce783]" />
              </div>
              <div className="space-y-1.5">
                <h3 className="text-xl font-extrabold text-white">Kifurushi Chako Kimewashwa!</h3>
                <p className="text-sm text-slate-300">
                  {infoMsg || 'Chaneli zote zimefunguliwa na matangazo yote yameondolewa.'}
                </p>
              </div>
              <div className="flex flex-wrap items-center justify-center gap-2 text-xs font-semibold text-[#1ce783]">
                <span className="inline-flex items-center gap-1 px-3 py-1 rounded-full bg-[#1ce783]/10 border border-[#1ce783]/25">
                  <Sparkles className="w-3.5 h-3.5" /> Bila Matangazo Yote
                </span>
                <span className="inline-flex items-center gap-1 px-3 py-1 rounded-full bg-[#1ce783]/10 border border-[#1ce783]/25">
                  <ShieldCheck className="w-3.5 h-3.5" /> Chaneli Zote Wazi
                </span>
              </div>
              <button
                type="button"
                onClick={onClose}
                className="w-full py-3 rounded-xl bg-[#1ce783] hover:bg-[#19d377] text-[#04120b] font-extrabold text-sm transition active:scale-[0.99] cursor-pointer"
              >
                Endelea Kutazama Sasa
              </button>
            </div>
          ) : step === 'waiting' ? (
            <div className="space-y-4">
              <button
                type="button"
                onClick={() => {
                  stopPolling();
                  setStep('select');
                  setErrorMsg(null);
                  setInfoMsg(null);
                }}
                className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-400 hover:text-white transition cursor-pointer"
              >
                <ArrowLeft className="w-3.5 h-3.5" /> Badilisha kifurushi au namba
              </button>

              <div className="rounded-xl bg-[#182032] border border-[#1ce783]/25 p-4 text-center space-y-3">
                <div className="w-12 h-12 mx-auto rounded-full bg-[#1ce783]/15 flex items-center justify-center">
                  <Smartphone className="w-6 h-6 text-[#1ce783] animate-pulse" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-white">Angalia Simu Yako ({phoneInput})</h3>
                  <p className="text-xs text-slate-300 mt-1">
                    Ombi la kulipa <strong className="text-white">{selectedPlan.priceTsh.toLocaleString()} TSh</strong> ({selectedPlan.name}) limetumwa. Ingiza PIN yako kukamilisha.
                  </p>
                </div>
                <div className="inline-flex items-center gap-2 text-[11px] font-medium text-[#1ce783] bg-[#1ce783]/10 px-3 py-1.5 rounded-full">
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  <span>Tunasubiri uthibitisho wa malipo...</span>
                </div>
              </div>

              {infoMsg && (
                <div className="rounded-xl bg-emerald-500/10 border border-emerald-500/25 p-3 text-xs text-emerald-200 flex items-start gap-2">
                  <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-400" />
                  <span>{infoMsg}</span>
                </div>
              )}

              {errorMsg && (
                <div className="rounded-xl bg-red-500/10 border border-red-500/25 p-3 text-xs text-red-200 flex items-start gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-400" />
                  <span>{errorMsg}</span>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={handleManualVerify}
                  disabled={verifying}
                  className="py-3 px-4 rounded-xl bg-[#1ce783] hover:bg-[#19d377] disabled:opacity-60 text-[#04120b] font-extrabold text-sm flex items-center justify-center gap-2 transition cursor-pointer"
                >
                  {verifying ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <CheckCircle2 className="w-4 h-4" />
                  )}
                  <span>Nimelipa — Thibitisha</span>
                </button>
                <button
                  type="button"
                  onClick={handleResendPush}
                  disabled={resending}
                  className="py-3 px-4 rounded-xl bg-white/[0.07] hover:bg-white/[0.12] disabled:opacity-60 text-white font-bold text-sm border border-white/10 flex items-center justify-center gap-2 transition cursor-pointer"
                >
                  <RefreshCw className={`w-4 h-4 ${resending ? 'animate-spin' : ''}`} />
                  <span>Tuma Tena USSD</span>
                </button>
              </div>
              <p className="text-[11px] text-center text-slate-500">
                Order ID: {orderId}
              </p>
            </div>
          ) : (
            <>
              {/* Tabs */}
              <div className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-black/40 border border-white/[0.06]">
                <button
                  type="button"
                  onClick={() => {
                    setTab('pay');
                    setErrorMsg(null);
                    setInfoMsg(null);
                  }}
                  className={`py-2 px-3 rounded-lg text-xs font-bold transition cursor-pointer ${
                    tab === 'pay'
                      ? 'bg-[#1ce783] text-[#04120b]'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  Chagua Kifurushi
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setTab('verify_existing');
                    setErrorMsg(null);
                    setInfoMsg(null);
                  }}
                  className={`py-2 px-3 rounded-lg text-xs font-bold transition cursor-pointer ${
                    tab === 'verify_existing'
                      ? 'bg-[#1ce783] text-[#04120b]'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  Tayari Umelipia?
                </button>
              </div>

              {tab === 'pay' ? (
                <form onSubmit={handleInitiatePayment} className="space-y-4">
                  {/* Benefit Strip */}
                  <div className="rounded-xl bg-[#1ce783]/10 border border-[#1ce783]/25 px-3.5 py-2.5 flex items-center gap-2.5 text-xs text-emerald-100">
                    <Sparkles className="w-4 h-4 text-[#1ce783] shrink-0" />
                    <span>
                      Ukishalipia: <strong>chaneli zote zinafunguka</strong> na <strong>matangazo yote yanaondolewa</strong> papo hapo.
                    </span>
                  </div>

                  {/* Plan Selector */}
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                    {VIFURUSHI_PLANS.map((plan) => {
                      const active = plan.id === selectedPlanId;
                      return (
                        <button
                          key={plan.id}
                          type="button"
                          onClick={() => setSelectedPlanId(plan.id)}
                          className={`relative text-left p-3.5 rounded-xl border transition cursor-pointer ${
                            active
                              ? 'bg-[#1ce783]/15 border-[#1ce783] ring-1 ring-[#1ce783]/40'
                              : 'bg-white/[0.03] border-white/10 hover:border-white/25'
                          }`}
                        >
                          {plan.popular && (
                            <span className="absolute -top-2 right-2.5 px-2 py-0.5 rounded-full bg-[#1ce783] text-[#04120b] text-[10px] font-extrabold">
                              BORA
                            </span>
                          )}
                          <div className="text-[11px] font-bold text-slate-300">{plan.durationText}</div>
                          <div className="text-lg font-black text-white mt-1">
                            {plan.priceTsh.toLocaleString()} <span className="text-[11px] font-bold text-slate-400">TSh</span>
                          </div>
                          <div className="text-[10px] text-[#1ce783] font-semibold mt-1">
                            VIP + Bila Matangazo
                          </div>
                        </button>
                      );
                    })}
                  </div>

                  {/* Phone Input */}
                  <div className="space-y-1.5">
                    <label htmlFor="harakapay-phone" className="block text-xs font-bold text-slate-300">
                      Namba ya Simu ya Malipo (Tanzania)
                    </label>
                    <div className="relative">
                      <Smartphone className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
                      <input
                        id="harakapay-phone"
                        type="tel"
                        inputMode="tel"
                        placeholder="0712345678"
                        value={phoneInput}
                        onChange={(e) => setPhoneInput(e.target.value)}
                        required
                        className="w-full pl-10 pr-4 py-3 rounded-xl bg-black/40 border border-white/15 focus:border-[#1ce783] focus:outline-none text-white placeholder:text-slate-500 text-sm font-semibold"
                      />
                    </div>
                  </div>

                  {errorMsg && (
                    <div className="rounded-xl bg-red-500/10 border border-red-500/25 p-3 text-xs text-red-200 flex items-start gap-2">
                      <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-400" />
                      <span>{errorMsg}</span>
                    </div>
                  )}

                  <button
                    type="submit"
                    disabled={loading}
                    className="w-full py-3.5 px-4 rounded-xl bg-[#1ce783] hover:bg-[#19d377] disabled:opacity-60 text-[#04120b] font-extrabold text-sm flex items-center justify-center gap-2 transition active:scale-[0.99] cursor-pointer"
                  >
                    {loading ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin" />
                        <span>Inatuma ombi la USSD...</span>
                      </>
                    ) : (
                      <>
                        <Lock className="w-4 h-4" />
                        <span>Lipa {selectedPlan.priceTsh.toLocaleString()} TSh kwa HarakaPay</span>
                      </>
                    )}
                  </button>

                  <p className="text-[11px] text-center text-slate-400">
                    Chaneli za bure (Azam One, Sinema Zetu, Kids &amp; News teule) zinaendelea kupatikana bila malipo.
                  </p>
                </form>
              ) : (
                <form onSubmit={handleLinkExisting} className="space-y-4">
                  <p className="text-xs text-slate-300 leading-relaxed">
                    Weka namba ya simu uliyotumia kulipia kupitia HarakaPay ili tuthibitishe kifurushi chako kwenye Supabase na kuondoa matangazo yote mara moja.
                  </p>
                  <div className="space-y-1.5">
                    <label htmlFor="verify-phone" className="block text-xs font-bold text-slate-300">
                      Namba Iliyolipia
                    </label>
                    <input
                      id="verify-phone"
                      type="tel"
                      inputMode="tel"
                      placeholder="0712345678"
                      value={phoneInput}
                      onChange={(e) => setPhoneInput(e.target.value)}
                      required
                      className="w-full px-4 py-3 rounded-xl bg-black/40 border border-white/15 focus:border-[#1ce783] focus:outline-none text-white placeholder:text-slate-500 text-sm font-semibold"
                    />
                  </div>

                  {errorMsg && (
                    <div className="rounded-xl bg-red-500/10 border border-red-500/25 p-3 text-xs text-red-200 flex items-start gap-2">
                      <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-400" />
                      <span>{errorMsg}</span>
                    </div>
                  )}

                  <button
                    type="submit"
                    disabled={loading}
                    className="w-full py-3.5 rounded-xl bg-[#1ce783] hover:bg-[#19d377] disabled:opacity-60 text-[#04120b] font-extrabold text-sm flex items-center justify-center gap-2 transition cursor-pointer"
                  >
                    {loading ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <ShieldCheck className="w-4 h-4" />
                    )}
                    <span>Thibitisha Kifurushi Changu</span>
                  </button>
                </form>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
};

export default PaywallModal;
