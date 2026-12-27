import React, { useState, useEffect } from 'react';
import { Download, ExternalLink, X, Check, Copy, Loader2 } from 'lucide-react';
import { NELI_LOGO_SRC } from './NeliTvBrandMark.tsx';

interface DownloadAppModalProps {
  isOpen: boolean;
  onClose: () => void;
  initialTab?: 'direct' | 'qr';
}

export const DEFAULT_APK_DOWNLOAD_URL =
  'https://github.com/baynith1/Nelitv/releases/download/v2.3.0/Nelitv.apk';
export const GITHUB_RELEASES_URL = 'https://github.com/baynith1/Nelitv/releases';
export const LATEST_RELEASE_API = 'https://api.github.com/repos/baynith1/Nelitv/releases/latest';
export const APKPURE_LANDING_URL = 'https://nelitv.apk.com';

export const DownloadAppModal: React.FC<DownloadAppModalProps> = ({ isOpen, onClose }) => {
  const [downloadUrl, setDownloadUrl] = useState<string>(DEFAULT_APK_DOWNLOAD_URL);
  const [versionTag, setVersionTag] = useState<string>('v2.3.0');
  const [isCopied, setIsCopied] = useState<boolean>(false);
  const [isLoadingLatest, setIsLoadingLatest] = useState<boolean>(false);
  const [qrFailed, setQrFailed] = useState<boolean>(false);

  // Automatically fetch latest release tag and APK download URL from GitHub API
  useEffect(() => {
    if (!isOpen) return;
    let isMounted = true;
    const fetchLatestRelease = async () => {
      setIsLoadingLatest(true);
      try {
        const res = await fetch(LATEST_RELEASE_API, {
          headers: { Accept: 'application/vnd.github.v3+json' },
        });
        if (res.ok) {
          const data = await res.json();
          if (data && isMounted) {
            if (data.tag_name) {
              setVersionTag(data.tag_name);
            }
            const apkAsset = Array.isArray(data.assets)
              ? data.assets.find(
                  (a: any) =>
                    a.name?.toLowerCase().endsWith('.apk') ||
                    a.browser_download_url?.toLowerCase().endsWith('.apk')
                )
              : null;
            if (apkAsset?.browser_download_url) {
              setDownloadUrl(apkAsset.browser_download_url);
              setQrFailed(false);
            } else if (data.tag_name) {
              setDownloadUrl(
                `https://github.com/baynith1/Nelitv/releases/download/${data.tag_name}/Nelitv.apk`
              );
              setQrFailed(false);
            }
          }
        }
      } catch {
        // Keep fallback URL silently
      } finally {
        if (isMounted) setIsLoadingLatest(false);
      }
    };

    void fetchLatestRelease();
    return () => {
      isMounted = false;
    };
  }, [isOpen]);

  // Allow closing with Escape key
  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const handleCopyLink = () => {
    navigator.clipboard.writeText(GITHUB_RELEASES_URL).catch(() => {});
    setIsCopied(true);
    setTimeout(() => setIsCopied(false), 2400);
  };

  const qrCodeImageUrl = `https://api.qrserver.com/v1/create-qr-code/?size=260x260&margin=10&data=${encodeURIComponent(
    downloadUrl
  )}`;

  return (
    <div
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-labelledby="download-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-md select-none overflow-y-auto"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-[440px] rounded-2xl bg-[#101018] border border-white/10 shadow-[0_24px_80px_rgba(0,0,0,0.75)] overflow-hidden my-auto"
      >
        {/* Header */}
        <div className="px-6 pt-5 pb-4 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3.5 min-w-0">
            <div className="w-11 h-11 rounded-xl bg-[#171724] border border-[#F41E83]/40 p-1.5 flex items-center justify-center shrink-0 shadow-[0_0_20px_rgba(244,30,131,0.22)]">
              <img
                src={NELI_LOGO_SRC}
                alt="NeliTv"
                className="w-full h-full object-contain"
              />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h3
                  id="download-modal-title"
                  className="text-base sm:text-[17px] font-extrabold text-white tracking-tight truncate"
                >
                  Get NeliTv Android App
                </h3>
                <span className="px-1.5 py-0.5 rounded bg-white/[0.08] border border-white/10 text-[10px] font-mono font-semibold text-slate-300 shrink-0 inline-flex items-center gap-1">
                  {isLoadingLatest && <Loader2 className="w-2.5 h-2.5 animate-spin" />}
                  {versionTag}
                </span>
              </div>
              <p className="text-xs text-slate-400 mt-0.5 truncate">
                Scan QR code or install directly from GitHub Releases
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/10 transition cursor-pointer shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Main Body */}
        <div className="px-6 pb-6 space-y-3.5">
          {/* Inner QR + Direct GitHub Release Card */}
          <div className="rounded-2xl bg-[#161622] border border-white/[0.08] p-6 flex flex-col items-center text-center">
            <div className="w-[158px] h-[158px] p-2.5 rounded-2xl bg-white shadow-xl flex items-center justify-center">
              {!qrFailed ? (
                <img
                  src={qrCodeImageUrl}
                  alt="Scan QR code to install NeliTv Android App"
                  className="w-full h-full object-contain"
                  onError={() => setQrFailed(true)}
                />
              ) : (
                <div className="text-center px-2">
                  <p className="text-xs font-bold text-slate-900">QR unavailable offline</p>
                  <p className="text-[10px] text-slate-500 mt-1">
                    Tap the button below to download
                  </p>
                </div>
              )}
            </div>

            <p className="text-xs text-slate-400 mt-2.5">Scan with phone camera</p>

            <h4 className="text-sm sm:text-[15px] font-bold text-white mt-4">
              Direct Install from GitHub Latest Release
            </h4>
            <p className="text-xs text-slate-400 leading-relaxed max-w-[300px] mt-1.5">
              Scan the QR code or tap below to install the latest NeliTv Android release directly
              from GitHub.
            </p>

            {/* Primary Neon Gradient Button */}
            <a
              href={downloadUrl}
              download="Nelitv.apk"
              target="_blank"
              rel="noopener noreferrer"
              className="mt-5 w-full py-3 px-4 rounded-xl neli-neon-gradient neli-neon-glow hover:brightness-110 active:scale-[0.99] text-white font-bold text-sm flex items-center justify-center gap-2 transition"
            >
              <Download className="w-4 h-4" />
              <span>Install NeliTv App</span>
            </a>

            <a
              href={GITHUB_RELEASES_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="mt-3.5 inline-flex items-center gap-1.5 text-xs text-slate-400 hover:text-white transition"
            >
              <ExternalLink className="w-3.5 h-3.5" />
              <span>github.com/baynith1/Nelitv/releases</span>
            </a>
          </div>

          {/* Solid Pink Secondary Download CTA */}
          <a
            href={downloadUrl}
            download="Nelitv.apk"
            target="_blank"
            rel="noopener noreferrer"
            className="w-full py-3 px-4 rounded-xl bg-[#F41E83] hover:bg-[#dc1976] active:scale-[0.99] text-white font-bold text-sm flex items-center justify-center gap-2 transition shadow-lg shadow-[#F41E83]/25"
          >
            <Download className="w-4 h-4" />
            <span>Get NeliTv App</span>
          </a>

          {/* Copy Release Link Button */}
          <button
            type="button"
            onClick={handleCopyLink}
            className="w-full py-3 px-4 rounded-xl bg-[#161622] hover:bg-[#1e1e2e] border border-white/10 hover:border-white/20 text-slate-200 font-semibold text-sm flex items-center justify-center gap-2 transition cursor-pointer"
          >
            {isCopied ? (
              <>
                <Check className="w-4 h-4 text-emerald-400" />
                <span className="text-emerald-400">Release Link Copied!</span>
              </>
            ) : (
              <>
                <Copy className="w-4 h-4 text-[#2BA6FF]" />
                <span>Copy Release Link</span>
              </>
            )}
          </button>

          <p className="text-[11px] text-center text-slate-500 pt-0.5">
            iPhone / iPad users: open in Safari and tap <span className="text-slate-300">Add to Home Screen</span>.
          </p>
        </div>
      </div>
    </div>
  );
};
