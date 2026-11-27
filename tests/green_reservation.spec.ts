import 'dotenv/config';
import { test, Page, Locator } from '@playwright/test';
import fs from 'fs';

const HOUR_PATTERN = /(07:[45]0|08:[01]0|09:[345]0|10:40)/;
const MEMBER_IDS = [6944, 7818, 3537];
const ATTEMPT_TIMEOUT_MS = 5_000;
const BOOKING_DEADLINE_MS = 120_000;
const MIN_PLAYERS = 1;
const MAX_PLAYERS = 4;
if (MEMBER_IDS.length < MIN_PLAYERS || MEMBER_IDS.length > MAX_PLAYERS) {
  throw new Error(`MEMBER_IDS must contain ${MIN_PLAYERS}-${MAX_PLAYERS} ids, got ${MEMBER_IDS.length}`);
}

test('test', async ({ page }, testInfo) => {
  test.setTimeout(240_000);
  const consoleLogs: string[] = [];
  page.on('console', msg => consoleLogs.push(`[${new Date().toISOString()}] [${msg.type()}] ${msg.text()}`));

  try {
    await login(page);
    await waitUntil8am(page);
    await bookFirstAvailableHour(page);
    await pay(page);
  } finally {
    const logPath = testInfo.outputPath('console.log');
    fs.writeFileSync(logPath, consoleLogs.join('\n'));
    console.log(`Console logs saved to: ${logPath}`);

    const videoPath = await page.video()?.path();
    if (videoPath) {
      console.log(`Video saved to: ${videoPath}`);
    }
  }
});

async function login(page: Page) {
  await page.goto('https://countryclub.golfmanager.com/system/page/landing');
  await page.getByRole('link', { name: 'Reservar' }).click();
  await page.getByRole('textbox', { name: 'Usuario o email' }).fill(process.env.COUNTRY_CLUB_USERNAME!);
  await page.getByRole('textbox', { name: 'Contraseña' }).fill(process.env.COUNTRY_CLUB_PASSWORD!);
  await page.locator('div').filter({ hasText: /^Entrar$/ }).nth(2).click();
  await page.getByText('Golf').click();
}

async function waitUntil8am(page: Page) {
  const todayAt8 = new Date().setHours(8, 0, 0, 0);
  await page.waitForTimeout(todayAt8 - Date.now());
}

async function selectDate(page: Page) {
  await page.locator('.textIconInput > .icon').click();
  await page.locator("xpath=//span[contains(@class,'today')]/ancestor::td[1]/following::td[1]").click();
}

async function bookFirstAvailableHour(page: Page) {
  await selectDate(page);
  const bookingUrl = page.url();
  const deadline = Date.now() + BOOKING_DEADLINE_MS;
  const failures: string[] = [];

  page.setDefaultTimeout(ATTEMPT_TIMEOUT_MS);
  try {
    while (Date.now() < deadline) {
      const earliest = page.locator(".hour").filter({ hasText: HOUR_PATTERN }).first();
      try {
        await earliest.waitFor({ state: 'visible' });
        if (await attemptHour(page, earliest)) return;
        failures.push('rejected by club');
      } catch (e) {
        failures.push(String(e).split('\n')[0]);
      }
      console.log(`Attempt failed (${failures.at(-1)}), reloading availability`);
      await page.goto(bookingUrl);
    }
  } finally {
    page.setDefaultTimeout(0);
  }

  throw new Error(`No hour booked within ${BOOKING_DEADLINE_MS / 1000}s. Attempts:\n${failures.join('\n')}`);
}

async function attemptHour(page: Page, hourLocator: Locator): Promise<boolean> {
  const hourValue = await hourLocator.innerText();
  await hourLocator.click();
  console.log(`Selected hour: ${hourValue}`);

  const child = page.getByText("GF 18H");
  const playersCount = MEMBER_IDS.length.toString();
  await page.locator('div.resourceContent').filter({ has: child }).getByText(playersCount, { exact: true }).click();

  const memberFieldsLocator = page.getByRole('textbox', { name: 'Identificador' });
  await memberFieldsLocator.first().waitFor({ state: 'visible' });
  const memberFields = await memberFieldsLocator.all();
  for (let i = 0; i < memberFields.length; ++i)
    await memberFields[i].fill(MEMBER_IDS[i].toString());

  await page.getByText("Confirmar").click();

  const errorPanel = page.locator(".confirmReservation > .errorPanel");
  const outcome = await Promise.any([
    page.waitForURL(/eshop\/cart/).then(() => 'booked' as const),
    errorPanel.waitFor({ state: 'visible' }).then(() => 'rejected' as const),
  ]);

  if (outcome === 'rejected') {
    console.log(`Error at ${hourValue}: ${await errorPanel.innerText()}`);
    return false;
  }

  return true;
}

async function pay(page: Page) {
  await page.getByRole('checkbox').click();
  await page.getByText('Pagar', { exact: true }).click();
  await page.locator('#tokenizedCards').click();
  await page.getByText('**** 0263').click();
  await page.getByText('Pagar', { exact: true }).nth(1).dispatchEvent('click');
  await page.getByRole('textbox', { name: 'Nombre en la tarjeta' }).fill("Victor M Justo K");
  await page.getByRole('textbox', { name: 'Correo electrónico' }).fill("v.justo@claro.net.do");
  await page.pause();
}
