import assert from 'node:assert/strict';
import { withChrome } from './chrome.mjs';

const checked = await withChrome(async (run) => {
  const demo = await run(`(async () => {
    const page = document.createElement('iframe');
    page.src = '/pricing/index.html';
    await new Promise(resolve => { page.onload = resolve; document.body.append(page); });
    const doc = page.contentDocument;
    const player = doc.querySelector('.plan-demo iframe');
    const picks = [...doc.querySelectorAll('.plan-demo-choices a')];
    const ids = [new URL(player.contentWindow.location.href).searchParams.get('t')];
    for (const pick of picks.slice(1)) {
      const loaded = new Promise(resolve => player.addEventListener('load', resolve, { once: true }));
      pick.click();
      await loaded;
      ids.push(new URL(player.contentWindow.location.href).searchParams.get('t'));
    }
    const result = { prompts: doc.querySelectorAll('.plan-demo-prompt').length, picks: picks.length, ids,
      player: player.contentWindow.location.pathname, playback: Boolean(player.contentDocument.querySelector('#play')) };
    page.remove();
    return result;
  })()`);
  assert.deepEqual(demo, { prompts: 1, picks: 3, ids: ['mxbem3i2-lc3vms', 'mx9srm01-ayy8wn', 'mx9sq9w2-tornnm'],
    player: '/embed.html', playback: true });

  const result = await run(`(async () => {
    const realFetch = window.fetch.bind(window);
    const waitFor = async (find) => {
      for (let i = 0; i < 200; i++) {
        const result = find();
        if (result) return result;
        await new Promise(resolve => setTimeout(resolve, 25));
      }
      throw new Error('Timed out: ' + find);
    };
    let account = null;
    const actions = [], checkout = [], navigations = [];
    const stripe = 'https://checkout.stripe.com/c/pay/fixture';
    window.fetch = async (url, opts) => {
      if (url === '/api/song-drafts') return opts?.method === 'POST'
        ? Response.json({ error: 'sign_in_required' }, { status: 401 })
        : Response.json({ enabled: true });
      if (url === '/api/account') {
        if (opts?.method === 'POST') {
          const { action, email } = JSON.parse(opts.body);
          actions.push(action);
          if (action !== 'email-signup' && action !== 'email-login') throw new Error('Unexpected account action: ' + action);
          account = { id: 'listener', anon: false, email, providers: ['email'] };
        }
        return Response.json({ enabled: true, account, auth: { google: false, reset: true } });
      }
      if (url === '/api/billing/status') return Response.json({ available: true, test: true,
        plan: { cents: 1900, currency: 'usd', accepting: true }, signedIn: Boolean(account), member: 'free' });
      if (url === '/api/billing/checkout') {
        checkout.push([opts.method, opts.credentials, Boolean(account)]);
        return Response.json({ url: stripe });
      }
      if (url === '/api/sc-config') return Response.json({ enabled: true });
      if (typeof url === 'string' && url.startsWith('/api/')) return Response.json({ enabled: false });
      return realFetch(url, opts);
    };
    navigation.addEventListener('navigate', event => {
      if (event.destination.sameDocument) return;
      navigations.push(event.destination.url);
      event.preventDefault();
    });
    document.body.innerHTML = '<div id="app"></div>';
    const { onTrack } = await import('/js/analytics.js');
    const proEvents = [];
    onTrack((name, props) => { if (name.startsWith('pro_')) proEvents.push([name, props]); });
    await import('/js/main.js');
    const q = selector => document.querySelector(selector);
    (await waitFor(() => [...document.querySelectorAll('.first-session button')].find(b => b.textContent === 'Skip guide'))).click();
    const compare = '.np-caption .describe-pro-link:not([hidden])';
    const before = Boolean(q(compare));
    const brief = 'Deep house with a warm bass line & a quiet ending';
    const input = await waitFor(() => q('.describe-input'));
    input.value = brief;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    (await waitFor(() => q('.describe-pro'))).click();
    const upsell = await waitFor(() => q('.describe-receipt .describe-pro-link'));
    const message = upsell.parentElement.textContent;
    upsell.click();
    const fromUpsell = sessionStorage.getItem('untergrund.pro-prompt');
    q('.generate-primary').click();
    const entry = await waitFor(() => q(compare));
    entry.click();
    const fromResult = sessionStorage.getItem('untergrund.pro-prompt');
    const labels = { entry: entry.textContent, result: q('.np-caption h1').textContent };
    const submitBrief = text => {
      const field = q('.describe-input');
      field.value = text;
      field.dispatchEvent(new Event('input', { bubbles: true }));
      field.form.requestSubmit();
    };
    const songBrief = 'Write a deep house song with a warm bass line';
    submitBrief(songBrief);
    const promptResult = await waitFor(() => q('.describe-receipt .describe-did')?.textContent.includes('new DEEP HOUSE song') && q(compare));
    promptResult.click();
    const fromPromptResult = sessionStorage.getItem('untergrund.pro-prompt');
    submitBrief('make it bossa nova');
    const switched = await waitFor(() => q('.describe-receipt .describe-did')?.textContent.includes('new BOSSA NOVA track') && q(compare));
    switched.click();
    const fromGenreSwitch = sessionStorage.getItem('untergrund.pro-prompt');
    sessionStorage.setItem('untergrund.pro-prompt', fromResult);
    const { openListenerAccount } = await import('/js/listener-account.js');
    openListenerAccount();
    const prior = await waitFor(() => q('dialog[open] input[type=password]')?.closest('dialog'));
    const other = document.body.appendChild(document.createElement('dialog'));
    other.showModal();
    history.replaceState(null, '', '?source=fixture');
    location.hash = 'reset-password=fixture-token';
    const reset = await waitFor(() => q('dialog[open] input[autocomplete=new-password]')?.closest('dialog'));
    const resetLink = { replaced: reset !== prior && !prior.open && !other.open, title: reset.querySelector('h2').textContent,
      hash: location.hash, search: location.search };
    reset.close();
    other.remove();
    const html = await realFetch('/pricing/index.html').then(res => res.text());
    document.body.innerHTML = new DOMParser().parseFromString(html, 'text/html').body.innerHTML;
    await import('/js/pricing.js');
    const action = await waitFor(() => q('#plan-action:not([hidden])'));
    const signup = q('#plan-signup:not([hidden])');
    const guestLabels = [action.textContent, signup.textContent];
    action.click();
    const loginTitle = (await waitFor(() => q('dialog[open] input[type=password]'))).closest('dialog').querySelector('h2').textContent;
    q('dialog[open]').close();
    await waitFor(() => q('#plan-signup:not([hidden])'));
    signup.click();
    const password = await waitFor(() => q('dialog[open] input[type=password]'));
    const dialog = password.closest('dialog');
    const signupTitle = dialog.querySelector('h2').textContent;
    dialog.querySelector('input[type=email]').value = 'listener@example.test';
    password.value = 'fixture-password';
    password.form.requestSubmit();
    const checkoutLabel = await waitFor(() => !q('dialog[open]') && !action.hidden &&
      action.textContent === 'Continue to secure checkout' && action.textContent);
    const signupHidden = signup.hidden;
    const beforeCheckout = checkout.length;
    const afterAuth = sessionStorage.getItem('untergrund.pro-prompt');
    action.click();
    await waitFor(() => navigations.includes(stripe));
    const { describeBar } = await import('/js/describe-ui.js?after-checkout');
    const restored = describeBar({ style: () => 'deephouse', state: () => ({}) }).querySelector('input').value;
    return { before, brief, message, fromUpsell, fromResult, labels, guestLabels, loginTitle, signupTitle, checkoutLabel,
      signupHidden, beforeCheckout, afterAuth, actions, checkout, navigations, restored, resetLink,
      songBrief, fromPromptResult, fromGenreSwitch, proEvents };
  })()`);
  assert.equal(result.before, false, 'no result upsell before free generation');
  assert.match(result.message, /Sign in or create an account/);
  assert.doesNotMatch(result.message, /SoundCloud/);
  assert.equal(result.labels.entry, 'Compare three arrangements · Pro');
  assert.ok(result.labels.result);
  assert.equal(result.fromUpsell, result.brief);
  assert.equal(result.fromResult, result.brief);
  assert.equal(result.fromPromptResult, result.songBrief);
  assert.equal(result.fromGenreSwitch, null, 'a genre edit must not attach the previous song’s brief');
  assert.deepEqual(result.resetLink, { replaced: true, title: 'Reset your password', hash: '', search: '?source=fixture' });
  assert.deepEqual(result.guestLabels, ['Sign in', 'Create an account']);
  assert.equal(result.loginTitle, 'Sign in');
  assert.equal(result.signupTitle, 'Create an account');
  assert.equal(result.checkoutLabel, 'Continue to secure checkout');
  assert.equal(result.signupHidden, true);
  assert.deepEqual(result.actions, ['email-signup']);
  assert.equal(result.beforeCheckout, 0, 'authentication does not start checkout');
  assert.equal(result.afterAuth, result.brief);
  assert.deepEqual(result.checkout, [['POST', 'same-origin', true]]);
  assert.deepEqual(result.navigations.map(url => new URL(url).pathname), Array(4).fill('/pricing').concat('/c/pay/fixture'));
  assert.ok(result.navigations.every(url => !new URL(url).search && !new URL(url).hash));
  assert.equal(result.restored, result.brief);
  assert.deepEqual(result.proEvents, ['pro_upsell_click', 'pro_compare_click', 'pro_compare_click', 'pro_compare_click',
    'pro_pricing_view', 'pro_account_complete', 'pro_checkout_start'].map(n => [n, {}]));
  return true;
});
console.log(checked ? 'Pro checkout path passed: free result, private prompt, account choices and explicit checkout'
  : 'Pro checkout path skipped, Chrome not installed');
if (checked) console.log('Pricing demo passed: one prompt, three public arrangement selections, existing player');
