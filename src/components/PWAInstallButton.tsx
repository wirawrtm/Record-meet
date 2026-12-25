import React, { useState } from "react";
import { Check, Copy, Download, Share, Smartphone, X } from "lucide-react";
import { useOnlineStatus, usePWAInstall } from "../hooks/usePWAInstall";
import { copyToClipboard } from "../utils/meetingStorage";

export const PWAInstallButton: React.FC = () => {
  const { isInstallable, isInstalled, isIOS, isMobile, install } =
    usePWAInstall();
  const [showMobileModal, setShowMobileModal] = useState(false);
  const [linkCopied, setLinkCopied] = useState(false);

  if (isInstalled) {
    return null;
  }

  const handleCopyMobileUrl = async () => {
    const ok = await copyToClipboard(window.location.href);
    if (ok) {
      setLinkCopied(true);
      window.setTimeout(() => setLinkCopied(false), 2000);
    }
  };

  if (isInstallable) {
    return (
      <button
        type="button"
        onClick={() => void install()}
        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-slate-800 text-xs font-medium hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
      >
        <Download className="w-3.5 h-3.5" />
        <span>Instal di HP</span>
      </button>
    );
  }

  return (
    <>
      <button
        type="button"
        onClick={() => setShowMobileModal(true)}
        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 bg-white text-slate-700 text-xs font-medium hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
      >
        <Smartphone className="w-3.5 h-3.5" />
        <span className="hidden sm:inline">
          {isIOS ? "Instal di iPhone" : isMobile ? "Instal App" : "Akses di HP"}
        </span>
        <span className="sm:hidden">{isIOS ? "Instal" : "App HP"}</span>
      </button>

      {showMobileModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4">
          <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-5 sm:p-6 shadow-xl space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div className="space-y-1">
                <h3 className="text-base font-semibold text-slate-900">
                  {isIOS
                    ? "Pasang NotulaSuara di iPhone / iPad"
                    : "Buka & Pasang di HP (Android / iPhone)"}
                </h3>
                <p className="text-xs text-slate-500">
                  Gunakan langsung seperti aplikasi di layar utama ponsel Anda.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowMobileModal(false)}
                aria-label="Tutup panduan HP"
                className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {isIOS ? (
              <div className="rounded-lg bg-slate-50 border border-slate-200 p-3.5 space-y-2 text-xs text-slate-700 leading-relaxed">
                <p className="flex items-center gap-2 font-medium text-slate-900">
                  <Share className="w-3.5 h-3.5 text-blue-700 shrink-0" />
                  <span>Langkah di Safari iPhone / iPad:</span>
                </p>
                <ol className="list-decimal list-inside space-y-1 text-slate-600">
                  <li>
                    Ketuk ikon <strong>Bagikan (Share)</strong> di bilah Safari.
                  </li>
                  <li>
                    Gulir ke bawah lalu pilih{" "}
                    <strong>Tambah ke Layar Utama (Add to Home Screen)</strong>.
                  </li>
                  <li>
                    Ketuk <strong>Tambah</strong> untuk membuka aplikasi layar penuh.
                  </li>
                </ol>
              </div>
            ) : (
              <div className="space-y-3">
                <div className="rounded-lg bg-slate-50 border border-slate-200 p-3.5 space-y-2 text-xs text-slate-600 leading-relaxed">
                  <p className="font-medium text-slate-900">
                    Cara membuka di HP Android / iPhone:
                  </p>
                  <ol className="list-decimal list-inside space-y-1">
                    <li>
                      Salin tautan aplikasi di bawah lalu buka di{" "}
                      <strong>Chrome (Android)</strong> atau{" "}
                      <strong>Safari (iPhone)</strong>.
                    </li>
                    <li>
                      Di Android Chrome, ketuk menu titik tiga lalu pilih{" "}
                      <strong>Instal aplikasi / Tambahkan ke layar utama</strong>.
                    </li>
                    <li>
                      Di iPhone Safari, ketuk <strong>Bagikan</strong> lalu{" "}
                      <strong>Tambah ke Layar Utama</strong>.
                    </li>
                  </ol>
                </div>

                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    readOnly
                    value={
                      typeof window !== "undefined" ? window.location.href : ""
                    }
                    aria-label="Tautan aplikasi untuk HP"
                    className="flex-1 min-w-0 px-3 py-2 text-xs font-mono bg-slate-50 border border-slate-200 rounded-lg text-slate-700 focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => void handleCopyMobileUrl()}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-slate-900 text-white text-xs font-medium hover:bg-slate-800 whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    {linkCopied ? (
                      <>
                        <Check className="w-3.5 h-3.5 text-emerald-400" />
                        <span>Tersalin</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5" />
                        <span>Salin Link</span>
                      </>
                    )}
                  </button>
                </div>
              </div>
            )}

            <button
              type="button"
              onClick={() => setShowMobileModal(false)}
              className="w-full py-2 rounded-lg border border-slate-200 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
            >
              Tutup
            </button>
          </div>
        </div>
      )}
    </>
  );
};

export const OfflineIndicator: React.FC = () => {
  const isOnline = useOnlineStatus();
  if (isOnline) return null;

  return (
    <div className="fixed bottom-4 left-4 z-50 flex items-center gap-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-1.5 text-xs font-medium text-amber-900 shadow-sm">
      <span className="h-2 w-2 rounded-full bg-amber-600" />
      <span>Mode Offline — Menampilkan data tersimpan</span>
    </div>
  );
};
