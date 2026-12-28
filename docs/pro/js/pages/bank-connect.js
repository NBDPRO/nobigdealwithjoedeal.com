/**
 * /pro/bank-connect: the owner signs in at the bank through Stripe Financial Connections (flag bankFeed, J-089,
 * 2026-12-28). Opened from Expenses, Bank feed (js/bank-feed.js); goes back there when the bank has answered.
 *
 * The server (functions/bank-feed.js) says who may be here and opens one sign-in. Stripe's own window does the rest:
 * the bank password, the accounts and the consent never pass through this page. The client secret works for that
 * one sign-in, lives in one variable and is never stored, logged or put in an address.
 */
import { initializeApp } from '/assets/vendor/firebase/10.12.2/firebase-app.js';
import { initializeAppCheck, ReCaptchaEnterpriseProvider } from '/assets/vendor/firebase/10.12.2/firebase-app-check.js';
import { getAuth, onAuthStateChanged } from '/assets/vendor/firebase/10.12.2/firebase-auth.js';
import { getFunctions, httpsCallable } from '/assets/vendor/firebase/10.12.2/firebase-functions.js';
import { connectEmulatorsIfLocal, emulatorAppCheckIfLocal } from '../nbd-emulator-connect.js'; // localhost only

const app = initializeApp({
  apiKey: 'AIzaSyDTrotINzl2YjdGbH25BpC-FPv8i_fXNvg', authDomain: 'nobigdeal-pro.firebaseapp.com', projectId: 'nobigdeal-pro',
  storageBucket: 'nobigdeal-pro.firebasestorage.app', messagingSenderId: '717435841570', appId: '1:717435841570:web:c2338e11052c96fde02e7b',
});
try {
  if (!(await emulatorAppCheckIfLocal(app)) && typeof window.__NBD_APP_CHECK_KEY === 'string' && window.__NBD_APP_CHECK_KEY) {
    initializeAppCheck(app, { provider: new ReCaptchaEnterpriseProvider(window.__NBD_APP_CHECK_KEY), isTokenAutoRefreshEnabled: true });
  }
} catch (_) { /* the server then refuses, and says so below */ }
const auth = getAuth(app), functions = getFunctions(app);
await connectEmulatorsIfLocal({ auth, functions });

const $ = (id) => document.getElementById(id);
const call = (data) => httpsCallable(functions, 'bankFeed')(data).then((r) => r.data);
const why = (e) => (e && e.message && !/^internal$/i.test(e.message) ? e.message : 'That did not go through. Try again.');
const say = (text) => { $('bcMsg').textContent = text || ''; };
const button = (text, on) => { $('bcGo').textContent = text; $('bcGo').disabled = !on; };
const READY = 'Choose your bank';

let stripeJs = null;
function loadStripe() {
  stripeJs = stripeJs || new Promise((resolve, reject) => {
    const el = document.createElement('script');
    el.src = 'https://js.stripe.com/v3/';
    el.onload = () => (window.Stripe ? resolve(window.Stripe) : reject(new Error('no Stripe')));
    el.onerror = () => { stripeJs = null; reject(new Error('Stripe did not load. Check your connection and try again.')); };
    document.head.appendChild(el);
  });
  return stripeJs;
}

function back() {
  // Expenses opens the bank feed once when it finds this (expenses.js). It holds nothing but the word "open".
  try { sessionStorage.setItem('nbd_bank_feed', 'open'); } catch (_) { /* the owner presses Bank feed instead */ }
  window.location.assign('/pro/dashboard#/expenses');
}

async function go() {
  const typed = $('bcKeyBox').hidden ? '' : $('bcKey').value.trim();
  say('');
  if (/^(sk|rk)_/.test(typed)) { $('bcKey').value = ''; return say("That was the secret key, so it wasn't sent anywhere. Copy the one that starts with pk_live_."); }
  if (!$('bcKeyBox').hidden && !/^pk_/.test(typed)) return say('Paste the publishable key first. It starts with pk_live_.');
  button('Opening your bank…', false);
  try {
    const Stripe = await loadStripe();
    const open = await call({ action: 'connect', publishableKey: typed });
    const r = await Stripe(open.publishableKey).collectFinancialConnectionsAccounts({ clientSecret: open.clientSecret });
    if (r.error) {
      $('bcKeyBox').hidden = false; // the key may be from another Stripe account: let it be changed
      throw new Error(r.error.message || 'Stripe could not open the bank sign-in.');
    }
    if (!r.financialConnectionsSession.accounts.length) { button(READY, true); return say('No account was shared, so nothing changed.'); }
    button('Finishing…', false);
    await call({ action: 'linked' });
    back();
  } catch (e) { say(why(e)); button(READY, true); }
}

onAuthStateChanged(auth, async (user) => {
  if (!user) return window.location.replace('/pro/login');
  try {
    const f = await call({ action: 'status' });
    if (!f.ready) { button('Not ready yet', false); return say('Stripe is not set up on the server yet.'); }
    $('bcKeyBox').hidden = f.hasKey;
    button(READY, true);
    loadStripe().catch(() => { /* tried again on the press */ });
  } catch (e) { button('Not available', false); say(why(e)); }
});
$('bcGo').addEventListener('click', go);
