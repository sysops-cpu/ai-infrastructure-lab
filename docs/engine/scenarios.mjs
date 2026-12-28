import { base } from './capacity.mjs';
export const plans = {
  planned: { title: 'On schedule', ...base },
  late: { title: 'Five minutes late', ...base, offset: 5 },
  early: { title: 'Five minutes early', ...base, offset: -5 },
  light: { title: 'Lighter traffic', ...base, peak: 2.7 },
  long: { title: 'Longer replies', ...base, tokens: 1.25 },
  tight: { title: 'One-second target', ...base, target: 1000 },
  surge: { title: 'Higher peak', ...base, peak: 3.65 },
  premium: { title: 'Price spike', ...base, premium: 3.25 },
};
