import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import en from './en.json';
import tr from './tr.json';
import useSettings from '../store/settingsStore';

function resolve() {
  const choice = useSettings.getState().language;
  if (choice === 'en' || choice === 'tr') return choice;
  const nav = typeof navigator !== 'undefined' ? navigator.languages?.[0] || navigator.language || 'en' : 'en';
  return nav.toLowerCase().startsWith('tr') ? 'tr' : 'en';
}

i18n.use(initReactI18next).init({
  resources: { en: { translation: en }, tr: { translation: tr } },
  lng: resolve(),
  fallbackLng: 'en',
  interpolation: { escapeValue: false },
  returnNull: false,
});

if (typeof document !== 'undefined') document.documentElement.lang = i18n.language;

let onChange = () => {};
/** Called with the new language, e.g. to tell the server (push texts). */
export const onLanguageChange = (fn) => {
  onChange = fn;
};

/** 'auto' | 'en' | 'tr' */
export function setLanguage(choice) {
  useSettings.getState().update({ language: choice });
  const lang = resolve();
  i18n.changeLanguage(lang);
  document.documentElement.lang = lang;
  onChange(lang);
}

export default i18n;
