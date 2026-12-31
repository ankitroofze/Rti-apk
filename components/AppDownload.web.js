import React, { useEffect, useRef, useState } from 'react';
import { Image } from 'react-native';
import { createPortal } from 'react-dom';
import { Ionicons } from '@expo/vector-icons';
import QRCode from 'react-native-qrcode-svg';
import { useAutoT } from '../contexts/LanguageContext';
import './AppDownload.css';

const customApk = process.env.EXPO_PUBLIC_ANDROID_APK_URL;
const apk = customApk ||
  'https://expo.dev/artifacts/eas/nbbQOwsLItOC_h0SOxdDC6FPgHYhSveXQfqe0ebPymo.apk';
const stores = [
  ['Google Play', 'logo-google-playstore', process.env.EXPO_PUBLIC_PLAY_STORE_URL],
  ['App Store', 'logo-apple', process.env.EXPO_PUBLIC_APP_STORE_URL],
];
// Show once per page load, even if navigation remounts the header.
let prompted = false;

function DownloadDialog({ onDismiss }) {
  const dialog = useRef(null);
  const tr = useAutoT();
  const ios = /iPhone|iPad|iPod/.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

  useEffect(() => {
    const el = dialog.current;
    el.showModal();
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      el.close();
      document.body.style.overflow = previous;
    };
  }, []);

  return createPortal(
    <dialog className="rti-install" ref={dialog} aria-label={tr('Download app')}
      onCancel={onDismiss} onClick={e => { if (e.target === dialog.current) onDismiss(); }}>
      <div className="ri-card">
        <div className="ri-hero">
          <button type="button" className="ri-close" onClick={onDismiss} aria-label={tr('Close')}>
            <Ionicons name="close" color="white" size={21} />
          </button>
          <div className="ri-brand">
            <Image source={require('../assets/images/newlogo.png')} resizeMode="contain"
              style={{ width: 50, height: 50, borderRadius: 15, backgroundColor: 'white' }} />
            RTI News
          </div>
          <h2>{tr('News on your phone')}</h2>
        </div>
        <div className="ri-body">
          {ios && !stores[1][2] && <p className="ri-note">{tr('Open in Safari and choose Share → Add to Home Screen to save a website shortcut.')}</p>}
          <div className="ri-platforms">
            {stores.map(([name, icon, url]) => {
              const Tag = url ? 'a' : 'div';
              return (
                <Tag className="ri-store" key={name} href={url || undefined}>
                  <Ionicons name={icon} size={24} color={url ? 'white' : '#49636b'} />
                  <div><strong>{name}</strong><small>{tr(url ? 'Get the app' : 'Coming soon')}</small></div>
                </Tag>
              );
            })}
          </div>
          <div className="ri-apk">
            <div className="ri-info">
              <strong><Ionicons name="logo-android" size={21} color="#08745e" /> {tr('Android preview')}</strong>
              <small>{customApk ? 'APK' : 'v1.0.0  ·  247 MiB'}</small>
              <a className="ri-download" href={apk} download="RTI-News.apk">
                <Ionicons name="download-outline" size={20} color="white" />{tr('Download APK')}
              </a>
            </div>
            <div className="ri-qr">
              <QRCode value={apk} size={106} color="#073b44" quietZone={9} />
              <small>{tr('Scan to download')}</small>
            </div>
          </div>
        </div>
      </div>
    </dialog>, document.body
  );
}

export default function AppDownload({ compact, footer, autoPrompt, navigation }) {
  const tr = useAutoT();
  const [open, setOpen] = useState(false);
  const trigger = useRef(null);
  const show = () => {
    prompted = true;
    setOpen(true);
  };

  useEffect(() => {
    if (!autoPrompt || prompted) return;
    const timer = setTimeout(() => {
      if (prompted || document.hidden || navigation?.isFocused?.() === false ||
          document.querySelector('dialog[open], [aria-modal="true"], input:focus, textarea:focus') ||
          window.matchMedia('(display-mode: standalone)').matches) return;
      show();
    }, 1500);
    return () => clearTimeout(timer);
  }, [autoPrompt, navigation]);

  return <>
    <button type="button" ref={trigger} aria-haspopup="dialog" aria-label={tr('Download app')}
      title={tr('Download app')} onClick={show}
      className={'ri-trigger' + (compact ? ' ri-mini' : '') + (footer ? ' ri-footer' : '')}>
      <Ionicons name="download-outline" size={compact ? 18 : 20} color={footer ? '#073b44' : 'white'} />
      {!compact && tr('Download app')}
    </button>
    {open && <DownloadDialog onDismiss={() => {
      setOpen(false);
      requestAnimationFrame(() => trigger.current?.focus({ preventScroll: true }));
    }} />}
  </>;
}
