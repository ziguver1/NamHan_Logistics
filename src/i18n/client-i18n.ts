import { VI_TO_EN, DYNAMIC_PATTERNS } from './vi-en';

export type SiteLang = 'vi' | 'en';

const STORAGE_KEY = 'nhl_lang';
const TRANSLATABLE_ATTRS = ['placeholder', 'title', 'aria-label', 'alt'] as const;
const SKIP_TAGS = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'CODE', 'PRE', 'TEXTAREA']);

const textOriginals = new WeakMap<Text, string>();
const attrOriginals = new WeakMap<Element, Record<string, string>>();

let origDocTitle: string | null = null;
let origMetaDesc: string | null = null;
let observer: MutationObserver | null = null;
let isApplying = false;

function normalizeKey(str: string): string {
  return str.replace(/\u00A0/g, ' ').replace(/\s+/g, ' ').trim();
}

export function translateString(raw: string, lang: SiteLang): string {
  if (lang === 'vi' || !raw) return raw;
  const key = normalizeKey(raw);
  if (!key) return raw;

  let translated = VI_TO_EN[key];
  if (!translated) {
    for (const pattern of DYNAMIC_PATTERNS) {
      const m = key.match(pattern.test);
      if (m) {
        translated = pattern.translate(m);
        break;
      }
    }
  }

  if (!translated) return raw;

  const leadMatch = raw.match(/^(\s*)/);
  const trailMatch = raw.match(/(\s*)$/);
  const lead = leadMatch ? leadMatch[1] : '';
  const trail = trailMatch ? trailMatch[1] : '';
  return `${lead}${translated}${trail}`;
}

export function getCurrentLang(): SiteLang {
  if (typeof window === 'undefined') return 'vi';
  try {
    const params = new URLSearchParams(window.location.search);
    const urlLang = params.get('lang');
    if (urlLang === 'en' || urlLang === 'vi') {
      localStorage.setItem(STORAGE_KEY, urlLang);
      return urlLang;
    }
    const stored = localStorage.getItem(STORAGE_KEY);
    if (stored === 'en' || stored === 'vi') return stored;
  } catch {
    // Ignore storage access errors
  }
  return 'vi';
}

function shouldSkipElement(el: Element | null): boolean {
  let cur: Element | null = el;
  while (cur) {
    if (SKIP_TAGS.has(cur.tagName)) return true;
    if (cur.hasAttribute('data-no-i18n')) return true;
    cur = cur.parentElement;
  }
  return false;
}

function processTextNode(node: Text, lang: SiteLang) {
  if (shouldSkipElement(node.parentElement)) return;
  const current = node.nodeValue ?? '';
  if (!current.trim()) return;

  if (!textOriginals.has(node)) {
    textOriginals.set(node, current);
  }
  const orig = textOriginals.get(node) ?? current;
  const next = lang === 'en' ? translateString(orig, 'en') : orig;
  if (node.nodeValue !== next) {
    node.nodeValue = next;
  }
}

function processElementAttrs(el: Element, lang: SiteLang) {
  if (SKIP_TAGS.has(el.tagName) || el.hasAttribute('data-no-i18n')) return;
  let stored = attrOriginals.get(el);

  for (const attr of TRANSLATABLE_ATTRS) {
    const val = el.getAttribute(attr);
    if (val === null || !val.trim()) continue;

    if (!stored) {
      stored = {};
      attrOriginals.set(el, stored);
    }
    if (!(attr in stored)) {
      stored[attr] = val;
    }
    const orig = stored[attr] ?? val;
    const next = lang === 'en' ? translateString(orig, 'en') : orig;
    if (val !== next) {
      el.setAttribute(attr, next);
    }
  }
}

