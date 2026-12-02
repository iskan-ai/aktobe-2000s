/* ------------------------------------------------------------------ *
 * «Прогулка по Актобе · 2007» Checklist + Ambient 2007 Kazakh SMS.
 *
 * Quietly celebrates discovering the town's best local moments without
 * turning a relaxed stroll into a grindy quest log, and sends occasional
 * authentic June 2007 K'Cell / Activ / Beeline / family SMS pings.
 * ------------------------------------------------------------------ */

export const TASKS = [
  ['food',     'Street food gourmet (samsa, cheburek, plombir, kurt or kvass)'],
  ['payphone', 'Call a number from a Kazakhtelecom payphone'],
  ['paper',    'Read an issue of «Диапазон»'],
  ['bazaar',   'Browse the bazaar containers (DVD 10-in-1 or cardboard jeans)'],
  ['domino',   'Slam «РЫБА!» on a courtyard domino table'],
  ['carpet',   'Beat a courtyard carpet'],
  ['fountain', 'Make a wish at the Central Square fountain'],
  ['akimat',   'Get politely rejected at Akimat reception («Сегодня приёма нет»)'],
  ['goal',     'Score a goal at Central Stadium'],
  ['transit',  'Ride a trolleybus, bus, or wave down a marshrutka'],
  ['radio',    'Tune the VAZ-2107 car radio or cassette deck (B)'],
  ['greet',    'Say hello to a local citizen of Aktobe'],
];

const AMBIENT_SMS = [
  ["K'Cell", 'Скачай рингтон «Бумер» на свой телефон! Отправь SMS на 4455 (120 тг без НДС).'],
  ['Activ', 'Подключи мелодию вместо скучных гудков! «Белые розы» — всего 90 тг/мес!'],
  ['Beeline', 'Услуга «Перезвони мне»: абонент +7 701 412 08 55 просит Вас перезвонить.'],
  ["K'Cell Info", 'Погода в Актобе: +34°C, ветер западный 11 м/с. Тополиный пух.'],
  ['Beeline', 'С 1 июля все абоненты K-Mobile и Excess переходят на сеть Beeline.'],
  ['Мама', 'Если будешь мимо базара — возьми полкило клубники и булку хлеба. Корку не ешь!'],
  ['Апа', 'Шай қайнап тұр, кешке келіңдер! Бауырсақ пісірдім.'],
];

export function createChecklist(game) {
  const done = new Set();
  const turboInserts = new Set();
  let smsIdx = 0;
  let nextSmsAt = 165; // first ambient SMS after ~2.75 min of exploring
  let lowBalSent = false;
  let foodCount = 0;

  return {
    done,
    turboInserts,
    get total() { return TASKS.length; },
    mark(id) {
      if (done.has(id)) return;
      const entry = TASKS.find(([k]) => k === id);
      if (!entry) return;
      done.add(id);
      if (done.size === TASKS.length) {
        setTimeout(() => {
          game.hud.sms('Ақтөбе · 2007', 'Поздравляем! Вы настоящий актюбинец: 12/12 отметок в дневнике прогулки!', 8000);
          game.audio.play('sms');
        }, 1800);
      }
    },
    onEat() {
      foodCount++;
      this.mark('food');
      if (foodCount === 3) {
        setTimeout(() => {
          game.hud.sms('Апа', 'Ты опять самсу на улице ел? Дома борщ и манты стоят!', 6500);
          game.audio.play('sms');
        }, 3200);
      }
    },
    summaryText() {
      return `Прогулка по Актобе: ${done.size}/${TASKS.length}`;
    },
    update() {
      // Dynamic low-balance SMS when wallet dips below 100 tenge
      if (!lowBalSent && game.wallet < 100) {
        lowBalSent = true;
        game.hud.sms("K'Cell", `На Вашем счёте осталось ${game.wallet} тг. Пополните баланс картой в любом ларьке.`, 6500);
        game.audio.play('sms');
      }
      // Occasional authentic June 2007 operator/family SMS while walking around
      if (game.time > nextSmsAt && smsIdx < AMBIENT_SMS.length) {
        nextSmsAt = game.time + 190 + (smsIdx * 35);
        const [from, body] = AMBIENT_SMS[smsIdx++];
        game.hud.sms(from, body, 6800);
        game.audio.play('sms');
      }
    },
  };
}
