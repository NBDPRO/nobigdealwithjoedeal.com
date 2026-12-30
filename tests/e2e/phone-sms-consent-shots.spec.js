// @ts-check
/**
 * tests/e2e/phone-sms-consent-shots.spec.js — the pictures on /sms-program
 * still show the live forms (2026-12-29, J-097).
 *
 * /sms-program is the page Twilio's campaign reviewers open. It shows a phone
 * picture of each form's texting box, and the campaign was rejected twice
 * because a reviewer could not verify the opt-in. A wording change moves the
 * lines, so a picture that no longer matches its form differs in height.
 *
 * When this fails: download the shard's Playwright failure artifact, take the
 * new sms-<form>.png out of it, save it as docs/assets/images/sms/<form>-consent.webp
 * and set width/height on /sms-program to half its pixels.
 *
 * Local server only; every request off the local origin is aborted, and
 * nothing is filled in or sent.
 */
const { test, expect } = require('@playwright/test');

const BASE = process.env.PLAYWRIGHT_BASE_URL || '';
const LOCAL = /^https?:\/\/(127\.0\.0\.1|localhost)([:/]|$)/.test(BASE);
const PAD = 14;
const INTAKE = '[data-nbd-intake-ready="1"]';

// name on /sms-program, page, first field in the picture, the box, the button, what must have mounted
const FORMS = [
  ['inspect', '/roof-health-report', 'label[for="f-phone"]', '#ins-consent', '#inspectSubmit', '#insSched'],
  ['estimate', '/estimate', 'label[for="phoneNumber"]', '#tcpaConsent', '#step1 .btn-primary[data-step="2"]', null],
  ['storm-alerts', '/storm-alerts', 'label[for="alertPhone"]', '#sa-consent', '#alertSignupBtn', null],
  ['request', '/', '#contact .qlf label:has(input[type="tel"])', '#contact .qlf input[id$="-consent"]', '#contact .qlf .qlf-btn', '#contact .qlf ' + INTAKE + ' input[type="radio"]'],
];

test.describe('/sms-program pictures match the live texting boxes @shard3', () => {
  test.skip(!LOCAL, 'local server only');
  test.use({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });

  for (const [name, url, first, box, button, mounted] of FORMS) {
    test(`${name}: the picture is the form as it is now`, async ({ page }, testInfo) => {
      const origin = new URL(BASE).origin;
      await page.route('**/*', (route) => {
        const u = route.request().url();
        if (!u.startsWith(origin)) return route.abort();
        if (/\/api\//.test(u)) return route.fulfill({ json: {} });
        return route.continue();
      });

      await page.goto(url);
      // The fixed call bar would sit on top of a full-page picture.
      await page.addStyleTag({ content: '.mobile-cta-strip{display:none!important}*{animation:none!important;transition:none!important}' });
      await page.locator(button).scrollIntoViewIfNeeded();
      if (mounted) await expect(page.locator(mounted).first()).toBeVisible({ timeout: 10_000 });
      await expect(page.locator(box)).toBeVisible();
      await expect(page.locator(box)).not.toBeChecked();
      await page.evaluate(() => document.fonts.ready.then(() => window.scrollTo(0, 0)));

      const span = await page.evaluate(([a, b]) => {
        const top = document.querySelector(a).getBoundingClientRect().top + window.scrollY;
        const bottom = document.querySelector(b).getBoundingClientRect().bottom + window.scrollY;
        return { top, bottom };
      }, [first, button]);
      const y = Math.floor(span.top - PAD);
      const height = Math.ceil(span.bottom + PAD) - y;
      await page.screenshot({ path: testInfo.outputPath(`sms-${name}.png`), fullPage: true, clip: { x: 0, y, width: 390, height } });

      await page.goto('/sms-program');
      const img = page.locator(`#form-${name} .sms-shot img`);
      await img.scrollIntoViewIfNeeded();
      await expect.poll(() => img.evaluate((el) => el.complete && el.naturalWidth), { message: 'the picture loads' }).toBe(780);
      const shown = await img.evaluate((el) => el.naturalHeight / 2);
      expect(Math.abs(shown - height), `picture ${shown}px tall, form ${height}px: re-take docs/assets/images/sms/${name}-consent.webp`).toBeLessThanOrEqual(4);
    });
  }
});