function walkAndApply(root: Node, lang: SiteLang) {
  if (root.nodeType === Node.TEXT_NODE) {
    processTextNode(root as Text, lang);
    return;
  }
  if (root.nodeType !== Node.ELEMENT_NODE) return;

  const el = root as Element;
  if (SKIP_TAGS.has(el.tagName) || el.hasAttribute('data-no-i18n')) return;

  processElementAttrs(el, lang);

  const walker = document.createTreeWalker(el, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
  let cur: Node | null = walker.currentNode;
  while (cur) {
    if (cur.nodeType === Node.TEXT_NODE) {
      processTextNode(cur as Text, lang);
    } else if (cur.nodeType === Node.ELEMENT_NODE) {
      processElementAttrs(cur as Element, lang);
    }
    cur = walker.nextNode();
  }
}

function updateDocumentMeta(lang: SiteLang) {
  if (origDocTitle === null) origDocTitle = document.title;
  document.title = lang === 'en' ? translateString(origDocTitle, 'en') : origDocTitle;

  const metaDesc = document.querySelector('meta[name="description"]');
  if (metaDesc) {
    const curDesc = metaDesc.getAttribute('content') || '';
    if (origMetaDesc === null) origMetaDesc = curDesc;
    metaDesc.setAttribute('content', lang === 'en' ? translateString(origMetaDesc, 'en') : origMetaDesc);
  }
}

function syncSwitcherUI(lang: SiteLang) {
  document.querySelectorAll<HTMLButtonElement>('[data-lang-btn]').forEach((btn) => {
    const btnLang = btn.getAttribute('data-lang-btn');
    const isActive = btnLang === lang;
    btn.classList.toggle('is-active', isActive);
    btn.setAttribute('aria-pressed', isActive ? 'true' : 'false');
  });
}

function startObserver() {
  if (observer || !document.body) return;
  observer = new MutationObserver((mutations) => {
    if (isApplying) return;
    const lang = getCurrentLang();
    if (lang !== 'en') return;

    isApplying = true;
    try {
      for (const m of mutations) {
        if (m.type === 'childList') {
          m.addedNodes.forEach((node) => walkAndApply(node, 'en'));
        } else if (m.type === 'characterData' && m.target.nodeType === Node.TEXT_NODE) {
          const t = m.target as Text;
          if (!shouldSkipElement(t.parentElement)) {
            const val = t.nodeValue ?? '';
            if (val.trim()) {
              textOriginals.set(t, val);
              const translated = translateString(val, 'en');
              if (translated !== val) t.nodeValue = translated;
            }
          }
        }
      }
    } finally {
      isApplying = false;
    }
  });

  observer.observe(document.body, {
    childList: true,
    subtree: true,
    characterData: true,
  });
}

export function applyLanguage(lang: SiteLang) {
  if (typeof document === 'undefined' || !document.body) return;

  isApplying = true;
  try {
    document.documentElement.lang = lang;
    document.documentElement.dataset.lang = lang;
    updateDocumentMeta(lang);
    walkAndApply(document.body, lang);
    syncSwitcherUI(lang);
    document.documentElement.classList.remove('i18n-pending');
  } finally {
    isApplying = false;
  }

  if (lang === 'en') {
    startObserver();
  }
}

export function setLanguage(lang: SiteLang) {
  try {
    localStorage.setItem(STORAGE_KEY, lang);
  } catch {
    // Ignore
  }
  applyLanguage(lang);
  window.dispatchEvent(new CustomEvent('nhl:lang-change', { detail: { lang } }));
}

export function initClientI18n() {
  const lang = getCurrentLang();
  applyLanguage(lang);

  document.querySelectorAll<HTMLButtonElement>('[data-lang-btn]').forEach((btn) => {
    if (btn.dataset.i18nBound === 'true') return;
    btn.dataset.i18nBound = 'true';
    btn.addEventListener('click', () => {
      const target = btn.getAttribute('data-lang-btn') as SiteLang | null;
      if (target === 'vi' || target === 'en') {
        setLanguage(target);
      }
    });
  });
}

declare global {
  interface Window {
    __nhlSetLang?: (lang: SiteLang) => void;
    __nhlGetLang?: () => SiteLang;
  }
}

if (typeof window !== 'undefined') {
  window.__nhlSetLang = setLanguage;
  window.__nhlGetLang = getCurrentLang;

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initClientI18n);
  } else {
    initClientI18n();
  }
  document.addEventListener('astro:page-load', initClientI18n);
}
