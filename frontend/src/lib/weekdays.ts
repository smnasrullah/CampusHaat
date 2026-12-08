/** Day numbers as the API stores them (0 = Monday), named by the browser in the page's language. */
export const WEEK_FROM_SATURDAY = [5, 6, 0, 1, 2, 3, 4]; // the order a week is read in Bangladesh

export const weekdayName = (day: number, lang: string) =>
  new Intl.DateTimeFormat(lang === 'bn' ? 'bn-BD' : 'en-GB', { weekday: 'short', timeZone: 'UTC' }).format(new Date(Date.UTC(2024, 0, 1 + day))); // 1 Jan 2024 was a Monday
